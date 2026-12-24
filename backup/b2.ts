// The few calls to Backblaze B2 that the backup needs: https://www.backblaze.com/apidocs
import { createHash } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { BackupError } from './error.ts';

export const B2 = 'https://api.backblazeb2.com';
const ATTEMPTS = 3;

/** What the robot's key may do. The last two only show the name of the bucket. */
const HARMLESS = ['writeFiles', 'listBuckets', 'listAllBucketNames'];

export interface Key {
  id: string;
  secret: string;
}

export interface Account {
  accountId: string;
  authorizationToken: string;
  apiInfo: {
    storageApi: {
      apiUrl: string;
      allowed: { buckets: { id: string; name: string | null }[] | null; capabilities: string[] };
    };
  };
}

/** Repeating may help: the network, a busy server, or an upload address that is no longer valid. */
class Passing extends BackupError {}

async function call<T>(what: string, url: string, init: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(60_000) });
  } catch {
    throw new Passing(`B2 did not answer (${what})`);
  }
  if (response.ok) return (await response.json()) as T;
  const { code } = (await response.json().catch(() => ({}))) as { code?: string };
  const reason = `${response.status}${/^\w+$/.test(code ?? '') ? ` ${code}` : ''}`;
  const passing =
    [408, 429].includes(response.status) || response.status >= 500 || /_auth_token$/.test(code ?? '');
  throw new (passing ? Passing : BackupError)(`B2 refused (${what}): ${reason}`);
}

export const authorize = ({ id, secret }: Key, api = B2) =>
  call<Account>('sign-in', `${api}/b2api/v4/b2_authorize_account`, {
    headers: { Authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString('base64')}` },
  });

/** Calls an operation of the account, such as `b2_create_key`. */
export const operate = <T>({ apiInfo, authorizationToken }: Account, operation: string, body: object) =>
  call<T>(operation, `${apiInfo.storageApi.apiUrl}/b2api/v4/${operation}`, {
    method: 'POST',
    headers: { Authorization: authorizationToken, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

async function uploadOnce(key: Key, name: string, file: Uint8Array<ArrayBuffer>, api: string): Promise<void> {
  const account = await authorize(key, api);
  const { buckets, capabilities } = account.apiInfo.storageApi.allowed;
  const [bucket] = buckets ?? [];
  if (!bucket || buckets?.length !== 1 || !capabilities.every((name) => HARMLESS.includes(name))) {
    // Whoever steals a key that deletes could erase every copy.
    throw new BackupError(
      'The B2 key can do more than upload to one bucket. Make another one with `npm run backup:bucket`.',
    );
  }
  const target = await operate<{ uploadUrl: string; authorizationToken: string }>(
    account,
    'b2_get_upload_url',
    {
      bucketId: bucket.id,
    },
  );
  const sha1 = createHash('sha1').update(file).digest('hex');
  const stored = await call<{ fileName: string; contentSha1: string }>('upload', target.uploadUrl, {
    method: 'POST',
    headers: {
      Authorization: target.authorizationToken,
      'Content-Type': 'application/octet-stream',
      'X-Bz-File-Name': encodeURIComponent(name),
      'X-Bz-Content-Sha1': sha1,
    },
    body: file,
  });
  if (stored.fileName !== name || stored.contentSha1 !== sha1) {
    throw new BackupError('B2 stored something else than what was sent');
  }
}

/** Stores the file with a key that can do nothing but that. */
export async function upload(
  key: Key,
  name: string,
  file: Uint8Array<ArrayBuffer>,
  { api = B2, pause = 5_000 } = {},
): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await uploadOnce(key, name, file, api);
    } catch (error) {
      if (attempt === ATTEMPTS || !(error instanceof Passing)) throw error;
      await wait(attempt * pause);
    }
  }
}
