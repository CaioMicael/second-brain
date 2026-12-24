import type { Fact, Related } from './facts';
import { cleanLine, hasForeign, hasHidden, isBlank } from './text';

/**
 * Why a proposal needs more than a yes or a no:
 * - "evidence": the quote or the source, which nobody can edit, is not stored the way it shows, or nothing would be left
 *   of the title or of the text. It can only be rejected.
 * - "hidden": part of the title or of the text does not show.
 * - "foreign": it has letters of other alphabets, or an address with more than the usual letters.
 * - "conflict": there is already a fact about the subject.
 */
export type Care = 'evidence' | 'hidden' | 'foreign' | 'conflict';

export interface Item {
  proposal: Fact;
  care: Care | null;
}

/** The facts in use that have this very key. */
export const holders = (related: Related[] | null, key: string | null) =>
  (related ?? []).filter((fact) => fact.key === key);

export function careFor({ title, body, quote, source, related, key }: Fact): Care | null {
  const isAsShown = (text: string | null) => text === null || text === cleanLine(text);
  if (!isAsShown(quote) || !isAsShown(source) || isBlank(title) || isBlank(body)) return 'evidence';
  if (hasHidden(title) || hasHidden(body)) return 'hidden';
  if ([title, body, quote ?? '', source ?? ''].some(hasForeign)) return 'foreign';
  return holders(related, key).length > 0 ? 'conflict' : null;
}

export const expiresSoon = ({ days_left }: Fact) => days_left !== null && days_left <= 7;

/** Attention falls with each decision, so the ones that need it come early, but not before a couple of easy ones. */
const WARM_UP = 2;

/**
 * The order of the queue. It depends only on the proposals and on how many decisions were made since the owner signed
 * in, so a decision takes its proposal out and leaves the others where they were.
 */
export function arrange(proposals: Fact[], decided: number): Item[] {
  const items = proposals.map((proposal) => ({ proposal, care: careFor(proposal) }));
  const rank = ({ care }: Item) => (care === null ? 2 : care === 'conflict' ? 1 : 0);
  const hard = items
    .filter(({ proposal, care }) => care !== null || expiresSoon(proposal))
    .sort((a, b) => rank(a) - rank(b) || (a.proposal.days_left ?? 0) - (b.proposal.days_left ?? 0));
  const easy = items.filter((item) => !hard.includes(item));
  const first = Math.max(0, WARM_UP - decided);
  return [...easy.slice(0, first), ...hard, ...easy.slice(first)];
}
