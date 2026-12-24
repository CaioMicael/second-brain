import type { Basis } from '../memory';
import { type Fact, type Fields, KINDS, type Kind, PAGE_SIZE, type Seen } from './facts';
import { type Html, html } from './markup';
import type { Session } from './session';
import { clean, cleanLine, hasHidden, reveal, shorten } from './text';

const KIND_NAMES: Record<Kind, string> = {
  profile: 'Perfil',
  experience: 'Experiência',
  decision: 'Decisão',
  preference: 'Preferência',
  reference: 'Referência',
};
const BASIS_NAMES: Record<Basis, string> = {
  stated: 'Dito por você, segundo quem propôs',
  inferred: 'Inferido por quem propôs, sem citar você',
  documented: 'Documentado',
};

/** What just happened, shown after the redirect that follows a form. Only these names are accepted from the URL. */
const NOTICES = {
  approved: 'Aprovada. O Claude já pode usar este fato.',
  replaced: 'Substituído. O fato anterior foi para o histórico.',
  rejected: 'Rejeição gravada.',
  rejected_some: 'Algumas propostas mudaram ou já tinham sido decididas. Elas não foram rejeitadas agora.',
  corrected: 'Correção gravada.',
  retired: 'Fora de uso. O Claude não vê mais este fato.',
  restored: 'O fato voltou a valer.',
  embedded: 'Busca por sentido pronta.',
  embedding_failed:
    'A busca por sentido ainda não funcionou. O fato continua valendo. Tente de novo mais tarde.',
} as const;
export type Notice = keyof typeof NOTICES;
export const isNotice = (value: string | null): value is Notice =>
  value !== null && Object.hasOwn(NOTICES, value);

/** Why a form came back without doing anything. */
const PROBLEMS = {
  // Does not say that nothing was stored: if the answer to the first attempt was lost, it is the second that fails.
  changed:
    'Algo não está mais como você viu nesta página. Confira o que vale agora antes de decidir de novo.',
  key_taken: 'Já existe um fato aprovado com esta chave. Nada foi gravado.',
  no_title: 'Escreva um título de até 120 caracteres.',
  no_body: 'Escreva um texto de até 2.000 caracteres.',
  no_key: 'Escreva uma chave, com letras ou números.',
  no_kind: 'Escolha o tipo.',
} as const;
export type Problem = keyof typeof PROBLEMS;

const date = (iso: string | null) => iso?.split('-').reverse().join('/') ?? '';
const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

function page(title: string, body: Html, session?: Session, current?: 'proposals' | 'facts'): string {
  const link = (name: typeof current, href: string, text: string) =>
    html`<a href="${href}"${current === name && html` aria-current="page"`}>${text}</a>`;
  return html`<!doctype html>
<html lang="pt-BR">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="format-detection" content="telephone=no, date=no, address=no, email=no, url=no">
<title>${title} · Second Brain</title>
<link rel="stylesheet" href="/style.css">
${
  session &&
  html`<header>
  <nav aria-label="Principal">${link('proposals', '/', 'Propostas')} ${link('facts', '/facts', 'Fatos aprovados')}</nav>
  <form method="post" action="/logout">${token(session)}<button class="quiet">Sair</button></form>
</header>`
}
<main>
<h1>${title}</h1>
${body}
</main>
</html>`.markup;
}

const token = (session: Session) => html`<input type="hidden" name="token" value="${session.formToken}">`;
const seenInput = (name: string, { id, version }: Seen) =>
  html`<input type="hidden" name="${name}" value="${id}:${version}">`;
const noticeBox = (notice: Notice | null) =>
  notice && html`<p class="notice" role="status">${NOTICES[notice]}</p>`;
const problemBox = (problem: Problem | null) =>
  problem && html`<p class="problem" role="alert">${PROBLEMS[problem]}</p>`;

const HIDDEN_WARNING = html`<p class="problem">Este texto tem caracteres que não aparecem na tela ou que trocam a ordem
das palavras. Podem ser um truque para esconder alguma coisa. Eles estão marcados com <mark>[oculto]</mark> e são
retirados do título e do texto que você aprovar.</p>`;

