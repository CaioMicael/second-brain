import type { Basis } from '../../memory';
import { MAX_KEY_LENGTH } from '../../text';
import type { Counts, Decision, Fact, Fields, Kind, Seen } from '../facts';
import { KINDS } from '../facts';
import { type Html, html, type Value } from '../markup';
import type { Session } from '../session';
import { fromKey, quoted, revealLine } from '../text';
import { ICONS, type Icon, icon } from './icons';
import { STYLE_ADDRESS } from './style';

export const KIND_NAMES: Record<Kind, string> = {
  profile: 'Perfil',
  experience: 'Experiência',
  decision: 'Decisão',
  preference: 'Preferência',
  reference: 'Referência',
};

/** Why a form came back without doing anything. */
export const PROBLEMS = {
  // Does not say that nothing was stored: if the answer to the first attempt was lost, it is the second that fails.
  changed: 'Algo não está mais como você viu. Confira o que vale agora antes de decidir de novo.',
  no_title: 'Escreva um título de até 120 caracteres.',
  no_body: 'Escreva um texto de até 2.000 caracteres.',
  no_kind: 'Escolha o que é isto antes de aprovar.',
  no_key: 'Escreva um assunto de até 5 palavras e 40 letras.',
  taken: 'Outro fato em uso já tem este assunto. Escolha outro nome.',
  // The page cannot see restricted facts, but the database does not let them share a subject with another one either.
  reserved: 'Este assunto já é de um fato reservado, que esta página não pode mostrar. Escolha outro nome.',
} as const;
export type Problem = keyof typeof PROBLEMS;

export const plural = (count: number, one: string, many: string) => (count === 1 ? one : many);

/** An address of this page. Leaves out what is empty. */
export function address(
  path: string,
  params: Record<string, string | number | null | undefined> = {},
): string {
  const query = Object.entries(params)
    .filter(([, value]) => value)
    .map(([name, value]) => `${name}=${encodeURIComponent(String(value))}`);
  return query.length > 0 ? `${path}?${query.join('&')}` : path;
}

export const token = (session: Session) =>
  html`<input type="hidden" name="token" value="${session.formToken}">`;
export const seenInput = (name: string, { id, version }: Seen) =>
  html`<input type="hidden" name="${name}" value="${id}:${version}">`;
/**
 * Comes first in a form where Enter, in a field or on a choice, must not press a button that decides. The answer to this
 * one leaves the page as it is. A disabled button would do for the fields only.
 */
export const NO_ENTER = html`<button class="sr-only" name="action" value="stay" tabindex="-1" aria-hidden="true"></button>`;

/** The name of the page with the decisions that can still be undone. They go on for a day, so it is not about today. */
export const RECENT = 'Decididas há pouco';

interface Frame {
  title: string;
  /** What has just happened. Stays on the screen above the content. */
  banner?: Html | null;
  session?: Session;
  counts?: Counts;
  tab?: 'decide' | 'memory';
  /** For the style sheet. */
  layout?: string;
  /** How the last decision went, for the way its card leaves the screen. */
  was?: Tone;
}

export function frame({ title, banner, session, counts, tab, layout, was }: Frame, body: Html): string {
  const link = (name: typeof tab, href: string, text: string, count = 0) =>
    html`<a class="tab" href="${href}"${tab === name && html` aria-current="page"`}><span class="name">${text}</span>${
      count > 0 && html` <span class="count">${count}</span>`
    }</a>`;
  return html`<!doctype html>
<html lang="pt-BR"${was && html` class="was-${was}"`}>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="format-detection" content="telephone=no, date=no, address=no, email=no, url=no">
<title>${title} · Second Brain</title>
<link rel="stylesheet" href="${STYLE_ADDRESS}">
<body class="${layout}">
${ICONS}
${
  session &&
  html`<header class="bar">
<nav aria-label="Páginas">${link('decide', '/', 'Para decidir', counts?.pending)}${link('memory', '/facts', 'Memória')}</nav>
<button type="button" class="icon-button" popovertarget="menu" aria-label="Mais opções">${icon('more', 22)}</button>
<div class="menu" id="menu" popover>
<a href="/recent">${icon('undo')}${RECENT} ${counts && counts.recent > 0 && html`<span>${counts.recent}</span>`}</a>
${counts && counts.pending > 0 && html`<a href="/reject?all=1">${icon('no')}Rejeitar todas</a>`}
<form method="post" action="/logout">${token(session)}<button>${icon('leave')}Sair</button></form>
</div>
</header>`
}
${banner && html`<div class="top" role="status">${banner}</div>`}
${body}
</body>
</html>`.markup;
}

