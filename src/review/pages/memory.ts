import { type Fact, type Fields, type Memory, PAGE_SIZE, type Seen } from '../facts';
import { type Html, html } from '../markup';
import { holders } from '../queue';
import type { Session } from '../session';
import { fromKey, quoted, reveal, revealLine } from '../text';
import {
  address,
  banner,
  button,
  details,
  editor,
  FOCUS,
  frame,
  kindOf,
  linkButton,
  type News,
  NO_ENTER,
  originOf,
  PROBLEMS,
  type Problem,
  plural,
  proof,
  remark,
  seenInput,
  subjectOf,
  token,
} from './frame';
import { icon } from './icons';

/** What has just happened to a fact. Only these names are accepted from the address. */
const EVENTS = {
  retired: 'Fora de uso',
  restored: 'Em uso de novo',
  corrected: 'Corrigida',
} as const;
export type Event = keyof typeof EVENTS;
export const isEvent = (value: string | null): value is Event =>
  value !== null && Object.hasOwn(EVENTS, value);

export interface MemoryScreen {
  words: string;
  old: boolean;
  /** The fact was asked for by its address. On a small screen, it and the list take turns. */
  isOpen: boolean;
  editing: boolean;
  /** What the owner typed and could not be stored. */
  draft: Fields | null;
  problem: Problem | null;
  /** `replaced` is the fact that went out of use for this one to come back. */
  event: { name: Event; fact: Fact; replaced: Fact | null } | null;
  /** Workers AI did not answer when the owner asked again for the embeddings. */
  embeddingFailed: boolean;
}

/** The facts in use, or the ones that are not, and one of them. */
export function memoryPage(session: Session, memory: Memory, screen: MemoryScreen): string {
  const { words, isOpen, event } = screen;
  const { shown } = memory;
  const old = shown ? shown.status === 'superseded' : screen.old;
  return frame(
    { title: 'Memória', session, counts: memory, tab: 'memory', layout: `split ${isOpen ? 'one' : 'all'}` },
    html`<main>
<h1 class="sr-only">Memória</h1>
${event && html`<div class="top" role="status">${eventBanner(session, event)}</div>`}
${factList(session, memory, { ...screen, old })}
<section class="side" aria-label="Fato"><div class="scroll"><div class="inner">
${
  shown
    ? html`${linkButton('link go-back', address('/facts', { old: old ? 1 : null, words }), 'Memória', 'left')}${
        screen.editing ? correction(session, shown, screen) : factView(session, shown, screen.problem)
      }`
    : html`<p class="empty">O que você aprovar aparece aqui.</p>`
}
</div></div></section>
</main>`,
  );
}

const form = (session: Session, seen: Seen, body: Html) =>
  html`<form method="post" action="/facts/${seen.id}" autocomplete="off">${token(session)}${seenInput('seen', seen)}${body}</form>`;

function eventBanner(session: Session, { name, fact, replaced }: NonNullable<MemoryScreen['event']>): Html {
  const undo = (seen: Seen, action: 'restore' | 'retire', replaces: Fact | null = null) =>
    form(
      session,
      seen,
      html`${replaces && seenInput('replaces', replaces)}<input type="hidden" name="quiet" value="1"><button class="b link" name="action" value="${action}">Desfazer</button>`,
    );
  // To undo a return, the fact that had left comes back in the place of this one.
  const back = replaced ? undo(replaced, 'restore', fact) : undo(fact, 'retire');
  const icon = name === 'retired' ? 'archive' : 'yes';
  const news: News = {
    tone: 'plain',
    icon,
    verb: EVENTS[name],
    title: fact.title,
    href: `/facts/${fact.id}`,
  };
  return banner(news, name === 'retired' ? undo(fact, 'restore') : name === 'restored' && back);
}