/** Everything the owner needs to judge a fact. `text` replaces the stored one with what the owner typed. */
function factDetails(fact: Fact, text?: Fields): Html {
  const row = (name: string, value: Html | string | null | false) =>
    value && html`<div><dt>${name}</dt><dd>${value}</dd></div>`;
  const { key, kind } = text ?? { key: fact.key, kind: fact.kind };
  return html`<h3>${reveal(text?.title ?? fact.title)}</h3>
<div class="text">${reveal(text?.body ?? fact.body)}</div>
<dl>
${row('Tipo', KIND_NAMES[kind as Kind] ?? 'Sem tipo')}
${row('Chave', key ? html`<code>${key}</code>` : 'Sem chave')}
${row('Base', BASIS_NAMES[fact.basis])}
${row('Citação', fact.quote && html`<q>${reveal(fact.quote)}</q>`)}
${row('Origem', fact.source && html`${reveal(fact.source)}, ${date(fact.source_date)}`)}
${row('Proposta em', fact.status === 'proposed' && date(fact.created_on))}
${row('Decidir até', fact.status === 'proposed' && html`${date(fact.expires_on)} (${daysLeft(fact)})`)}
${row('Aprovado em', date(fact.approved_on))}
${row('Vale a partir de', date(fact.valid_from))}
${row('Deixa de valer em', date(fact.valid_to))}
${row('Fora de uso desde', date(fact.superseded_on))}
</dl>`;
}

const daysLeft = ({ days_left }: Fact) =>
  days_left === 0 ? 'último dia' : plural(days_left ?? 0, 'dia', 'dias');

/** The source goes along with the fact, and no one can edit it. */
const sourceHasHidden = ({ quote, source }: Fact) => hasHidden(quote ?? '') || hasHidden(source ?? '');
const factHasHidden = (fact: Fact) => hasHidden(fact.title) || hasHidden(fact.body) || sourceHasHidden(fact);

export function listPage(
  session: Session,
  { proposals, total }: { proposals: (Fact & { key_taken: boolean })[]; total: number },
  options: { notice: Notice | null; withoutEmbedding: number; selectAll: boolean },
): string {
  const { notice, withoutEmbedding, selectAll } = options;
  const card = (fact: Fact & { key_taken: boolean }) => html`<li class="card">
  <h2><a href="/proposals/${fact.id}">${reveal(fact.title)}</a></h2>
  <div class="text">${reveal(shorten(fact.body, 400))}</div>
  ${factHasHidden(fact) && html`<p class="tag">Tem caracteres ocultos</p>`}
  ${fact.key_taken && html`<p class="tag">Já existe um fato com esta chave</p>`}
  <dl>
    <div><dt>Tipo</dt><dd>${fact.kind ? KIND_NAMES[fact.kind] : 'Sem tipo'}</dd></div>
    <div><dt>Base</dt><dd>${BASIS_NAMES[fact.basis]}</dd></div>
    ${fact.quote && html`<div><dt>Citação</dt><dd><q>${reveal(shorten(fact.quote, 200))}</q></dd></div>`}
    <div><dt>Origem</dt><dd>${reveal(fact.source ?? '')}, ${date(fact.source_date)}</dd></div>
    <div><dt>Decidir até</dt><dd>${date(fact.expires_on)} (${daysLeft(fact)})</dd></div>
  </dl>
  <div class="actions">
    <a class="button" href="/proposals/${fact.id}">Revisar</a>
    <label><input type="checkbox" aria-label="Marcar: ${cleanLine(fact.title)}" name="seen" value="${fact.id}:${fact.version}"${selectAll && html` checked`}> Marcar</label>
  </div>
</li>`;

  return page(
    'Propostas',
    html`${noticeBox(notice)}
${
  withoutEmbedding > 0 &&
  html`<form class="problem" method="post" action="/embed">${token(session)}
  <p>${plural(withoutEmbedding, 'fato aprovado só é achado', 'fatos aprovados só são achados')} pelas mesmas palavras. Falta
  preparar a busca por sentido.</p>
  <button>Preparar agora</button>
</form>`
}
${
  proposals.length === 0
    ? html`<p>Nenhuma proposta para decidir. Quando você pedir ao Claude para guardar algo, a proposta aparece aqui.</p>`
    : html`<p>${plural(total, 'proposta espera', 'propostas esperam')} a sua decisão. O Claude só usa o que você aprovar.</p>
${total > proposals.length && html`<p>Aqui estão as ${PAGE_SIZE} mais novas. As outras aparecem conforme você decidir estas.</p>`}
<form method="post" action="/reject" autocomplete="off">${token(session)}
<ul class="cards">${proposals.map(card)}</ul>
<div class="actions">
  <button class="danger">Rejeitar as marcadas</button>
  ${selectAll ? html`<a href="/">Desmarcar todas</a>` : html`<a href="/?select=all">Marcar todas</a>`}
</div>
</form>`
}`,
    session,
    'proposals',
  );
}

