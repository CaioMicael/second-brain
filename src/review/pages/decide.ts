import { compare } from '../diff';
import { type Decision, type Fact, type Fields, KINDS, PAGE_SIZE, type Queue, type Recent } from '../facts';
import { type Html, html, type Value } from '../markup';
import { arrange, careFor, expiresSoon, holders, type Item } from '../queue';
import type { Session } from '../session';
import { clean, cleanLine, freeKey, fromKey, keyFromTitle, reveal, revealLine } from '../text';
import {
  address,
  banner,
  button,
  describe,
  details,
  editor,
  FOCUS,
  frame,
  KIND_NAMES,
  kindOf,
  kindPicker,
  linkButton,
  NO_ENTER,
  notice,
  originOf,
  PROBLEMS,
  type Problem,
  plural,
  proof,
  RECENT,
  remark,
  seenInput,
  state,
  subjectOf,
  token,
  undoForm,
} from './frame';
import { type Icon, icon } from './icons';

/** What the owner typed, which is stored nowhere until the decision. */
export interface Draft extends Fields {
  /** The name for the proposal if the fact that is already there stays. */
  other_key: string;
}

export interface Screen {
  /** The proposal to show, unless it is no longer waiting. */
  id: string | null;
  /**
   * "card": the proposal as it came, with the care it needs. "clean": without what was hidden. "edit": the fields.
   * "compare": next to what is in use.
   */
  view: 'card' | 'clean' | 'edit' | 'compare';
  /** On a small screen, the list and the proposal take turns. A large one has both. */
  list: 'aside' | 'open' | 'picking';
  /** Beginnings of the IDs that the owner left for later. They travel in the address, so nothing is stored. */
  later: string[];
  /** How many proposals an undoing brought back, and how many of a rejection had already changed. */
  back: number;
  missed: number;
  draft: Draft | null;
  problem: Problem | null;
}

const short = (id: string) => id.slice(0, 8);

const LABELS: Record<NonNullable<Item['care']>, { icon: Icon; tone: string; text: string }> = {
  evidence: { icon: 'danger', tone: 'risk', text: 'Partes escondidas' },
  hidden: { icon: 'danger', tone: 'risk', text: 'Partes escondidas' },
  foreign: { icon: 'letters', tone: 'risk', text: 'Letras estranhas' },
  conflict: { icon: 'swap', tone: 'change', text: 'Já existe um parecido' },
};

const deadline = ({ days_left }: Fact) =>
  days_left === 0 ? 'Vence hoje' : `Vence em ${days_left} ${plural(days_left ?? 0, 'dia', 'dias')}`;

/** What an approval would store, unless the owner changes it. */
export const fieldsOf = (fact: Fact): Fields => {
  const title = cleanLine(fact.title);
  return { title, body: clean(fact.body), kind: fact.kind ?? '', key: fact.key ?? keyFromTitle(title) };
};

/** The main page: one proposal at a time, and on a large screen the whole queue next to it. */
export function queuePage(session: Session, queue: Queue, screen: Screen): string {
  const { list, back, missed, problem } = screen;
  const items = arrange(queue.proposals, queue.sitting);
  const isLater = ({ proposal }: Item) => screen.later.includes(short(proposal.id));
  const current =
    items.find(({ proposal }) => proposal.id === screen.id) ?? items.find((item) => !isLater(item));
  // The one on the screen is not for later anymore.
  const later = screen.later.filter((id) => !current || id !== short(current.proposal.id));
  const link = (id: string | null | undefined, more: Record<string, string> = {}) =>
    address('/', { p: id, later: later.join(), ...more });

  let top: Html | null = null;
  if (back > 1) top = banner({ tone: 'plain', icon: 'undo', verb: `Voltaram ${back} propostas` });
  else if (back === 1 && current) top = cameBack(current.proposal.title);
  else if (queue.done.length > 0) {
    const others = plural(
      missed,
      'já tinha mudado e não foi rejeitada',
      'já tinham mudado e não foram rejeitadas',
    );
    top = html`${banner(describe(queue.done), undoForm(session, queue.done, laterInput(later)))}${
      missed > 0 && remark('danger', `${missed} ${others} agora.`)
    }`;
  }
  const frameOf = (title: string, layout: string, body: Html) =>
    frame(
      {
        title,
        session,
        counts: queue,
        tab: 'decide',
        layout,
        banner: layout === 'plain' ? top : null,
        was: back > 0 || queue.done.length === 0 ? 'plain' : describe(queue.done).tone,
      },
      body,
    );

  if (!current) return frameOf('Para decidir', 'plain', nothingLeft(queue, items.length));
  // A pause after ten decisions, when the last one has just been made.
  if (queue.done.length === 1 && queue.sitting % 10 === 0 && queue.sitting > 0 && !problem) {
    return frameOf('Pausa', 'plain', pause(queue, link(current.proposal.id)));
  }

  const position = items.indexOf(current);
  const waiting = [...items.slice(position + 1), ...items.slice(0, position)].filter(
    (item) => !isLater(item),
  );
  const next = waiting[0]?.proposal.id ?? null;
  const number = queue.sitting + position + 1;
  const total = queue.sitting + queue.pending;

  return frameOf(
    'Para decidir',
    `split ${list === 'aside' ? 'one' : 'all'}`,
    html`<main>
<h1 class="sr-only">Para decidir</h1>
${top && html`<div class="top" role="status">${top}</div>`}
${queueList(items, queue, { current, picking: list === 'picking', link })}
<section class="side" aria-label="Proposta">
<div class="scroll"><div class="inner">
<p class="step"><span>${number} de ${total}</span><progress max="${total}" value="${number}" aria-hidden="true"></progress>${linkButton('link', address('/all', { p: current.proposal.id, later: later.join() }), 'Ver todas')}</p>
${problem === 'changed' && remark('danger', PROBLEMS.changed, true)}
${proposalForm(session, current, { ...screen, later, next, link })}
</div></div>
</section>
</main>`,
  );
}

