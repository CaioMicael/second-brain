// Prepares Backblaze B2: a private bucket that throws old copies away, and a key that can only upload to it. The key
// goes to a file that git ignores. Run it again, with the same name, to replace a key that leaked.
//   npm run backup:bucket -- NAME-OF-THE-BUCKET
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Account, authorize, B2, type Key, operate } from './b2.ts';
import { BackupError, runForOwner } from './error.ts';
import { ask } from './prompt.ts';

const FILE = '.env.b2';

/** 90 days in all. The upload key is able to hide a file, so whoever steals it still leaves 30 days to notice. */
export const RETENTION = { fileNamePrefix: '', daysFromUploadingToHiding: 60, daysFromHidingToDeleting: 30 };

interface Bucket {
  bucketId: string;
  bucketType: string;
  lifecycleRules: Partial<typeof RETENTION>[] | Partial<typeof RETENTION>;
}

async function findOrCreate(account: Account, bucketName: string): Promise<Bucket> {
  const { accountId } = account;
  const { buckets } = await operate<{ buckets: Bucket[] }>(account, 'b2_list_buckets', {
    accountId,
    bucketName,
  });
  const [existing] = buckets;
  if (!existing) {
    return operate<Bucket>(account, 'b2_create_bucket', {
      accountId,
      bucketName,
      bucketType: 'allPrivate',
      lifecycleRules: [RETENTION],
    });
  }
  return existing;
}

export async function prepareBucket(master: Key, name: string, api = B2): Promise<Key> {
  const account = await authorize(master, api);
  const { bucketId, bucketType, lifecycleRules } = await findOrCreate(account, name);
  // The documentation shows both a list and a single rule.
  const [rule, ...others] = [lifecycleRules].flat();
  const asExpected =
    others.length === 0 &&
    Object.entries(RETENTION).every(([field, value]) => rule?.[field as keyof typeof RETENTION] === value);
  if (bucketType !== 'allPrivate' || !asExpected) {
    throw new BackupError(
      `The bucket "${name}" exists with other settings. It has to be private, hide files after 60 days and delete them 30 days later. No key was made.`,
    );
  }
  const made = await operate<{ applicationKeyId: string; applicationKey: string }>(account, 'b2_create_key', {
    accountId: account.accountId,
    bucketIds: [bucketId],
    capabilities: ['writeFiles'],
    keyName: 'second-brain-upload',
  });
  return { id: made.applicationKeyId, secret: made.applicationKey };
}

if (import.meta.main) {
  await runForOwner(async () => {
    const name = process.argv[2];
    if (!name) throw new BackupError('Say the name of the bucket');
    const master = {
      id: await ask('keyID of the master key: '),
      secret: await ask('applicationKey of the master key (it will not appear): ', { hidden: true }),
    };
    const { id, secret } = await prepareBucket(master, name);
    writeFileSync(join(import.meta.dirname, '..', FILE), `B2_KEY_ID=${id}\nB2_KEY=${secret}\n`, {
      mode: 0o600,
    });
    console.log(`The bucket "${name}" is ready, and the key that uploads to it is in ${FILE}`);
  });
}
