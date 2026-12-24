// What the owner runs once, on their own computer, and what is printed when something breaks.

import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { identityToRecipient } from 'age-encryption';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { parseRecipients } from '../../backup/archive.ts';
import { upload } from '../../backup/b2.ts';
import { prepareBucket, RETENTION } from '../../backup/bucket.ts';
import { openSource } from '../../backup/dump.ts';
import { BackupError, describeError } from '../../backup/error.ts';
import { makeKeys } from '../../backup/keys.ts';
import { CHANGED, MASTER, openFakeB2 } from '../support/fake-b2.ts';

let service: Awaited<ReturnType<typeof openFakeB2>>;
beforeAll(async () => {
  service = await openFakeB2();
});
afterAll(() => service.close());
beforeEach(() => {
  service.calls.length = 0;
});

describe('the bucket', () => {
  const NAME = 'my-copies';
  const file = () => new Uint8Array(randomBytes(1_000));
  const send = (key: { id: string; secret: string }, name = 'a.age') =>
    upload(key, name, file(), { api: service.api, pause: 0 });

  it('is private, throws copies away after 90 days, and its key can only upload', async () => {
    const key = await prepareBucket(MASTER, NAME, service.api);
    expect(service.buckets).toMatchObject([
      { bucketName: NAME, bucketType: 'allPrivate', lifecycleRules: [RETENTION] },
    ]);
    expect(RETENTION.daysFromUploadingToHiding + RETENTION.daysFromHidingToDeleting).toBe(90);
    expect(service.keys.get(key.id)).toMatchObject({
      capabilities: ['writeFiles'],
      bucketIds: [service.buckets[0]?.bucketId],
    });
    await send(key);
    expect(service.files.has('a.age')).toBe(true);
  });

  it('is not made twice when a leaked key is replaced', async () => {
    const [first, second] = [
      await prepareBucket(MASTER, NAME, service.api),
      await prepareBucket(MASTER, NAME, service.api),
    ];
    expect(second.id).not.toBe(first.id);
    expect(service.buckets.length).toBe(1);
  });

  it.each([
    ['is public', { bucketType: 'allPublic', lifecycleRules: [RETENTION] }],
    ['keeps everything', { bucketType: 'allPrivate', lifecycleRules: [] }],
    [
      'deletes too soon',
      { bucketType: 'allPrivate', lifecycleRules: [{ ...RETENTION, daysFromHidingToDeleting: 1 }] },
    ],
  ])('is refused when it already exists and %s', async (reason, settings) => {
    const bucketName = `bucket-${reason.replaceAll(' ', '-')}`;
    service.buckets.push({ bucketId: bucketName, bucketName, ...settings });
    await expect(prepareBucket(MASTER, bucketName, service.api)).rejects.toThrow(
      'exists with other settings',
    );
    expect(service.calls).not.toContain('b2_create_key');
  });

  it.each([
    ['deletes', { capabilities: ['writeFiles', 'deleteFiles'], bucketIds: ['x'] }],
    ['reads', { capabilities: ['writeFiles', 'readFiles'], bucketIds: ['x'] }],
    ['reaches every bucket', { capabilities: ['writeFiles'], bucketIds: [] }],
  ])('does not accept a key that also %s', async (_, powers) => {
    service.keys.set('strong', { secret: 'x', ...powers });
    await expect(send({ id: 'strong', secret: 'x' })).rejects.toThrow(
      'can do more than upload to one bucket',
    );
    expect(service.calls).toEqual(['b2_authorize_account']);
  });

  it('gets the file after two problems that go away', async () => {
    const key = await prepareBucket(MASTER, NAME, service.api);
    service.failures.set('b2_get_upload_url', [[503, 'service_unavailable']]);
    service.failures.set('b2_upload_file', [[401, 'expired_auth_token']]);
    await send(key, 'late.age');
    expect(service.files.has('late.age')).toBe(true);
  });

  it('does not trust a file that was stored with another content', async () => {
    const key = await prepareBucket(MASTER, NAME, service.api);
    await expect(send(key, CHANGED)).rejects.toThrow('B2 stored something else than what was sent');
  });

  it('reports an address where nobody answers', async () => {
    const attempt = upload(MASTER, 'a.age', file(), { api: 'http://127.0.0.1:1', pause: 0 });
    await expect(attempt).rejects.toThrow('B2 did not answer (sign-in)');
  });
});

