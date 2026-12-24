import { escapeHtml, HIDDEN_CHARACTERS } from '../html';
import { Html, html } from './markup';

// Everything here has to agree about what white space is, or the text on the screen would not be the one that is stored.
// The "\s" of JavaScript leaves out U+0085, which other programs take for a line break.

/** Evens out white space, so that blank lines cannot push part of a text out of sight. */
const tidy = (value: string) =>
  value
    .replace(/\r\n?|[\v\f\x85\u2028\u2029]/g, '\n')
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
const tidyLine = (value: string) => tidy(value.replace(/[\s\x85]+/g, ' '));

/** Nothing in it that could be hidden or belong to another alphabet. Most texts are like this, and it is quick to see. */
const PLAIN = /^[\s -~\u00A0-\u00AC\u00AE-\u017F\u2010-\u2015\u2018-\u201F\u2022\u2026\u20AC]*$/;

/**
 * Letters and digits that Portuguese, its neighbors and common symbols do not use. "р" and "ɑ" look just like ours, and
 * "א" changes the order of the numbers around it.
 */
const FOREIGN =
  /[[\p{L}\p{Nd}\p{Nl}[^\p{scx=Latin}\p{scx=Common}\p{scx=Inherited}]]--[A-Za-z0-9ªµºⁿΩ\u00C0-\u017F\u01CD-\u01DC\u0218-\u021B\u1E00-\u1EFFΓΔΘΛΞΠΣΦΨΩβθλμπφψ\p{Extended_Pictographic}]]+/v;

const EITHER = new RegExp(`(${HIDDEN_CHARACTERS.source})|(${FOREIGN.source})`, 'gv');

/** Takes out what does not show. Again and again, because what was apart may become something hidden once it is joined. */
function strip(value: string, even: (value: string) => string): string {
  let text = even(value);
  if (PLAIN.test(text)) return text;
  for (;;) {
    const next = even(text.replace(/[^\n]+/g, (line) => line.replace(HIDDEN_CHARACTERS, '')));
    if (next === text) return text;
    text = next;
  }
}

/** The text as it may be stored: nothing in it that the owner could not see. */
export const clean = (value: string) => strip(value, tidy);
/** Like clean(), for a title or anything else that has a single line. */
export const cleanLine = (value: string) => strip(value, tidyLine);

export const hasHidden = (value: string) => {
  const text = tidyLine(value);
  return !PLAIN.test(text) && text.search(HIDDEN_CHARACTERS) >= 0;
};
export const hasForeign = (value: string) => !PLAIN.test(value) && FOREIGN.test(value);

const HIDDEN_MARK = html`<span class="hidden-mark">[oculto]</span>`;
// "bdi" keeps the direction of these letters from changing the order of what is around them.
const foreignMark = (letters: string) =>
  html`<bdi class="foreign-mark"><span class="sr-only"> letra de outro alfabeto: </span>${letters}</bdi>`;

/** Like reveal(), for a part of a text that is already even. */
export function annotate(text: string): Html {
  if (PLAIN.test(text)) return new Html(escapeHtml(text));
  let markup = '';
  let end = 0;
  for (const line of text.matchAll(/[^\n]+/g)) {
    for (const match of line[0].matchAll(EITHER)) {
      const start = line.index + match.index;
      markup += escapeHtml(text.slice(end, start));
      markup += (match[1] === undefined ? foreignMark(match[0]) : HIDDEN_MARK).markup;
      end = start + match[0].length;
    }
  }
  return new Html(markup + escapeHtml(text.slice(end)));
}

/** The text as someone else wrote it, for the screen: what does not show, or is not what it looks like, gets a mark. */
export const reveal = (value: string): Html => annotate(tidy(value));
export const revealLine = (value: string): Html => annotate(tidyLine(value));

/**
 * A title in the middle of a sentence of the page. It cannot close the quotation marks around it, so it cannot pass for
 * the rest of the sentence.
 */
export const quoted = (title: string): Html =>
  html`“${revealLine(shorten(tidyLine(title), 60).replace(/[“”"«»„‟]/g, '’'))}”`;

export function shorten(value: string, length: number): string {
  const characters = [...value];
  return characters.length > length ? `${characters.slice(0, length).join('').trimEnd()}…` : value;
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

/** And back. The accents are lost: "Decisão" becomes "Decisao". */
export const fromKey = (key: string) => (key.charAt(0).toUpperCase() + key.slice(1)).replaceAll('_', ' ');

/** The subject of a proposal that came without one. */
export const keyFromTitle = (title: string) => toKey(title) || 'sem_assunto';

/** Another name for the same subject: "forno_principal_2". */
export function freeKey(key: string, taken: string[]): string {
  const base = key.slice(0, 76).replace(/_$/, '');
  let number = 2;
  while (taken.includes(`${base}_${number}`)) number++;
  return `${base}_${number}`;
}