const cameBack = (title: string) => banner({ tone: 'plain', icon: 'undo', verb: 'Voltou', title });
const laterInput = (later: string[]) =>
  later.length > 0 && html`<input type="hidden" name="later" value="${later.join()}">`;

interface Place {
  next: string | null;
  link(id: string | null | undefined, more?: Record<string, string>): string;
}

function proposalForm(session: Session, { proposal, ...item }: Item, screen: Screen & Place): Html {
  const { view, draft, problem, later, next, link } = screen;
  const care = draft ? careFor({ ...proposal, ...draft, kind: null }) : item.care;
  const isClean = care === 'hidden' && (view === 'clean' || view === 'compare');
  const fields = draft ?? { ...fieldsOf(proposal), other_key: '' };
  const missingKind = !proposal.kind && !draft?.kind;
  const isConflict =
    (view === 'compare' || care === 'conflict') && holders(proposal.related, fields.key).length > 0;

  const editButton = draft
    ? button('quiet', 'edit', 'Editar', 'edit')
    : linkButton('quiet', link(proposal.id, { edit: '1' }), 'Editar', 'edit');
  const laterButton = linkButton(
    'quiet',
    address('/', { p: next, later: [...later, short(proposal.id)].join() }),
    'Decidir depois',
    'later',
  );
  const minor = (...buttons: (Html | false)[]) => html`<div class="minor">${buttons}</div>`;
  const rejectButton = (kind: string) => button(kind, 'reject', 'Rejeitar', 'no');
  const picker =
    missingKind &&
    html`${kindPicker('O que é isto?', '')}${problem === 'no_kind' && remark('danger', PROBLEMS.no_kind, true)}`;

  const wrap = (content: Html, hidden: Value = null) =>
    html`<form class="decide" method="post" action="/proposals/${proposal.id}" autocomplete="off">${NO_ENTER}${token(session)}${seenInput('seen', proposal)}
${next && html`<input type="hidden" name="next" value="${next}">`}${laterInput(later)}
${isClean && html`<input type="hidden" name="clean" value="1">`}${hidden}
${content}
</form>`;
  // What was typed goes along until the decision.
  const typed =
    draft &&
    (['title', 'body', 'kind', 'key', 'other_key'] as const)
      .filter((name) => draft[name])
      .map((name) => html`<input type="hidden" name="${name}" value="${draft[name]}">`);

  if (view === 'edit') {
    const inUse = holders(proposal.related, proposal.key).length > 0;
    const other = draft?.other_key || nextName(proposal);
    return wrap(html`<div class="card">${editor(
      fields,
      problem,
      inUse
        ? {
            name: 'other_key',
            label: 'Assunto, se você mantiver os dois',
            value: fromKey(other),
            now: subjectOf(fields.key),
          }
        : { name: 'key', label: 'Assunto', value: fromKey(fields.key) },
    )}</div>
<div class="push"></div>
<div class="actions"><div class="stack">${
      inUse
        ? button('strong big', 'save', 'Usar a minha edição')
        : button('yes big', 'save', 'Aprovar com a minha edição', 'yes')
    }${linkButton('quiet', link(proposal.id), 'Cancelar')}</div></div>`);
  }

  const lines = proposal.body.split('\n').length;
  const size =
    lines > 40 &&
    !draft &&
    notice(
      'calm',
      'list',
      'Texto muito comprido',
      `São ${lines} linhas. Os botões só aparecem depois da última.`,
      false,
    );
  if (isConflict)
    return wrap(
      comparison(proposal, { fields, draft, isClean, size, picker, minor: minor(editButton, laterButton) }),
      typed,
    );

  const card = html`<article class="card moving enter">
<p class="meta">${kindOf({ kind: (draft?.kind as Fact['kind']) || proposal.kind })}${expiresSoon(proposal) && html`<span class="deadline">${icon('later', 18)}${deadline(proposal)}</span>`}</p>
<h2 class="title"${care === null && FOCUS}>${revealLine(isClean || draft ? fields.title : proposal.title)}</h2>
<div class="text">${reveal(isClean || draft ? fields.body : proposal.body)}</div>
${proof(proposal)}
${foot(proposal, fields.key)}
</article>`;
  const actions = (small: Html, buttons: Html) =>
    html`${picker}<div class="push"></div><div class="actions lock">${small}${buttons}</div>`;

  if (care === 'evidence') {
    return wrap(html`${notice('risk', 'danger', 'Cuidado com esta', 'Este texto tem partes escondidas. Pode ser um truque.')}${size}${card}
${remark('danger', 'Só dá para rejeitar. Se a informação for boa, peça ao Claude para propor de novo.')}
<div class="push"></div><div class="actions lock">${minor(laterButton)}<div class="stack">${rejectButton('no-solid big')}</div></div>`);
  }
  if (care === 'hidden' && !isClean) {
    return wrap(html`${notice('risk', 'danger', 'Cuidado com esta', 'Este texto tem partes escondidas. Pode ser um truque.')}${size}${card}
<div class="push"></div><div class="actions lock">${minor(laterButton)}<div class="stack">${linkButton('link', link(proposal.id, { clean: '1' }), 'Ver sem as partes escondidas')}${rejectButton('no-solid big')}</div></div>`);
  }
  if (care === 'hidden') {
    return wrap(html`${notice('risk', 'danger', 'É exatamente isto que será guardado', 'As partes escondidas foram retiradas. Leia de novo antes de decidir.')}${size}${card}
${actions(
  minor(linkButton('quiet', link(proposal.id), 'Mostrar as partes'), laterButton),
  html`<div class="stack">${rejectButton('no-solid big')}${button('yes-line', 'approve', 'Aprovar este texto', 'yes')}</div>`,
)}`);
  }
  if (care === 'foreign') {
    return wrap(
      html`${notice('risk', 'letters', 'Cuidado com esta', 'As letras ou os sinais marcados não são os comuns, embora pareçam. É um jeito conhecido de imitar sites e nomes.')}${size}${card}
${actions(
  minor(editButton, laterButton),
  html`<div class="stack">${rejectButton('no-solid big')}${button('yes-line', 'approve', 'Aprovar mesmo assim', 'yes')}</div>`,
)}`,
      typed,
    );
  }
  return wrap(
    html`${size}${card}
${actions(
  minor(editButton, laterButton),
  html`<div class="pair">${rejectButton('no big')}${button('yes big', 'approve', 'Aprovar', 'yes')}</div>`,
)}`,
    typed,
  );
}

