import { escapeHtml, HIDDEN_CHARACTERS } from '../html';
import { MAX_KEY_LENGTH, MAX_KEY_WORDS, tidy, tidyLine } from '../text';
import { Html, html } from './markup';

/**
 * What is never hidden or strange outside an address, whatever is next to it. Most texts have nothing else. With more than
 * 16 ranges, V8 takes ten times longer to look for them.
 */
const PLAIN = String.raw`\n -~\u00A0-\u00AC\u00AE-\u0130\u0132-\u0137\u0139-\u017E\u2010-\u2015\u2018-\u201F\u2022\u2026\u20AC`;
/** The plain characters that have only plain ones next to them. */
const FAR_FROM_ODD = new RegExp(`(?<=^|[${PLAIN}])[${PLAIN}]+(?=[${PLAIN}]|$)`, 'g');
/**
 * What is not plain in a text, each piece with the character before it and the one after, which can change its meaning. The
 * expressions below are slow, and with them on every text the first page of a long queue would cost too much CPU.
 */
const oddParts = (value: string) => value.replace(FAR_FROM_ODD, '');

/**
 * Letters and digits that Portuguese, its neighbors and common symbols do not use, and the signs that pass for the ones of
 * an address. "р", "ɑ", "ı" and "∕" look just like ours, and "א" changes the order of the numbers around it.
 */
const FOREIGN =
  /[[[\p{L}\p{Nd}\p{Nl}[^\p{scx=Latin}\p{scx=Common}\p{scx=Inherited}]]--[A-Za-z0-9ªµºⁿΩ\u00C0-\u0130\u0132-\u0137\u0139-\u017E\u01CD-\u01DC\u0218-\u021B\u1E00-\u1E99\u1E9E\u1EA0-\u1EF9ΓΔΘΛΞΠΣΦΨΩβθλμπφψ\p{Extended_Pictographic}]]\u2024\u2041\u2044\u2215\u2236\u2571\u27CB\u29F8\uA789\uFE52\uFE55\uFE6B\uFF0E\uFF0F\uFF1A\uFF20]+/v;

const HIDDEN = HIDDEN_CHARACTERS.source;
const EITHER = new RegExp(`(${HIDDEN})|(${FOREIGN.source})`, 'gv');
/** The same inside an address, where every letter with an accent counts, together with the letter that it is on. */
const EITHER_IN_ADDRESS = new RegExp(
  `(${HIDDEN})|((?:[!-~](?:(?!${HIDDEN})\\p{M})+|(?!${HIDDEN})[^\\x00-\\x7F])+)`,
  'gv',
);