export type Tone = 'yes' | 'no' | 'plain';

/** What has just been done, and to which fact. */
export interface News {
  tone: Tone;
  icon: Icon;
  verb: string;
  title?: string;
  /** Where the fact is, if it is in the memory. */
  href?: string;
}

export function banner({ tone, icon: name, verb, title, href }: News, undo: Value = null): Html {
  const subject = title !== undefined && quoted(title);
  return html`<div class="banner ${tone}">${icon(name)}<p class="says"><b>${verb}</b>${
    subject && (href ? html` <a href="${href}">${subject}</a>` : html` <span>${subject}</span>`)
  }</p>${undo}</div>`;
}

/** What to call the decisions made in one moment. Several at once are always rejections. */
export function describe(made: Decision[]): News {
  const [first] = made;
  if (!first || made.length > 1) return { tone: 'no', icon: 'no', verb: `${made.length} rejeitadas` };
  const { id, status, title, replaced, kept } = first;
  if (status === 'rejected') return { tone: 'no', icon: 'no', verb: 'Rejeitada', title };
  const both = kept > 1 ? 'Mantidas todas' : 'Mantidas as duas';
  const verb = replaced > 0 ? 'Trocada' : kept > 0 ? both : 'Aprovada';
  return { tone: 'yes', icon: 'yes', verb, title, href: `/facts/${id}` };
}

/** Says which decisions to undo and in which version, like any other form. */
export const undoForm = (session: Session, made: Decision[], more: Value) =>
  made.some(({ can_undo }) => can_undo) &&
  html`<form method="post" action="/undo">${token(session)}${more}${made
    .filter(({ can_undo }) => can_undo)
    .map((decision) => seenInput('seen', decision))}<button class="b link">Desfazer</button></form>`;

/** A message of the page, always outside the card where the text of a proposal is. */
export const notice = (
  tone: 'change' | 'risk' | 'calm',
  name: Icon,
  title: string,
  text: Html | string,
  focus = true,
) =>
  html`<div class="notice ${tone}">${icon(name, 22)}<div><h2${focus && FOCUS}>${title}</h2><p>${text}</p></div></div>`;

/** Reading and the Tab key start here, and not at the top of the page. */
export const FOCUS = html` tabindex="-1" autofocus`;

export const remark = (name: Icon, text: Html | string, isProblem = false) =>
  html`<p class="remark${isProblem && ' problem'}"${isProblem && html` role="alert"`}>${icon(name)}<span>${text}</span></p>`;

/** A whole page that says one thing: there is nothing left, a pause, an error. */
export const state = (
  name: Icon,
  title: string,
  text: string,
  options: { good?: boolean; more?: Html; buttons?: (Html | false)[] } = {},
) =>
  html`<main class="page"><div class="state enter">
<div class="circle${options.good && ' good'}">${icon(name, 32)}</div>
<h1${FOCUS}>${title}</h1>
<p>${text}</p>
${options.more}
<div class="stack lock">${options.buttons}</div>
</div></main>`;

export const button = (kind: string, value: string, label: string, name?: Icon) =>
  html`<button class="b ${kind}" name="action" value="${value}">${name && icon(name)}${label}</button>`;
export const linkButton = (kind: string, href: string, label: string, name?: Icon) =>
  html`<a class="b ${kind}" href="${href}">${name && icon(name)}${label}</a>`;

export const kindOf = ({ kind }: Pick<Fact, 'kind'>) =>
  html`<span class="kind">${kind ? html`${icon(kind, 18)}${KIND_NAMES[kind]}` : 'Sem tipo'}</span>`;