describe('the keys', () => {
  it('are shown one at a time, asked for again, and only the public halves are returned', async () => {
    let screen = '';
    const shown: string[] = [];
    const seen = () => screen.match(/AGE-SECRET-KEY-PQ-1[A-Z0-9]+/)?.[0] ?? '';
    // The first time, the owner pastes the wrong thing. The second time, types it from paper.
    const answers: (string | (() => string))[] = [
      '',
      () => 'AGE-SECRET-KEY-PQ-1WRONG',
      '',
      () => shown.at(-1) ?? '',
      '',
      byHand,
    ];
    function byHand() {
      return (shown.at(-1) ?? '').toLowerCase().replaceAll(/(.{6})/g, '$1 ');
    }
    const text = await makeKeys(
      async () => {
        if (seen()) shown.push(seen());
        const answer = answers.shift() ?? '';
        return typeof answer === 'string' ? answer : answer();
      },
      (line) => {
        screen += line;
      },
      () => {
        screen = '';
      },
    );
    expect(answers).toEqual([]);
    expect(shown[0]).toBe(shown[1]);
    expect(text).not.toContain('SECRET');
    expect(parseRecipients(text)).toEqual(
      await Promise.all([...new Set(shown)].map((identity) => identityToRecipient(identity))),
    );
    expect(screen).not.toContain('SECRET');
  });
});

describe('what is printed', () => {
  it('never quotes an error of another program', () => {
    const error = Object.assign(new Error('Key (title)=(a memory) already exists'), {
      code: '23505',
      detail: 'a memory',
    });
    expect(describeError(error)).toBe('Error 23505');
    expect(describeError(new Error('0002 failed', { cause: error }))).toBe('Error, because of: Error 23505');
    expect(describeError(new BackupError('Said by us'))).toBe('Said by us');
    expect(describeError(undefined)).toBe('Unknown error');
  });

  it.each([
    ['the owner', 'postgresql://neondb_owner:hidden-word@db.example/neondb', 'not the one of brain_backup'],
    [
      'the pooler',
      'postgresql://brain_backup:hidden-word@a-pooler.db.example/neondb',
      'goes through the pooler',
    ],
  ])('refuses the address of %s', async (_, address, message) => {
    await expect(openSource(address)).rejects.toThrow(message);
  });

  const start = async (script: string, env: Record<string, string>) => {
    const file = join(import.meta.dirname, '../../backup', script);
    const { PATH = '', SystemRoot = '' } = process.env;
    const attempt = promisify(execFile)(process.execPath, [file, 'x'], { env: { PATH, SystemRoot, ...env } });
    return attempt.catch((error: { code: number; stdout: string; stderr: string }) => error);
  };

  it.each([
    ['a setting is missing', '', 'FAILED: B2_KEY_ID is missing'],
    [
      'the address makes no sense',
      'postgresql:/hidden-word:x',
      'FAILED: The address is not the one of brain_backup',
    ],
    ['the address cannot be read', 'hidden-word', 'FAILED: TypeError ERR_INVALID_URL'],
    ['nobody answers', 'postgresql://brain_backup:hidden-word@127.0.0.1:1/neondb', 'FAILED: '],
  ])('is one line without secrets when %s', async (_, address, message) => {
    const recipients = join(import.meta.dirname, 'recipients.example.txt');
    const settings = {
      B2_KEY_ID: 'hidden-word',
      B2_KEY: 'hidden-word',
      SIGNAL_URL: 'https://hidden-word.example',
    };
    const { code, stdout, stderr } = (await start('run.ts', {
      BACKUP_RECIPIENTS: recipients,
      BACKUP_DATABASE_URL: address,
      ...(address ? settings : {}),
    })) as { code: number; stdout: string; stderr: string };
    expect(code).toBe(1);
    expect(stdout).toBe('');
    expect(stderr).toContain(message);
    expect(stderr.trim().split('\n').length).toBe(1);
    expect(stderr).not.toContain('hidden-word');
  });

  it('is nothing at all when the keys would go to a file or to another program', async () => {
    const { code, stdout } = (await start('keys.ts', {})) as { code: number; stdout: string };
    expect(code).toBe(1);
    expect(stdout).toBe('');
  });
});