const foot = (proposal: Fact, key: string) => html`${subjectOf(key)}
${details(originOf(proposal), [
  ['Origem', proposal.source && html`${revealLine(proposal.source)}, ${proposal.source_day}`],
  ['Proposta em', proposal.created_on],
  ['Decidir até', proposal.expires_on],
])}`;

/** "Forno principal 2": the subject of the proposal if the fact that is already there stays. */
const nextName = (proposal: Fact) =>
  freeKey(
    proposal.key ?? '',
    (proposal.related ?? []).map(({ key }) => key),
  );

/** What is in use next to what is proposed, and three ways out with the same weight. */
function comparison(
  proposal: Fact,
  options: {
    fields: Draft;
    draft: Draft | null;
    isClean: boolean;
    size: Html | false;
    picker: Html | false;
    minor: Html;
  },
): Html {
  const { fields, draft, isClean, size, picker, minor } = options;
  const saved = holders(proposal.related, fields.key);
  const [only] = saved;
  const several = saved.length !== 1;
  const [title, body] = isClean || draft ? [fields.title, fields.body] : [proposal.title, proposal.body];
  const kind = KINDS.find((name) => name === fields.kind) ?? null;
  const titles = !several && only ? compare(cleanLine(only.title), cleanLine(title)) : null;
  const bodies = !several && only ? compare(clean(only.body ?? ''), clean(body)) : null;
  const other =
    fields.other_key ||
    freeKey(
      fields.key,
      (proposal.related ?? []).map(({ key }) => key),
    );
  const choice = (value: string, name: Icon, label: string, text: Html | string) =>
    html`<button class="choice" name="action" value="${value}">${icon(name, 22)}<span><b>${label}</b><small>${text}</small></span></button>`;

  return html`${notice('change', 'swap', 'Isto mudou?', several ? `Já existem ${saved.length} fatos sobre este assunto.` : 'Já existe um fato sobre este assunto.')}
${size}
<div class="sides moving enter">
<div><h3>Guardado hoje</h3>${saved.map(
    (fact) => html`<div class="card saved">
<p class="meta">${kindOf(fact)}</p>
<p class="title">${titles ? titles[0] : revealLine(fact.title)}</p>
<div class="text">${bodies ? bodies[0] : reveal(fact.body ?? '')}</div>
<p class="foot">Guardado em ${fact.approved_on}</p>
</div>`,
  )}</div>
<div><h3>${draft ? 'O Claude propõe, com a sua edição' : 'O Claude propõe'}</h3><article class="card">
<p class="meta">${kindOf({ kind })}</p>
<h2 class="title">${titles ? titles[1] : revealLine(title)}</h2>
<div class="text">${bodies ? bodies[1] : reveal(body)}</div>
${proof(proposal)}
${foot(proposal, fields.key)}
</article></div>
</div>
${picker}
<div class="push"></div>
<div class="lock">${minor}
${saved.map((fact) => seenInput('replaces', fact))}
${!fields.other_key && html`<input type="hidden" name="other_key" value="${other}">`}
<div class="three">
${choice('replace', 'swap', 'Trocar pelo novo', several ? 'Os antigos ficam em “Fora de uso”.' : 'O antigo fica em “Fora de uso”.')}
${choice('keep', 'both', several ? 'Manter todos' : 'Manter os dois', `São assuntos diferentes. O novo fica em “${fromKey(other)}”.`)}
${choice('reject', 'keep', several ? 'Manter os atuais' : 'Manter o atual', 'A proposta é rejeitada.')}
</div></div>`;
}