// Every form says autocomplete="off": otherwise a browser may bring back, after a reload, a text or a mark that belongs to
// what was on the screen before.
const editFields = (fields: Fields, withKey: boolean) => html`<label>Título
  <input name="title" value="${fields.title}" maxlength="120"></label>
<label>Texto
  <textarea name="body" maxlength="2000" rows="${Math.min(30, 3 + Math.ceil(fields.body.length / 35))}">${fields.body}</textarea></label>
<label>Tipo
  <select name="kind">${!fields.kind && html`<option value="">Escolha</option>`}${KINDS.map(
    (kind) =>
      html`<option value="${kind}"${kind === fields.kind && html` selected`}>${KIND_NAMES[kind]}</option>`,
  )}</select></label>
${withKey && keyField('Chave', fields.key)}`;

const keyField = (label: string, key: string) => html`<label>${label}
  <input name="key" value="${key}" maxlength="80" autocapitalize="off" spellcheck="false" aria-describedby="key-help"></label>
<p class="help" id="key-help">A chave é o nome do assunto, como <code>forno_principal</code>. Só um fato vale para cada chave.</p>`;

/** What approving would store, unless the owner edits it. */
export const fieldsOf = (fact: Fact): Fields => ({
  key: fact.key ?? '',
  kind: fact.kind ?? '',
  title: cleanLine(fact.title),
  body: clean(fact.body),
});

const isEdited = (fact: Fact, fields: Fields) => {
  const { title, body } = fieldsOf(fact);
  return fields.title !== title || fields.body !== body;
};

export function proposalPage(
  session: Session,
  proposal: Fact,
  options: { fields: Fields; current: Fact[]; problem: Problem | null },
): string {
  const { fields, current, problem } = options;
  const edited = isEdited(proposal, fields);
  const conflict = current.length > 0;
  const incomplete = !fields.kind || !fields.key;
  const rejectButton = html`<button class="danger" name="action" value="reject">Rejeitar</button>`;
  const shown = html`<article class="card">
<h2>${edited ? 'Proposta, com as suas mudanças' : 'Proposta'}</h2>
${factDetails(proposal, edited ? fields : { ...fields, title: proposal.title, body: proposal.body })}
</article>`;

  return page(
    'Decidir proposta',
    html`${problemBox(problem)}
${factHasHidden(proposal) && HIDDEN_WARNING}
${conflict && html`<p class="problem">Já existe fato aprovado com a chave <code>${fields.key}</code>. Compare e escolha.</p>`}
<div class="compare">
${current.map((fact) => html`<article class="card current">\n<h2>O que vale hoje</h2>\n${factDetails(fact)}\n</article>`)}
${shown}
</div>
<p class="help">Quem escreveu a proposta também escolheu a base e a citação. Se você não se lembra de ter dito isso, rejeite.</p>
<form class="decide" method="post" action="/proposals/${proposal.id}" autocomplete="off">${token(session)}
${seenInput('seen', proposal)}${current.map((fact) => seenInput('replaces', fact))}
${
  sourceHasHidden(proposal)
    ? html`<p>Os caracteres ocultos estão na citação ou na origem, que acompanham o fato e não podem ser editadas. Por isso
esta proposta só pode ser rejeitada. Se a informação for boa, peça ao Claude para propor de novo.</p>
${rejectButton}`
    : html`<details${(incomplete || (problem !== null && problem !== 'changed')) && html` open`}>
  <summary>Editar antes de aprovar</summary>
  ${editFields(fields, !conflict)}
  <button name="action" value="preview">Conferir sem aprovar</button>
</details>
${
  conflict
    ? html`<section><h2>É o mesmo assunto, e mudou</h2>
<p>A proposta passa a valer. O que vale hoje vai para o histórico.</p>
<button class="primary" name="action" value="replace">Substituir</button></section>
<section><h2>São fatos diferentes</h2>
<p>Os dois passam a valer. Dê outra chave à proposta.</p>
${keyField('Outra chave', fields.key)}
<button name="action" value="approve">Aprovar com outra chave</button></section>
<section><h2>Nada muda</h2>
<p>O que vale hoje continua. A proposta é descartada.</p>
${rejectButton}</section>`
    : html`<div class="actions">
<button class="primary" name="action" value="approve">Aprovar</button>
${rejectButton}
</div>`
}`
}
</form>`,
    session,
    'proposals',
  );
}

