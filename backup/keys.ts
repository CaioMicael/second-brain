// Makes the two keys that open the backups. The private halves are only shown on the screen, one at a time, and the
// public ones go to a file for the robot.
//   npm run backup:keys -- ../second-brain-backup/recipients.txt
import { existsSync, writeFileSync } from 'node:fs';
import { generateHybridIdentity, identityToRecipient } from 'age-encryption';
import { readPrivateKey } from './archive.ts';
import { runForOwner } from './error.ts';
import { type Ask, ask, clearScreen, requireTerminal } from './prompt.ts';

const KEYS = [
  { name: 'MAIN', keep: 'Save it in your password manager.' },
  { name: 'SPARE', keep: 'Write it on paper, in groups of six, and keep it away from home.' },
];

export async function makeKeys(
  question: Ask = ask,
  show: (text: string) => void = console.log,
  clear = clearScreen,
): Promise<string> {
  const lines: string[] = [];
  for (const { name, keep } of KEYS) {
    const identity = await generateHybridIdentity();
    let answer = '';
    // Whoever did not manage to save the key finds out now, and not on the day when it is needed.
    while (readPrivateKey(answer) !== identity) {
      if (answer) show('That is not the same key. Look at it again.\n');
      show(`${name} private key. ${keep}\n\n${identity}\n\n${identity.match(/.{1,6}/g)?.join(' ')}\n`);
      await question('Press Enter when you have saved it. It will leave the screen. ');
      clear();
      answer = (await question(`Now enter the ${name} key from where you saved it:\n`)) || '(nothing)';
      clear();
    }
    show(`${name} key confirmed.\n`);
    lines.push(`# ${name}`, await identityToRecipient(identity));
  }
  return `${lines.join('\n')}\n`;
}

if (import.meta.main) {
  await runForOwner(async () => {
    requireTerminal();
    const file = process.argv[2];
    if (!file) throw new Error('Say in which file to save the public keys');
    if (existsSync(file)) throw new Error(`${file} already exists. To replace the keys, delete it first.`);
    clearScreen();
    writeFileSync(file, await makeKeys());
    console.log(`The public keys are in ${file}. They are not secret.`);
    console.log('The private keys were not saved anywhere.');
  });
}
