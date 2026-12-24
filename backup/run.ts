// The robot: copies the database, proves that the copy can be restored, encrypts it, stores it and only then says that
// all is well. Nothing readable touches the disk. What it prints names no memory, address or amount.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';
import { parseRecipients, seal } from './archive.ts';
import { type Key, upload } from './b2.ts';
import { rehearse, type Source, takeCopy } from './copy.ts';
import { openSource } from './dump.ts';
import { BackupError, describeError } from './error.ts';

export interface Settings {
  recipients: string[];
  b2: Key;
  /** The address of the check at Healthchecks.io. */
  signal: string;
}

/** Tells Healthchecks.io that today's copy exists. It sends an e-mail when this does not arrive. */
async function sendSignal(address: string, pause: number): Promise<void> {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    if (attempt > 1) await wait(attempt * pause);
    const answer = await fetch(address, { method: 'POST', signal: AbortSignal.timeout(10_000) })
      .then((response) => response.text())
      .catch(() => '');
    // An address that does not exist also gets a 200, with "OK (not found)".
    if (answer.trim() === 'OK') return;
  }
  throw new BackupError('The copy is stored, but Healthchecks.io did not confirm the signal');
}

export async function backUp(
  source: Source,
  { recipients, b2, signal }: Settings,
  {
    log = console.log,
    api,
    pause = 5_000,
  }: { log?: (line: string) => void; api?: string; pause?: number } = {},
): Promise<void> {
  const copy = await takeCopy(source);
  log('Copied');
  await rehearse(copy);
  log('Restored in memory, and every table came back equal');
  const file = new Uint8Array(await seal(copy, recipients));
  const name = `${copy.takenAt.slice(0, 19).replaceAll(':', '-')}Z.age`;
  await upload(b2, name, file, { api, pause });
  // With this, the owner can tell a copy made here from one that somebody else put in the bucket.
  log(`Stored ${name}, SHA-256 ${createHash('sha256').update(file).digest('hex')}`);
  await sendSignal(signal, pause);
  log('Signal sent');
}

function setting(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new BackupError(`${name} is missing`);
  return value;
}

if (import.meta.main) {
  const fail = (error: unknown) => {
    console.error(`FAILED: ${describeError(error)}`);
    process.exit(1);
  };
  // Otherwise Node prints the whole error, for instance when the connection drops between two queries.
  process.on('uncaughtException', fail);
  try {
    const settings = {
      recipients: parseRecipients(readFileSync(setting('BACKUP_RECIPIENTS'), 'utf8')),
      b2: { id: setting('B2_KEY_ID'), secret: setting('B2_KEY') },
      signal: setting('SIGNAL_URL'),
    };
    const source = await openSource(setting('BACKUP_DATABASE_URL'));
    await backUp(source, settings);
    await source.close();
  } catch (error) {
    fail(error);
  }
}