function queueList(
  items: Item[],
  queue: Queue,
  options: { current: Item | null; picking: boolean; link: (id: string) => string },
): Html {
  const { current, picking, link } = options;
  const row = (item: Item) => {
    const { proposal, care } = item;
    const label = care && LABELS[care];
    const remarkable = label ? label.text : expiresSoon(proposal) && deadline(proposal);
    const text = html`<span class="what"><b>${revealLine(proposal.title)}</b><small>${proposal.kind ? KIND_NAMES[proposal.kind] : 'Sem tipo'}${
      remarkable && html` · <em>${remarkable}</em>`
    }</small></span>`;
    if (picking) {
      return html`<li><label class="row ${label?.tone}"><input type="checkbox" name="id" value="${proposal.id}">${text}</label></li>`;
    }
    return html`<li><a class="row ${label?.tone}" href="${link(proposal.id)}"${item === current && html` aria-current="true"`}>${icon(label?.icon ?? proposal.kind ?? 'list')}${text}</a></li>`;
  };
  const rows = html`<div class="scroll"><ul class="rows">${items.map(row)}</ul>
${queue.pending > items.length && html`<p class="hint">Aqui estão as ${PAGE_SIZE} mais antigas, de ${queue.pending}. As outras aparecem conforme você decidir estas.</p>`}</div>`;
  const back = linkButton('link go-back', link(current?.proposal.id ?? ''), 'Voltar', 'left');

  // Asking for the confirmation changes nothing, so it is a GET.
  if (picking) {
    return html`<form class="queue picking" method="get" action="/reject" autocomplete="off" aria-label="Todas as propostas">${NO_ENTER}
<div class="head"><h2>Escolha as que quer rejeitar</h2>${linkButton('link', '/reject?all=1', 'Rejeitar todas')}</div>
${rows}
<div class="tray">${linkButton('outline', address('/all', { p: current?.proposal.id }), 'Cancelar')}<button class="b no-solid">${icon('no')}<span>Rejeitar <span class="picked"></span></span></button></div>
</form>`;
  }
  return html`<section class="queue" aria-label="Todas as propostas">${back}
<div class="head"><h2>Todas</h2>${linkButton('link', address('/all', { p: current?.proposal.id, pick: '1' }), 'Selecionar')}</div>
${rows}
</section>`;
}

