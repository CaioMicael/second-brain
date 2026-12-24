/** An error whose message was written here. It may name tables, never what is in them, so it is safe to print. */
export class BackupError extends Error {}

/** Runs a command of the owner, on a screen that nobody else reads. */
export async function runForOwner(work: () => Promise<void>): Promise<void> {
  try {
    await work();
  } catch (error) {
    console.error(`FAILED: ${(error as Error).message}`);
    process.exitCode = 1;
  }
}

/** Says what went wrong without quoting other programs: a database error can carry stored text or the address. */
export function describeError(error: unknown): string {
  if (error instanceof BackupError) return error.message;
  const { name, code, cause } = (error ?? {}) as { name?: string; code?: unknown; cause?: unknown };
  const label =
    [name, code].filter((part) => part && /^\w+$/.test(String(part))).join(' ') || 'Unknown error';
  return cause ? `${label}, because of: ${describeError(cause)}` : label;
}
