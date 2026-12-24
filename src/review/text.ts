import { escapeHtml, HIDDEN_CHARACTERS } from '../html';
import { Html } from './markup';

/** Evens out white space, so that blank lines cannot push part of a text out of sight. */
const tidy = (value: string) =>
  value
    .replace(/\r\n?|[\v\f\x85\u2028\u2029]/g, '\n')
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

const eachLine = (value: string, change: (line: string) => string) =>
  tidy(value).split('\n').map(change).join('\n');

/** The text as it may be stored: nothing in it that the owner could not see. */
export const clean = (value: string) => tidy(eachLine(value, (line) => line.replace(HIDDEN_CHARACTERS, '')));

/** Like clean(), for a title or anything else that has a single line. */
export const cleanLine = (value: string) => clean(value.replace(/\s+/g, ' '));

export const hasHidden = (value: string) =>
  eachLine(value, (line) => line.replace(HIDDEN_CHARACTERS, '')) !== tidy(value);

/** The text as someone else wrote it, for the screen: what does not show gets a visible mark. */
export const reveal = (value: string): Html =>
  new Html(
    eachLine(value, (line) =>
      // Escaped first. The marks have only what this function writes.
      escapeHtml(line).replace(HIDDEN_CHARACTERS, (run) => {
        const [first = '', ...others] = run;
        const code = `U+${(first.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}`;
        return `<mark>[oculto: ${code}${others.length > 0 ? ` e mais ${others.length}` : ''}]</mark>`;
      }),
    ),
  );

export function shorten(value: string, length: number): string {
  const characters = [...value];
  return characters.length > length ? `${characters.slice(0, length).join('')}…` : value;
}

/** Turns what the owner types ("Forno principal") into a key ("forno_principal"). */
export const toKey = (value: string) =>
  value
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .slice(0, 80)
    .replace(/^_|_$/g, '');