const SEE_MEMORY = linkButton('link', '/facts', 'Ver a memória');
const seeRecent = ({ recent }: { recent: number }) => recent > 0 && linkButton('link', '/recent', RECENT);

function nothingLeft(queue: Queue, left: number): Html {
  if (left === 0) {
    return state(
      'yes',
      'Tudo decidido.',
      'Quando você pedir ao Claude para guardar algo, a proposta aparece aqui.',
      {
        good: true,
        buttons: [SEE_MEMORY, seeRecent(queue)],
      },
    );
  }
  return state('later', 'Você viu todas.', `${left} ${plural(left, 'ficou', 'ficaram')} para depois.`, {
    buttons: [
      linkButton('strong big', '/', left === 1 ? 'Rever a que ficou' : `Rever as ${left}`),
      linkButton('outline big', '/stop', 'Parar por hoje'),
      seeRecent(queue),
    ],
  });
}

function pause(queue: Queue, on: string): Html {
  const { pending, approvals } = queue;
  const rejections = 10 - approvals;
  return state('pause', 'Pausa. Você decidiu 10.', `${plural(pending, 'Falta', 'Faltam')} ${pending}.`, {
    more: html`<p class="score"><span class="yes">${icon('yes')}${approvals} ${plural(approvals, 'aprovada', 'aprovadas')}</span><span class="no">${icon('no')}${rejections} ${plural(rejections, 'rejeitada', 'rejeitadas')}</span></p>`,
    buttons: [
      linkButton('strong big', on, 'Continuar'),
      linkButton('outline big', '/stop', 'Parar por hoje'),
      seeRecent(queue),
    ],
  });
}

export const stopPage = (session: Session, counts: { pending: number; recent: number }): string =>
  frame(
    { title: 'Por hoje é só', session, counts, tab: 'decide', layout: 'plain' },
    state(
      'later',
      'Por hoje é só.',
      `${counts.pending} ${plural(counts.pending, 'proposta continua', 'propostas continuam')} aqui para depois.`,
      { buttons: [linkButton('outline big', '/', 'Voltar a decidir'), SEE_MEMORY, seeRecent(counts)] },
    ),
  );

/** Shows what is about to be rejected. The form names the versions that are on this very screen. */
export function rejectPage(session: Session, queue: Queue, asked: string[] | 'all'): string {
  const items = arrange(queue.proposals, queue.sitting).filter(
    ({ proposal }) => asked === 'all' || asked.includes(proposal.id),
  );
  const count = items.length;
  return frame(
    { title: 'Rejeitar propostas', session, counts: queue, tab: 'decide', layout: 'plain' },
    html`<main class="page"><form class="confirm" method="post" action="/reject">${token(session)}
<h1${FOCUS}>${count === 1 ? 'Rejeitar esta proposta?' : `Rejeitar estas ${count} propostas?`}</h1>
<p>Dá para desfazer.${asked === 'all' && queue.pending > count && ` As outras ${queue.pending - count} continuam na fila.`}</p>
<ul class="rows">${items.map(
      ({ proposal }) =>
        html`<li class="row">${seenInput('seen', proposal)}${icon(proposal.kind ?? 'list')}<span class="what">${revealLine(proposal.title)}</span></li>`,
    )}</ul>
<div class="tray">${linkButton('outline big', asked === 'all' ? '/' : '/all?pick=1', 'Cancelar')}<button class="b no-solid big">${icon('no')}${count === 1 ? 'Rejeitar' : `Rejeitar as ${count}`}</button></div>
</form></main>`,
  );
}

export function recentPage(session: Session, recent: Recent): string {
  const groups = new Map<string, Decision[]>();
  for (const decision of recent.decisions) {
    const group = groups.get(decision.moment);
    if (group) group.push(decision);
    else groups.set(decision.moment, [decision]);
  }
  const row = (made: Decision[]) => {
    const undo = undoForm(session, made, html`<input type="hidden" name="from" value="recent">`);
    return html`<li>${banner(describe(made), undo || html` <span class="note">Já mudou depois</span>`)}</li>`;
  };
  return frame(
    {
      title: RECENT,
      session,
      counts: recent,
      layout: 'plain',
      banner: recent.back === null ? null : cameBack(recent.back),
    },
    html`<main class="page">${linkButton('link go-back', '/', 'Voltar', 'left')}
<h1${FOCUS}>${RECENT}</h1>
${groups.size === 0 ? html`<p class="empty">Nenhuma decisão nas últimas 24 horas.</p>` : html`<ul class="made">${[...groups.values()].map(row)}</ul>`}
</main>`,
  );
}
