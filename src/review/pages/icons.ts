import type { Kind } from '../facts';
import { Html, html } from '../markup';

/** Lines on a grid of 24 by 24. */
const PATHS = {
  yes: 'M20 6.5 9.5 17 4 11.5',
  no: 'M18 6 6 18M6 6l12 12',
  later: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7.5V12l3 2',
  edit: 'M4 20l1-4.2L16.3 4.5a1.8 1.8 0 0 1 2.6 0l.6.6a1.8 1.8 0 0 1 0 2.6L8.2 19zM14.5 6.5l3 3',
  undo: 'M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11',
  right: 'M9.5 6l6 6-6 6',
  left: 'M14.5 6l-6 6 6 6',
  down: 'M6 9.5l6 6 6-6',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4',
  danger:
    'M12 9v4.5M12 17h.01M10.3 3.9 1.9 18a2 2 0 0 0 1.7 3h16.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z',
  swap: 'M16 3l4 4-4 4M20 7H4M8 21l-4-4 4-4M4 17h16',
  guess:
    'M9.5 18h5M10.5 21h3M12 3a6 6 0 0 0-3.8 10.6c.8.7 1.3 1.5 1.3 2.4h5c0-.9.5-1.7 1.3-2.4A6 6 0 0 0 12 3z',
  letters: 'M4 18 8.5 6 13 18M5.6 14h5.8M20 18V9h-2.6a2.4 2.4 0 0 0 0 4.8H20M17.6 13.8 15 18',
  both: 'M9 9h11v11H9zM15 9V4H4v11h5',
  keep: 'M12 3l7 3v5c0 5-3 8.3-7 10-4-1.7-7-5-7-10V6z',
  archive: 'M3.5 5h17v4h-17zM5 9v10h14V9M10 13h4',
  leave: 'M14 4h5v16h-5M10 16l4-4-4-4M14 12H4',
  list: 'M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  pause: 'M9 5v14M15 5v14',
  profile: 'M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM4.5 20.5a7.5 7.5 0 0 1 15 0',
  experience: 'M6 21V4M6 4.5h12l-2.5 4 2.5 4H6',
  decision: 'M12 21v-7L5 7M12 14l7-7M5 12V7h5M19 12V7h-5',
  preference: 'M12 20s-7.8-4.7-7.8-10.2A4.2 4.2 0 0 1 12 7.4a4.2 4.2 0 0 1 7.8 2.4C19.8 15.3 12 20 12 20z',
  reference: 'M6.5 3.5h11v17L12 16.3l-5.5 4.2z',
} satisfies Record<Kind, string> & Record<string, string>;
export type Icon = keyof typeof PATHS;

/** Goes once in each page. The icons only point to it, because a list has dozens of them. */
export const ICONS = new Html(
  `<svg class="icons" width="0" height="0" aria-hidden="true">${Object.entries(PATHS)
    .map(([name, path]) => `<symbol id="icon-${name}" viewBox="0 0 24 24"><path d="${path}"/></symbol>`)
    .join('')}</svg>`,
);

/** Always next to a word that says the same. */
export const icon = (name: Icon, size = 20) =>
  html`<svg class="icon" width="${size}" height="${size}" aria-hidden="true"><use href="#icon-${name}"/></svg>`;
