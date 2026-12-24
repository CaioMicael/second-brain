import { readFileSync } from 'node:fs';
import { join } from 'node:path';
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

/** The branch and the owner's address, which `neon checkout` wrote to .env.local. */
export function ownerTarget(): { branch: string; url: string } {
  const { DATABASE_URL_UNPOOLED: url, NEON_BRANCH: branch } = process.env;
  if (!url || !branch) throw new Error('.env.local is missing. Run `neon checkout <branch>` first.');
  return { branch, url };
}

/** Runs a script as the owner of the database. */
export async function withOwner<T>(work: (database: Database, branch: string) => Promise<T>): Promise<T> {
  const { branch, url } = ownerTarget();
  const database = await connect(url);
  try {
    return await work(database, branch);
  } finally {
    await database.close();
  }
}

/** The file where `npm run db:password` saves the address of a limited role. */
export const roleFile = (role: string, branch: string) =>
  join(import.meta.dirname, '..', `.env.${role}.${branch.replaceAll(/[^\w.-]/g, '-')}`);

export function roleUrl(role: 'brain_mcp' | 'brain_review'): string {
  const text = readFileSync(roleFile(role, ownerTarget().branch), 'utf8');
  return text.slice(text.indexOf('=') + 1).trim();
}
