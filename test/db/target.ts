// The same tests run on PGlite (`npm test`) or on the Neon development branch (`npm run test:neon`).
import { connect, type Database, ownerTarget, roleUrl } from '../../db/connect.ts';
import { migrate } from '../../db/migrate.ts';
import { seed } from '../../db/seed.ts';
import { openTestDatabase, type Role, type Statement } from '../support/database.ts';

export type Rows = Record<string, unknown>[];

export interface Target {
  /** Runs statements in one transaction, logged in as that role. Returns the rows of the last one. */
  as(role: Role, ...statements: Statement[]): Promise<Rows>;
  /** The same, but undoes everything at the end. */
  dryRun(role: Role, ...statements: Statement[]): Promise<Rows>;
  close(): Promise<void>;
}

export const ON_NEON = process.env.MODE === 'neon';

export async function openTarget(): Promise<Target> {
  if (!ON_NEON) {
    const database = await openTestDatabase();
    return {
      as: async (role, ...statements) => (await database.as(role, statements)).rows,
      dryRun: async (role, ...statements) => (await database.as(role, statements, { undo: true })).rows,
      close: database.close,
    };
  }

  process.loadEnvFile('.env.local');
  const { branch, url } = ownerTarget();
  if (branch === 'production')
    throw new Error('These tests write to the database. Use a development branch.');
  const connections = {
    owner: await connect(url),
    // Real logins, with the passwords that the Worker and the review page would use.
    brain_mcp: await connect(roleUrl('brain_mcp')),
    brain_review: await connect(roleUrl('brain_review')),
  };
  await migrate(connections.owner);
  await seed(connections.owner);
  return {
    as: (role, ...statements) => inTransaction(connections[role], statements, 'COMMIT'),
    dryRun: (role, ...statements) => inTransaction(connections[role], statements, 'ROLLBACK'),
    close: async () => {
      await Promise.all(Object.values(connections).map((connection) => connection.close()));
    },
  };
}

async function inTransaction(
  database: Database,
  statements: Statement[],
  end: 'COMMIT' | 'ROLLBACK',
): Promise<Rows> {
  await database.exec('BEGIN');
  try {
    let rows: Rows = [];
    for (const statement of statements) {
      const { query, params } = typeof statement === 'string' ? { query: statement } : statement;
      ({ rows } = await database.query(query, params));
    }
    await database.exec(end);
    return rows;
  } catch (error) {
    await database.exec('ROLLBACK');
    throw error;
  }
}
