// What both Workers have to agree about, so that the review page shows exactly what is stored.

// Everything here has to agree about what white space is, or the text on the screen would not be the one that is stored.
// The "\s" of JavaScript leaves out U+0085, which other programs take for a line break.

/** Most texts have nothing to even out, and it is quicker to see that than to go through them four times. */
const UNEVEN = /[^\S\n ]|\x85| [ \n]|\n(?: |\n\n)|^\s|\s$/;

/** Evens out white space, so that blank lines cannot push part of a text out of sight. */
export const tidy = (value: string) =>
  UNEVEN.test(value)
    ? value
        .replace(/\r\n?|[\v\f\x85\u2028\u2029]/g, '\n')
        .replace(/[^\S\n]+/g, ' ')
        .replace(/ ?\n ?/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim()
    : value;
export const tidyLine = (value: string) => tidy(value.replace(/[\n\x85]|[^\S ]/g, ' '));

/** Room for the name of a subject, and not for a sentence. The database has the same rule: key_is_a_short_name. */
export const MAX_KEY_LENGTH = 40;
export const MAX_KEY_WORDS = 5;
export const KEY = new RegExp(`^[a-z0-9]+(_[a-z0-9]+){0,${MAX_KEY_WORDS - 1}}$`);
export const isKey = (value: string) => value.length <= MAX_KEY_LENGTH && KEY.test(value);
