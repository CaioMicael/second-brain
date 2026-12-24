// Reads the database with the official pg_dump and the role that can only read.
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { promisify } from 'node:util';
import { connect } from '../db/connect.ts';
import { DUMP_ARGS, type Source } from './copy.ts';
import { BackupError } from './error.ts';

/** Connects as brain_backup and holds one moment of the database for both the comparison and pg_dump. */
export async function openSource(address: string): Promise<Source & { close(): Promise<void> }> {
  const url = new URL(address);
  // The owner's address would work too, and that is the problem.
  if (url.username !== 'brain_backup') throw new BackupError('The address is not the one of brain_backup');
  if (url.hostname.split('.')[0]?.endsWith('-pooler')) {
    throw new BackupError(
      'The address goes through the pooler ("-pooler"). The backup needs the direct one.',
    );
  }
  const database = await connect(address);
  await database.exec('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const { rows } = await database.query<{ id: string }>('SELECT pg_export_snapshot() AS id');
  return { database, dump: () => pgDump(url, rows[0]?.id ?? ''), close: database.close };
}

async function pgDump(url: URL, snapshot: string): Promise<string> {
  // Not in the arguments, which every process of the machine can read.
  const env = {
    PATH: process.env.PATH,
    LC_ALL: 'C', // The messages in English, for explain().
    // The certificates of the system, unless this says otherwise.
    SSL_CERT_FILE: process.env.SSL_CERT_FILE,
    PGHOST: url.hostname,
    PGPORT: url.port || '5432',
    PGDATABASE: decodeURIComponent(url.pathname.slice(1)),
    PGUSER: url.username,
    PGPASSWORD: decodeURIComponent(url.password),
    PGSSLMODE: 'verify-full',
    PGSSLROOTCERT: 'system',
    PGCHANNELBINDING: 'require',
  };
  // pg_dump surrounds its output with two commands for psql, which nothing else understands. The key is random, so no
  // stored text can look like them.
  const key = randomBytes(16).toString('hex');
  const args = [...DUMP_ARGS, `--restrict-key=${key}`, `--snapshot=${snapshot}`];
  try {
    const { stdout } = await promisify(execFile)(process.env.PG_DUMP || 'pg_dump', args, {
      env,
      maxBuffer: 2 ** 30,
    });
    // On Windows every line feed comes out with a carriage return before it, so taking one away gives back the original.
    const sql = process.platform === 'win32' ? stdout.replaceAll('\r\n', '\n') : stdout;
    return sql.replace(`\\restrict ${key}\n`, '').replace(`\\unrestrict ${key}\n`, '');
  } catch (error) {
    throw new BackupError(explain(error as { code?: unknown; stderr?: string }));
  }
}

/** What pg_dump writes can quote stored text or the address, so only names from the schema get through. */
function explain({ code, stderr = '' }: { code?: unknown; stderr?: string }): string {
  if (code === 'ENOENT') return 'pg_dump was not found';
  if (stderr.includes('server version mismatch')) return 'pg_dump is older than the database';
  if (stderr.includes('connection to server')) return 'pg_dump could not connect to the database';
  const [, name] =
    stderr.match(/permission denied for \w+ (\w+)/) ??
    stderr.match(/failed to get data for sequence "(\w+)"/) ??
    [];
  if (name) return `brain_backup cannot read brain.${name}. A migration has to allow it.`;
  return `pg_dump failed (${typeof code === 'number' ? `exit code ${code}` : 'it could not run'})`;
}