/** A dot or an "@" in the middle of a word. Few texts have one, and it is quick to see, so the rest is only for them. */
const SIGN_OF_ADDRESS = /[^\s.][.@][^\s.]|:\/\//;
const WITH_SIGN = new RegExp(`(?<!\\S)\\S*?(?:${SIGN_OF_ADDRESS.source})\\S*`, 'g');
/** Those words without what an address does not have, like quotation marks, and what is only next to it, like emoji. */
const ADDRESS = /[\p{L}\p{N}](?:(?:[^\s:"'()<>[\]{}|,;!`^\\“”‘’„‟«»‹›…•]|:(?=\/\/))*[\p{L}\p{N}\p{M}])?/gu;
const ENDS_LIKE_A_SITE = /.\.([[\p{L}\p{M}]--[ªº]]{2,})$/v;
const FILE =
  /^(?:pdf|docx?|xlsx?|pptx?|odt|ods|txt|csv|json|xml|html?|md|jpe?g|png|gif|webp|svg|heic|wav|mov|zip|rar|js|ts)$/i;

function isAddress(word: string): boolean {
  const text = word.normalize('NFC');
  if (/:\/\/|^www\.|.@./i.test(text)) return true;
  const end = ENDS_LIKE_A_SITE.exec(text.split(/[/?#]/, 1)[0] ?? '')?.[1];
  if (!end) return false;
  // "reunião.Depois" lacks a space and "orçamento.xlsx" is a file, if the letters are the ones of our languages.
  const isOurs = !/[^\0-\x7Fªº\u00C0-\u00FF\u2013\u2014]/.test(text);
  return !(isOurs && (/^\p{Lu}\p{Ll}*$/u.test(end) || FILE.test(end)));
}

/**
 * What looks like the address of a site or an e-mail and has anything but the letters and signs that those are made of:
 * "nubạnk.com.br". Elsewhere such letters are fine, because names have them: "Nguyễn".
 */
function oddAddresses(text: string): { index: number; word: string }[] {
  if (!/[^\0-\x7F]/.test(text) || !SIGN_OF_ADDRESS.test(text)) return [];
  return [...text.matchAll(WITH_SIGN)].flatMap((part) =>
    [...part[0].matchAll(ADDRESS)]
      .filter(([word]) => /[^\0-\x7F]/.test(word) && isAddress(word))
      .map((match) => ({ index: part.index + match.index, word: match[0] })),
  );
}

/** Takes out what does not show. Again and again, because what was apart may become something hidden once it is joined. */
function strip(value: string, even: (value: string) => string): string {
  let text = even(value);
  while (isHidden(text)) text = even(text.replace(HIDDEN_CHARACTERS, ''));
  return text;
}
/** For a text that is already even. */
const isHidden = (text: string) => oddParts(text).search(HIDDEN_CHARACTERS) >= 0;

/** The text as it may be stored: nothing in it that the owner could not see. */
export const clean = (value: string) => strip(value, tidy);
/** Like clean(), for a title or anything else that has a single line. */
export const cleanLine = (value: string) => strip(value, tidyLine);

export const hasHidden = (value: string) => isHidden(tidy(value));
/** Nothing would be left of it. A single common character is enough to know that something would. */
export const isBlank = (value: string) => !/[!-~]/.test(value) && clean(value) === '';
/** Letters or signs that are not what they look like. */
export const hasForeign = (value: string) => FOREIGN.test(oddParts(value)) || oddAddresses(value).length > 0;

const HIDDEN_MARK = html`<span class="hidden-mark">[oculto]</span>`;
// "bdi" keeps the direction of these letters from changing the order of what is around them.
const foreignMark = (letters: string) =>
  html`<bdi class="foreign-mark"><span class="sr-only"> letra ou sinal estranho: </span>${letters}</bdi>`;

function mark(text: string, either: RegExp): string {
  let markup = '';
  let end = 0;
  for (const match of text.matchAll(either)) {
    markup += escapeHtml(text.slice(end, match.index));
    markup += (match[1] === undefined ? foreignMark(match[0]) : HIDDEN_MARK).markup;
    end = match.index + match[0].length;
  }
  return markup + escapeHtml(text.slice(end));
}

/** Like reveal(), for a part of a text that is already even. */
export function annotate(text: string): Html {
  const addresses = oddAddresses(text);
  if (addresses.length === 0 && oddParts(text).search(EITHER) < 0) return new Html(escapeHtml(text));
  let markup = '';
  let end = 0;
  for (const { index, word } of addresses) {
    markup += mark(text.slice(end, index), EITHER) + mark(word, EITHER_IN_ADDRESS);
    end = index + word.length;
  }
  return new Html(markup + mark(text.slice(end), EITHER));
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

/** Turns what the owner types ("Forno principal") into a key ("forno_principal"). It may be too long: see isKey(). */
export const toKey = (value: string) =>
  value
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');

/** And back. The accents are lost: "Decisão" becomes "Decisao". */
export const fromKey = (key: string) => (key.charAt(0).toUpperCase() + key.slice(1)).replaceAll('_', ' ');

/** The first words of a key that fit. */
function firstWords(key: string, words: number, length: number): string {
  let short = key.split('_').slice(0, words).join('_');
  while (short.length > length && short.includes('_')) short = short.slice(0, short.lastIndexOf('_'));
  return short.slice(0, length);
}

/** The subject of a proposal that came without one. */
export const keyFromTitle = (title: string) =>
  firstWords(toKey(title), MAX_KEY_WORDS, MAX_KEY_LENGTH) || 'sem_assunto';

/** Another name for the same subject: "forno_principal_2". */
export function freeKey(key: string, taken: string[]): string {
  const base = firstWords(key, MAX_KEY_WORDS - 1, MAX_KEY_LENGTH - 4);
  let number = 2;
  while (taken.includes(`${base}_${number}`)) number++;
  return `${base}_${number}`;
}