/** What the fact rests on. The label is of the page, and the quote has a shape of its own, so it cannot go on as the page. */
export function proof({ quote, basis }: { quote: string | null; basis: Basis }): Html {
  if (quote) {
    const label = basis === 'documented' ? 'O documento diz:' : 'Segundo o Claude, você disse:';
    return html`<div class="proof"><p class="who">${label}</p><blockquote class="speech">${revealLine(quote)}</blockquote></div>`;
  }
  if (basis === 'documented')
    return html`<p class="proof plain">${icon('reference')}<span>Veio de um documento.</span></p>`;
  if (basis === 'stated') {
    return html`<p class="proof plain">${icon('guess')}<span>Segundo quem anotou, você disse isto. A frase não foi guardada.</span></p>`;
  }
  return html`<p class="proof plain">${icon('guess')}<span><b>O Claude deduziu isto.</b> Confira se é verdade.</span></p>`;
}

/**
 * The key, which Claude gets together with the text. Whoever proposes writes it, so it is never folded away: a sentence there
 * would be approved without being seen.
 */
export const subjectOf = (key: string) => html`<p class="subject">Assunto: <span>${fromKey(key)}</span></p>`;

/** Null when the source is restricted. */
export const originOf = ({ source, source_kind, source_day }: Fact): Html => {
  if (source === null) return html`Origem reservada`;
  return source_kind === 'conversation' ? html`Conversa de ${source_day}` : revealLine(source);
};

export const details = (
  summary: Html | string,
  rows: [name: string, value: Html | string | null | false][],
) =>
  html`<details class="details"><summary>${summary}<span aria-hidden="true">·</span><span class="open">Detalhes${icon('down', 16)}</span></summary>
<dl>${rows.filter(([, value]) => value).map(([name, value]) => html`<dt>${name}</dt><dd>${value}</dd>`)}</dl></details>`;

export const kindPicker = (
  legend: string,
  chosen: string,
) => html`<fieldset class="kinds"><legend>${legend}</legend>
<div class="chips">${KINDS.map(
  (kind) =>
    html`<label><input type="radio" name="kind" value="${kind}"${kind === chosen && html` checked`}><span>${icon(kind, 18)}${KIND_NAMES[kind]}</span></label>`,
)}</div></fieldset>`;

/** The label, the field and what is wrong with it. Browsers count the characters in another way, so the server checks too. */
function field(
  name: string,
  label: string,
  problem: Problem | null,
  input: (attributes: Html) => Html,
  focus = problem !== null,
): Html {
  const attributes = html` id="${name}" name="${name}" autocomplete="off"${focus && html` autofocus`}${
    problem && html` aria-invalid="true" aria-describedby="${name}-problem"`
  }`;
  return html`<div class="field"><label for="${name}">${label}</label>${input(attributes)}${
    problem && html`<p class="wrong" id="${name}-problem" role="alert">${PROBLEMS[problem]}</p>`
  }</div>`;
}

/**
 * The fields that change a fact, all of them in sight, because the button below stores what they have. `subject` is the name
 * on the screen of the field that holds the key.
 */
export function editor(
  fields: Fields,
  problem: Problem | null,
  subject: { name: 'key' | 'other_key'; label: string; value: string; now?: Html },
): Html {
  const only = (...names: Problem[]) => (problem && names.includes(problem) ? problem : null);
  return html`${field('title', 'Título', only('no_title'), (attributes) => html`<input${attributes} value="${fields.title}" maxlength="120">`, !problem || problem === 'no_title')}
${field(
  'body',
  'Texto',
  only('no_body'),
  (attributes) => html`<textarea${attributes} maxlength="2000" rows="4">${fields.body}</textarea>`,
)}
${subject.now}
${field(
  subject.name,
  subject.label,
  only('taken', 'reserved', 'no_key'),
  (attributes) => html`<input${attributes} value="${subject.value}" maxlength="${MAX_KEY_LENGTH}">`,
)}
${kindPicker(fields.kind ? 'Tipo' : 'O que é isto?', fields.kind)}${only('no_kind') && remark('danger', PROBLEMS.no_kind, true)}`;
}
