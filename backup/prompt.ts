import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';

export type Ask = (question: string, options?: { hidden?: boolean }) => Promise<string>;

/** Asks in the terminal. With `hidden`, what is typed or pasted does not appear. */
export const ask: Ask = async (question, { hidden = false } = {}) => {
  const nowhere = new Writable({ write: (_chunk, _encoding, done) => done() });
  const lines = createInterface({
    input: process.stdin,
    output: hidden ? nowhere : process.stdout,
    terminal: process.stdin.isTTY,
  });
  try {
    if (hidden) process.stdout.write(question);
    return (await lines.question(question)).trim();
  } finally {
    lines.close();
    if (hidden) process.stdout.write('\n');
  }
};

/** Clears the window and what can be scrolled back to. */
export const clearScreen = () => {
  process.stdout.write('\x1b[2J\x1b[3J\x1b[H');
};

/** Secrets that go to the screen must not end up in a file or in the log of another program. */
export function requireTerminal(): void {
  if (process.stdin.isTTY && process.stdout.isTTY) return;
  throw new Error('This command shows secrets. Run it by yourself, in a terminal window.');
}