export function factsPage(
  session: Session,
  facts: Fact[],
  { words, old }: { words: string; old: boolean },
): string {
  const tab = (isOld: boolean, text: string) =>
    html`<a href="${isOld ? '/facts?old=1' : '/facts'}"${isOld === old && html` aria-current="page"`}>${text}</a>`;
  return page(
    old ? 'Histórico' : 'Fatos aprovados',
    html`<nav aria-label="Quais fatos">${tab(false, 'Aprovados')} ${tab(true, 'Histórico')}</nav>
<form class="search" method="get" action="/facts" role="search">
  ${old && html`<input type="hidden" name="old" value="1">`}
  <label>Procurar por palavra <input type="search" name="words" value="${words}" maxlength="100"></label>
  <button>Procurar</button>
</form>
${facts.length === 0 && html`<p>${words ? 'Nenhum fato com essas palavras.' : 'Nenhum fato aqui ainda.'}</p>`}
${facts.length === PAGE_SIZE && html`<p>Aqui estão os ${PAGE_SIZE} mais recentes. Procure por uma palavra para achar os outros.</p>`}
<ul class="cards">${facts.map(
      (fact) => html`<li class="card">
  <h2><a href="/facts/${fact.id}">${reveal(fact.title)}</a></h2>
  <div class="text">${reveal(shorten(fact.body, 200))}</div>
  <p class="help">${fact.kind && KIND_NAMES[fact.kind]} · <code>${fact.key}</code></p>
</li>`,
    )}</ul>`,
    session,
    'facts',
  );
}

export function factPage(
  session: Session,
  fact: Fact,
  options: { fields: Fields; problem: Problem | null; notice: Notice | null },
): string {
  const { fields, problem, notice } = options;
  const form = (body: Html) =>
    html`<form class="decide" method="post" action="/facts/${fact.id}" autocomplete="off">${token(session)}${seenInput('seen', fact)}${body}</form>`;
  return page(
    fact.status === 'approved' ? 'Fato aprovado' : 'Fato fora de uso',
    html`${noticeBox(notice)}${problemBox(problem)}
${factHasHidden(fact) && HIDDEN_WARNING}
<article class="card">${factDetails(fact)}</article>
${
  fact.status === 'approved'
    ? html`${
        !fact.has_embedding &&
        form(html`<p class="problem">O Claude só acha este fato pelas mesmas palavras. Falta preparar a busca por sentido.</p>
<button name="action" value="embed">Preparar agora</button>`)
      }
${form(html`<details${problem !== null && problem !== 'changed' && html` open`}>
  <summary>Corrigir</summary>
  ${editFields(fields, true)}
  <p class="help">A correção troca o texto e não guarda o anterior. Se o fato mudou, peça ao Claude para propor o novo.</p>
  <button class="primary" name="action" value="correct">Gravar correção</button>
</details>`)}
${form(html`<p>Se este fato não vale mais ou foi aprovado por engano, tire de uso. Ele fica no histórico.</p>
<button class="danger" name="action" value="retire">Tirar de uso</button>`)}`
    : form(html`<p>O Claude não vê este fato.</p>
<button name="action" value="restore">Voltar a usar</button>`)
}`,
    session,
    'facts',
  );
}

export const signInPage = (lostForm: boolean): string =>
  page(
    'Second Brain',
    html`${lostForm && html`<p class="problem" role="alert">A sua sessão terminou, e nada foi gravado. Entre de novo.</p>`}
<p>Página de aprovação da memória. Só a conta do dono entra.</p>
<p><a class="button primary" href="/login">Entrar com o GitHub</a></p>
<p class="help">A sessão dura uma hora.</p>`,
  );

/** The browser only sends the session cookie to a page opened from this site, so this step comes between. */
export const signedInPage = (): string =>
  page('Entrando', html`<meta http-equiv="refresh" content="0; url=/"><p><a href="/">Continuar</a></p>`);

