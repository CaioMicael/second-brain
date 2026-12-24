import { neon } from '@neondatabase/serverless';
import { log } from './log';

/** Runs one statement and returns its rows. */
export type Query = <Row>(sql: string, params: unknown[]) => Promise<Row[]>;

/** What each Worker may log in as: the MCP server or the review page. Never the owner of the database. */
export type Role = 'brain_mcp' | 'brain_review';
const TIMEOUT_MS = 10_000;

/** What the MCP client is told. The original error can quote stored text, so it stays out of here. */
export class DatabaseError extends Error {
  constructor(
    readonly code: string,
    /** The database answered, and said no. */
    readonly refused: boolean,
    /** An answer was lost on the way, so a write may have worked. */
    readonly uncertain: boolean,
  ) {
    super(
      uncertain
        ? 'The memory database did not answer. Try again in a moment.'
        : 'The memory database refused the request. Nothing was changed.',
    );
  }
}

/**
 * Returns null unless the secret holds a connection string for that role. The owner's string would work too, and
 * would silently switch off every permission in the database, so it is refused. So is the other Worker's.
 */
export function checkDatabaseUrl(secret: string | undefined, role: Role): string | null {
  const url = URL.parse(secret ?? '');
  if (!url || !/^postgres(ql)?:$/.test(url.protocol) || url.username !== role) return null;
  return url.href;
}

/** Queries go over HTTP, one request each: Workers have no connection to keep between requests. */
export function openDatabase(url: string): Query {
  const sql = neon(url);
  return async <Row>(text: string, params: unknown[]) => {
    let lost = false;
    for (let attempt = 1; ; attempt++) {
      try {
        const signal = AbortSignal.timeout(TIMEOUT_MS);
        return (await sql.query(text, params, { fetchOptions: { signal } })) as Row[];
      } catch (error) {
        const code = errorCode(error);
        log('database_error', { code, attempt });
        if (!isConnectionProblem(code)) throw new DatabaseError(code, true, lost);
        // The free plan suspends an idle database. Waking it takes a moment and can fail the first time.
        lost = true;
        if (attempt === 2) throw new DatabaseError(code, false, true);
      }
    }
  };
}

/** Compiles the driver while the Worker starts, like warmUpMcp(). Already aborted, so nothing is sent. */
export function warmUpDatabase(): Promise<unknown> {
  const sql = neon('postgresql://none:none@startup.invalid/none');
  return sql.query('SELECT 1', [['']], { fetchOptions: { signal: AbortSignal.abort() } });
}

/** The Postgres error code, "http_<status>" from Neon's proxy, or "unreachable". Never the message. */
function errorCode(error: unknown): string {
  const { code, message } = error as { code?: unknown; message?: unknown };
  if (typeof code === 'string' && code) return code;
  // Neon's proxy checks the password itself and leaves the code out.
  if (/password authentication failed/.test(String(message))) return '28P01';
  const status = /HTTP status (\d{3})/.exec(String(message))?.[1];
  return status ? `http_${status}` : 'unreachable';
}

/** 08: connection failed. 57P: the server is starting or shutting down. */
const isConnectionProblem = (code: string) => /^(08|57P|http_5|unreachable)/.test(code);
