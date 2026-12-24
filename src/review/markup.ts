import { escapeHtml } from '../html';

/** Markup that is ready for the page. Anything else is text, and `html` escapes it. */
export class Html {
  constructor(readonly markup: string) {}
}

export type Value = Html | string | number | null | undefined | false | readonly Value[];

/** Builds markup from a template. Every value is escaped, unless it came from this same function. */
export function html(parts: TemplateStringsArray, ...values: Value[]): Html {
  return new Html(parts.reduce((markup, part, index) => markup + render(values[index - 1]) + part));
}

function render(value: Value): string {
  if (value === null || value === undefined || value === false) return '';
  if (value instanceof Html) return value.markup;
  if (typeof value === 'object') return value.map(render).join('');
  return escapeHtml(String(value));
}
