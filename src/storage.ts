import { log } from './log';

/** A KV call failed: an outage or, on the free plan, the daily quota. */
export class StorageError extends Error {
  constructor(
    readonly operation: string,
    cause: unknown,
  ) {
    // The OAuth library recognizes KV's "429 Too Many Requests" by its text, so keep the message.
    super(cause instanceof Error ? cause.message : 'KV failed', { cause });
  }
}

/** Makes KV failures recognizable, so they become a 503 while any other exception stays a visible bug. */
export function markFailures(kv: KVNamespace): KVNamespace {
  return new Proxy(kv, {
    get(target, name) {
      const member = Reflect.get(target, name);
      if (typeof member !== 'function') return member;
      return async (...args: unknown[]) => {
        try {
          return await member.apply(target, args);
        } catch (error) {
          throw new StorageError(String(name), error);
        }
      };
    },
  });
}

/** Logs which operation failed and on which route, never the key or the value. */
export function logStorageError(error: StorageError, path: string): void {
  log('storage_error', { operation: error.operation, path });
}