function factList(
  session: Session,
  memory: Memory,
  { words, old, isOpen, embeddingFailed }: MemoryScreen,
): Html {
  const { facts, shown, in_use, out_of_use, without_embedding } = memory;
  const filter = (isOld: boolean, name: string, count: number) =>
    html`<a href="${address('/facts', { old: isOld ? 1 : null, words })}"${isOld === old && html` aria-current="true"`}>${name} <span>${count}</span></a>`;
  const nothing = words ? 'Nada encontrado.' : old ? 'Nenhum fato fora de uso.' : 'Nada guardado ainda.';
  return html`<section class="queue memory" aria-label="Fatos">
<form class="search" method="get" action="/facts" role="search">${icon('search')}
${old && html`<input type="hidden" name="old" value="1">`}
<input type="search" name="words" value="${words}" maxlength="100" placeholder="Buscar na memória" aria-label="Buscar na memória">
<button class="sr-only">Buscar</button></form>
<nav class="filters" aria-label="Quais fatos">${filter(false, 'Em uso', in_use)}${filter(true, 'Fora de uso', out_of_use)}</nav>
<div class="scroll">
${
  without_embedding > 0 &&
  html`<form class="missing" method="post" action="/embed">${token(session)}
<p>${embeddingFailed && 'A Workers AI não preparou tudo. Tente mais tarde. '}${without_embedding} ${plural(without_embedding, 'fato só é achado', 'fatos só são achados')} pelas mesmas palavras.</p>
<button class="b link">Preparar agora</button></form>`
}
${facts.length === 0 && html`<p class="empty">${nothing}</p>`}
<ul class="rows">${facts.map(
    (fact) =>
      html`<li><a class="row" href="${address(`/facts/${fact.id}`, { words })}"${fact.id === shown?.id && html` aria-current="${isOpen ? 'page' : 'true'}"`}><span class="what"><b>${revealLine(fact.title)}</b><small class="two-lines">${revealLine(fact.body)}</small></span>${icon('right', 18)}</a></li>`,
  )}</ul>
${facts.length === PAGE_SIZE && html`<p class="hint">Aqui estão os ${PAGE_SIZE} mais recentes. Busque uma palavra para achar os outros.</p>`}
</div>
</section>`;
}

function factView(session: Session, fact: Fact, problem: Problem | null): Html {
  const isInUse = fact.status === 'approved';
  const inTheWay = isInUse ? [] : holders(fact.related, fact.key);
  const actions = isInUse
    ? html`<div class="pair">${button('outline big', 'retire', 'Tirar de uso', 'archive')}${linkButton('strong big', address(`/facts/${fact.id}`, { edit: 1 }), 'Corrigir', 'edit')}</div>`
    : html`${inTheWay.map((other) => seenInput('replaces', other))}<div class="stack">${button('strong big', 'restore', 'Voltar a usar', 'undo')}</div>`;
  return html`${problem && remark('danger', PROBLEMS[problem], true)}
<article class="card">
<p class="meta">${kindOf(fact)}</p>
<h2 class="title"${FOCUS}>${revealLine(fact.title)}</h2>
<div class="text">${reveal(fact.body)}</div>
${proof(fact)}
${!isInUse && html`<p class="note">${fact.replaced ? 'Trocado por um mais novo' : 'Você tirou de uso'} em ${fact.superseded_on}.</p>`}
${fact.key && subjectOf(fact.key)}
${details(isInUse ? 'Em uso' : 'Fora de uso', [
  ['Guardado em', fact.approved_on],
  ['Origem', originOf(fact)],
  ['Vale a partir de', fact.valid_from],
  ['Deixa de valer em', fact.valid_to],
])}
</article>
${inTheWay.map((other) =>
  remark('swap', html`Se este voltar, ${quoted(other.title)} sai de uso: os dois tratam do mesmo assunto.`),
)}
<div class="push"></div>
<div class="actions lock">${form(session, fact, actions)}</div>`;
}

function correction(session: Session, fact: Fact, { draft, problem }: MemoryScreen): Html {
  const fields = draft ?? { title: fact.title, body: fact.body, kind: fact.kind ?? '', key: fact.key ?? '' };
  return form(
    session,
    fact,
    html`${NO_ENTER}${problem === 'changed' && remark('danger', PROBLEMS.changed, true)}
<div class="card">${editor(fields, problem, { name: 'key', label: 'Assunto', value: fromKey(fields.key) })}</div>
<p class="hint">A correção não guarda o texto anterior. Se o fato mudou, peça ao Claude para propor o novo.</p>
<div class="push"></div>
<div class="actions"><div class="stack">${button('strong big', 'correct', 'Guardar correção')}${linkButton('quiet', `/facts/${fact.id}`, 'Cancelar')}</div></div>`,
  );
}
