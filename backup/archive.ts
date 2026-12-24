// The file that is stored: JSON, compressed, then encrypted with age (https://age-encryption.org). Without this code,
// `age --decrypt -i key.txt FILE | gunzip` opens it.
import { promisify } from 'node:util';
import { gunzip, gzip } from 'node:zlib';
import { Decrypter, Encrypter } from 'age-encryption';
import type { Copy } from './copy.ts';
import { BackupError } from './error.ts';

/** One public key per line. Two are required, because losing the only one would turn every copy into noise. */
export function parseRecipients(text: string): string[] {
  const recipients = text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#'));
  if (recipients.some((recipient) => !recipient.startsWith('age1pq1'))) {
    throw new BackupError(
      'The list of public keys has a line that is not a post-quantum age key (age1pq1...)',
    );
  }
  if (new Set(recipients).size < 2) throw new BackupError('Two different public keys are needed');
  return recipients;
}

export async function seal(copy: Copy, recipients: string[]): Promise<Uint8Array> {
  const encrypter = new Encrypter();
  for (const recipient of recipients) encrypter.addRecipient(recipient);
  return encrypter.encrypt(await promisify(gzip)(JSON.stringify(copy)));
}

/** Someone may type a private key from paper, so spaces and capitals do not matter. */
export const readPrivateKey = (typed: string) => typed.replaceAll(/\s/g, '').toUpperCase();

export async function unseal(file: Uint8Array, privateKey: string): Promise<Copy> {
  const decrypter = new Decrypter();
  try {
    decrypter.addIdentity(readPrivateKey(privateKey));
  } catch {
    throw new BackupError(
      'That is not a complete private key (AGE-SECRET-KEY-PQ-1...). Check what was pasted.',
    );
  }
  let content: Uint8Array;
  try {
    content = await decrypter.decrypt(file);
  } catch (error) {
    const wrongKey = (error as Error).message.includes('no identity matched');
    throw new BackupError(
      wrongKey ? 'This key does not open this file' : 'The file is damaged, incomplete or not a backup',
    );
  }
  const copy = JSON.parse((await promisify(gunzip)(content)).toString()) as Copy;
  if (copy.format !== 1) throw new BackupError('The file was made by a newer version of this program');
  return copy;
}
