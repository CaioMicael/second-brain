import { type Html, html } from './markup';
import { annotate } from './text';

/** Above this many pairs of words, comparing costs more CPU than the free plan gives to a whole request. */
const MOST_PAIRS = 40_000;

/** Two texts with a mark on the words that changed, or null when too little is the same for that to help. */
export function compare(before: string, after: string): [Html, Html] | null {
  const [old, now] = [split(before), split(after)];
  const shortest = Math.min(old.words.length, now.words.length);
  let start = 0;
  while (start < shortest && old.words[start] === now.words[start]) start++;
  let end = 0;
  while (end < shortest - start && old.words.at(-1 - end) === now.words.at(-1 - end)) end++;

  const [a, b] = [old, now].map(({ words }) => words.slice(start, words.length - end)) as [
    string[],
    string[],
  ];
  if (a.length * b.length > MOST_PAIRS) return null;
  // The longest sequence of words that both have, from each pair of positions to the end.
  const width = b.length + 1;
  const longest = new Uint16Array((a.length + 1) * width);
  const from = (i: number, j: number) => longest[i * width + j] ?? 0;
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      longest[i * width + j] =
        a[i] === b[j] ? from(i + 1, j + 1) + 1 : Math.max(from(i + 1, j), from(i, j + 1));
    }
  }
  const same = start + end + from(0, 0);
  if (2 * same < 0.5 * (old.words.length + now.words.length)) return null;

  const gone = new Set<number>();
  const added = new Set<number>();
  for (let i = 0, j = 0; i < a.length || j < b.length; ) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      i++;
      j++;
    } else if (j >= b.length || (i < a.length && from(i + 1, j) >= from(i, j + 1))) gone.add(start + i++);
    else added.add(start + j++);
  }
  return [render(old, gone), render(now, added)];
}

interface Split {
  words: string[];
  /** What comes after each word. */
  spaces: string[];
}

function split(text: string): Split {
  const parts = text.split(/(\s+)/);
  return {
    words: parts.filter((_, index) => index % 2 === 0),
    spaces: parts.filter((_, index) => index % 2),
  };
}

function render({ words, spaces }: Split, changed: Set<number>): Html {
  const parts: Html[] = [];
  for (let index = 0; index < words.length; ) {
    const isChanged = changed.has(index);
    let run = '';
    let space = '';
    for (; index < words.length && changed.has(index) === isChanged; index++) {
      run += `${space}${words[index]}`;
      space = spaces[index] ?? '';
    }
    parts.push(isChanged ? html`<mark>${annotate(run)}</mark>` : annotate(run), html`${space}`);
  }
  return html`${parts}`;
}
