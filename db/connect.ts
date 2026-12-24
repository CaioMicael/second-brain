import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import { Client } from '@neondatabase/serverless';

/** The little that the scripts need from a connection, so that the tests can run them on PGlite. */
export interface Database {
  /** Runs one or more statements, without parameters. */
  exec(sql: string): Promise<unknown>;
  /** The caller says which columns it asked for. */
  query<Row = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: Row[] }>;
}

export async function connect(url: string): Promise<Database & { close(): Promise<void> }> {
  const client = new Client(url);
  await client.connect();
  return {
    exec: (sql) => client.query(sql),
    query: async <Row>(sql: string, params?: unknown[]) => {
      const { rows } = await client.query(sql, params);
      return { rows: rows as Row[] };
    },
    close: () => client.end(),
  };
}

const ROOT = join(import.meta.dirname, '..');

/**
 * The branch and the owner's addresses, from the file that `neon checkout` writes. Read directly, because a variable
 * of the shell would win over `--env-file` and could mix two branches.
 */
export function ownerTarget() {
  const file = join(ROOT, '.env.local');
  const env = existsSync(file) ? parseEnv(readFileSync(file, 'utf8')) : {};
  const {
    NEON_BRANCH: branch,
    NEON_BRANCH_ID: id,
    DATABASE_URL_UNPOOLED: url,
    DATABASE_URL: pooledUrl,
  } = env;
  if (!branch || !id || !url || !pooledUrl) {
    throw new Error('.env.local is missing or incomplete. Run `neon checkout <branch>` first.');
  }
  return { branch, id, url, pooledUrl };
}

/** Production is touched only by a command that says so, and that command touches nothing else. */
export function checkBranch(branch: string, args: readonly string[]): void {
  const asked = args.includes('--production');
  if (branch === 'production' && !asked) {
    throw new Error('This is the production branch. If you mean it, add `-- --production` to the command.');
  }
  if (branch !== 'production' && asked) {
    throw new Error(`You asked for production, but .env.local points to "${branch}". Nothing was done.`);
  }
}

/** Connects as the owner of the database, after saying which branch it is. */
export async function connectOwner() {
  const { branch, id, url } = ownerTarget();
  console.log(`Neon branch: ${branch}`);
  checkBranch(branch, process.argv);
  const database = await connect(url);
  // The server knows which branch it is, in case someone edited the file.
  const { rows } = await database.query(`SELECT current_setting('neon.branch_id', true) AS id`);
  if (rows[0]?.id !== id) {
    await database.close();
    throw new Error(
      `.env.local says "${branch}", but the address is of another branch. Run \`neon checkout\` again.`,
    );
  }
  return database;
}

/** Runs a script as the owner of the database. */
export async function withOwner<T>(work: (database: Database) => Promise<T>): Promise<T> {
  const database = await connectOwner();
  try {
    return await work(database);
  } finally {
    await database.close();
  }
}

/** The file where `npm run db:password` saves the address of a limited role. */
export const roleFile = (role: string, branch: string) =>
  join(ROOT, `.env.${role}.${branch.replaceAll(/[^\w.-]/g, '-')}`);

export function roleUrl(role: 'brain_mcp' | 'brain_review' | 'brain_backup'): string {
  const text = readFileSync(roleFile(role, ownerTarget().branch), 'utf8');
  return text.slice(text.indexOf('=') + 1).trim();
}