export const messagePage = (title: string, text: string, session?: Session): string =>
  page(title, html`<p>${text}</p><p><a href="/">Voltar para o início</a></p>`, session);

export const STYLE = `
:root {
  color-scheme: light dark;
  --line: light-dark(#c9ced6, #454b55);
  --soft: light-dark(#f4f5f7, #23272e);
  --main: light-dark(#1d5fbf, #8ab8ff);
  --on-main: light-dark(#fff, #10151c);
  --bad: light-dark(#b3261e, #ffb4ab);
  --warn: light-dark(#fff3d6, #3d3010);
}
* { box-sizing: border-box; }
body { font: 1rem/1.5 system-ui, sans-serif; margin: 0 auto; max-width: 60rem; padding: 0 1rem 4rem; }
header { align-items: center; border-bottom: 1px solid var(--line); display: flex; gap: 1rem; justify-content: space-between; }
nav a { display: inline-block; margin-right: 1rem; padding: .75rem 0; }
nav a[aria-current] { color: inherit; font-weight: 600; text-decoration: none; }
h1 { font-size: 1.5rem; }
h2 { font-size: 1.1rem; margin: 0 0 .5rem; }
h3 { font-size: 1.1rem; margin: 0 0 .5rem; }
a { color: var(--main); }
.cards { list-style: none; margin: 0; padding: 0; }
.card { border: 1px solid var(--line); border-radius: .5rem; margin: 0 0 1rem; padding: 1rem; }
.card.current { border-style: dashed; }
/* Text from outside stays inside its box, whatever it is made of. */
.card { overflow: clip; overflow-wrap: anywhere; }
.text { background: var(--soft); border-left: 4px solid var(--line); padding: .5rem .75rem; white-space: pre-wrap; }
mark { background: var(--bad); color: light-dark(#fff, #10151c); font-family: ui-monospace, monospace; font-size: .85em; }
dl { margin: .75rem 0 0; }
dl div { display: flex; gap: .5rem; padding: .15rem 0; }
dt { flex: 0 0 7rem; font-weight: 600; }
dd { margin: 0; min-width: 0; }
.compare { display: grid; gap: 1rem; grid-template-columns: repeat(auto-fit, minmax(min(100%, 20rem), 1fr)); }
.compare .card { margin: 0; }
.notice, .problem { border-radius: .5rem; padding: .75rem 1rem; }
.notice { background: var(--soft); border: 1px solid var(--main); }
.problem { background: var(--warn); border: 1px solid var(--line); margin: 0 0 1rem; }
.tag { border: 1px solid var(--bad); border-radius: .25rem; color: var(--bad); display: inline-block; margin: .5rem .5rem 0 0; padding: 0 .5rem; }
.help { font-size: .9rem; opacity: .85; }
.actions { align-items: center; display: flex; flex-wrap: wrap; gap: 1rem 1.5rem; margin-top: 1rem; }
label { display: block; font-weight: 600; margin: .75rem 0; }
.actions label { font-weight: 400; margin: 0; padding: .5rem 0; }
input:not([type]), input[type="search"], select, textarea {
  background: transparent; border: 1px solid var(--line); border-radius: .375rem; color: inherit; display: block;
  font: inherit; font-weight: 400; padding: .5rem; width: 100%;
}
textarea { field-sizing: content; min-height: 6rem; }
select { background: light-dark(#fff, #1b1f25); }
input[type="checkbox"] { height: 1.25rem; vertical-align: middle; width: 1.25rem; }
button, .button {
  background: transparent; border: 1px solid var(--main); border-radius: .375rem; color: var(--main); cursor: pointer;
  display: inline-block; font: inherit; font-weight: 600; min-height: 2.75rem; padding: .5rem 1.25rem; text-decoration: none;
}
.primary { background: var(--main); color: var(--on-main); }
.danger { border-color: var(--bad); color: var(--bad); }
.quiet { border-color: transparent; }
summary { cursor: pointer; font-weight: 600; padding: .5rem 0; }
.decide { margin-top: 1rem; }
.decide section { border-top: 1px solid var(--line); margin-top: 1rem; padding-top: 1rem; }
:focus-visible { outline: 3px solid var(--main); outline-offset: 2px; }
`;
