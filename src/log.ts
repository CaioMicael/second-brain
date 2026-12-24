type Event =
  | 'authorize_started'
  | 'authorize_completed'
  | 'authorize_failed'
  | 'token_issued'
  | 'token_refreshed'
  | 'oauth_error'
  | 'unauthorized'
  | 'mcp_denied'
  | 'mcp_request'
  | 'storage_error'
  | 'database_error'
  | 'usage_not_recorded'
  | 'embedding_failed'
  // The review page.
  | 'review_signed_in'
  | 'review_denied'
  | 'review_action'
  | 'review_cleared';

type Fields = Record<string, unknown>;

const MAX_VALUE_LENGTH = 100;

/**
 * One JSON line per event. Pass metadata only: never queries, memory text, tokens, codes or e-mail.
 * Values can come from a client (its name, for example), so only numbers and short text get through.
 */
export function log(event: Event, fields: Fields = {}): void {
  const line: Record<string, string | number> = { event };
  for (const [key, value] of Object.entries(fields)) {
    if (typeof value === 'number') line[key] = value;
    if (typeof value === 'string') line[key] = value.slice(0, MAX_VALUE_LENGTH);
  }
  console.log(JSON.stringify(line));
}
