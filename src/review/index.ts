import { embedOrSay } from '../ai';
import { type Config, isPrivateConnection, loadConfig, type ReviewEnv } from '../config';
import { checkDatabaseUrl, DatabaseError, openDatabase, type Query, warmUpDatabase } from '../database';
import { log } from '../log';
import { isKey } from '../text';
import {
  approve,
  areWaiting,
  clearExpired,
  correct,
  type Fact,
  type Fields,
  findRelated,
  getFact,
  KINDS,
  type Outcome,
  passagesToEmbed,
  readCounts,
  readMemory,
  readQueue,
  readRecent,
  reject,
  restore,
  retire,
  type Seen,
  saveEmbeddings,
  undo,
} from './facts';
import {
  type Draft,
  fieldsOf,
  queuePage,
  recentPage,
  rejectPage,
  type Screen,
  stopPage,
} from './pages/decide';
import { address, type Problem } from './pages/frame';
import { type Event, isEvent, type MemoryScreen, memoryPage } from './pages/memory';
import { STYLE } from './pages/style';
import { messagePage, signedInPage, signInPage } from './pages/words';
import { careFor, holders } from './queue';
import {
  FORGET_LOGIN,
  FORGET_SESSION,
  finishSignIn,
  readSession,
  type Session,
  startSignIn,
} from './session';
import { clean, cleanLine, freeKey, hasForeign, keyFromTitle, toKey } from './text';
import { warmUpPages } from './warm-up';

/** What a signed-in request works with. */
interface Context {
  url: URL;
  query: Query;
  ai: Ai;
  session: Session;
  /** Goes on working after the answer was sent. */
  later(work: Promise<unknown>): void;
}

const UUID = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
const ID = new RegExp(`^${UUID}$`);
const ITEM = new RegExp(`^/(proposals|facts)/(${UUID})$`);
const SEEN = new RegExp(`^(${UUID}):(\\d+)$`);

const EVERY_RESPONSE = {
  // No scripts at all, and nothing from another site.
  'Content-Security-Policy':
    "default-src 'none'; style-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  // Not "no-referrer": with it, browsers send "Origin: null" with our own forms, and that is what stops the others.
  'Referrer-Policy': 'same-origin',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
};

/** Browsers stay on the page, with what was typed: see NO_ENTER. */
const stay = () => new Response(null, { status: 204 });
const page = (body: string, status = 200) =>
  new Response(body, { status, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
const redirect = (location: string, status: 302 | 303 = 303) =>
  new Response(null, { status, headers: { Location: location } });

async function route(request: Request, env: ReviewEnv, execution: ExecutionContext): Promise<Response> {
  const url = new URL(request.url);
  if (!isPrivateConnection(url)) return new Response('HTTPS required', { status: 400 });
  const { method } = request;
  if (method === 'GET' && url.pathname === '/style.css') {
    // The address changes with the content; see STYLE_ADDRESS.
    const headers = { 'Content-Type': 'text/css', 'Cache-Control': 'max-age=31536000, immutable' };
    return new Response(STYLE, { headers });
  }

  const config = loadConfig(env);
  const databaseUrl = checkDatabaseUrl(env.REVIEW_DATABASE_URL, 'brain_review');
  if (!config || !databaseUrl) {
    log('review_denied', { reason: 'not_configured' });
    return page(messagePage('Falta configurar', 'Esta página ainda não tem todos os segredos.'), 503);
  }
  if (method === 'GET' && url.pathname === '/login') return signIn(config, url.origin);
  if (method === 'GET' && url.pathname === '/callback') return finish(config, request);

  // From here on, only the owner. The database is not even opened for anyone else.
  const session = await readSession(config, request);
  if (!session) {
    const reason = method === 'POST' ? 'lost' : url.searchParams.has('bye') ? 'left' : 'new';
    return page(signInPage(reason), 401);
  }
  const context: Context = {
    url,
    query: openDatabase(databaseUrl),
    ai: env.AI,
    session,
    later: (work) => execution.waitUntil(work),
  };
  try {
    if (method === 'GET') return await show(context);
    if (method === 'POST') return await act(context, request);
  } catch (error) {
    if (!(error instanceof DatabaseError)) throw error;
    const text = error.uncertain
      ? 'O banco não confirmou. Se você estava gravando algo, confira antes de repetir.'
      : 'O banco recusou o pedido. Nada foi gravado.';
    return page(messagePage('O banco não respondeu', text, session), 503);
  }
  return new Response('Method not allowed', { status: 405 });
}

async function signIn(config: Config, origin: string): Promise<Response> {
  const { location, cookie } = await startSignIn(config, origin);
  const response = redirect(location, 302);
  response.headers.append('Set-Cookie', cookie);
  return response;
}

async function finish(config: Config, request: Request): Promise<Response> {
  const result = await finishSignIn(config, request);
  let response: Response;
  if ('cookie' in result) {
    log('review_signed_in');
    response = page(signedInPage());
    response.headers.append('Set-Cookie', result.cookie);
  } else {
    log('review_denied', { reason: result.reason });
    const text =
      result.reason === 'account_not_allowed'
        ? 'Esta conta do GitHub não tem acesso.'
        : 'O login não foi concluído. Tente de novo.';
    response = page(messagePage('Não foi possível entrar', text), 403);
  }
  response.headers.append('Set-Cookie', FORGET_LOGIN);
  return response;
}

const notFound = ({ session }: Context) =>
  page(messagePage('Não encontrado', 'Este endereço não existe.', session), 404);

/** The parts of an address that come from the page itself. Anything else there is ignored. */
const readId = (value: unknown) => (typeof value === 'string' && ID.test(value) ? value : null);
const readLater = (value: unknown) => String(value ?? '').match(/\b[0-9a-f]{8}\b/g) ?? [];
const readNumber = (value: string | null) => (/^\d{1,2}$/.test(value ?? '') ? Number(value) : 0);

async function show(context: Context): Promise<Response> {
  const { url, query, session } = context;
  const { pathname, searchParams } = url;
  if (pathname === '/' || pathname === '/all') {
    const list = pathname === '/' ? 'aside' : searchParams.has('pick') ? 'picking' : 'open';
    const view = searchParams.has('edit') ? 'edit' : searchParams.has('clean') ? 'clean' : 'card';
    return showQueue(context, {
      id: readId(searchParams.get('p')),
      later: readLater(searchParams.get('later')),
      back: readNumber(searchParams.get('back')),
      missed: readNumber(searchParams.get('missed')),
      list,
      view,
    });
  }
  if (pathname === '/stop') return page(stopPage(session, await readCounts(query)));
  if (pathname === '/recent') {
    return page(recentPage(session, await readRecent(query, readId(searchParams.get('back')))));
  }
  if (pathname === '/reject') {
    if (searchParams.get('action') === 'stay') return stay();
    const asked = searchParams.has('all') ? 'all' : searchParams.getAll('id').filter(readId);
    if (asked.length === 0) return redirect('/all?pick=1');
    return page(rejectPage(session, await readQueue(query, session.since, null), asked));
  }
  const [, type, id = null] = ITEM.exec(pathname) ?? [];
  if (pathname === '/facts' || type === 'facts') return showMemory(context, id);
  return notFound(context);
}

async function showQueue(context: Context, asked: Partial<Screen>): Promise<Response> {
  const { url, query, session } = context;
  const screen: Screen = {
    ...{ id: null, view: 'card', list: 'aside', later: [], back: 0, missed: 0, draft: null, problem: null },
    ...asked,
  };
  const queue = await readQueue(query, session.since, readId(url.searchParams.get('done')));
  const proposal = queue.proposals.find(({ id }) => id === screen.id);
  if (proposal && screen.view === 'compare') {
    const key = screen.draft?.key || fieldsOf(proposal).key;
    // The queue only knows what is in use about the subject that was proposed.
    if (key !== proposal.key) proposal.related = await findRelated(query, key, proposal.id);
  }
  return page(queuePage(session, queue, screen), screen.problem ? 409 : 200);
}

async function showMemory(
  context: Context,
  id: string | null,
  again: Pick<MemoryScreen, 'draft' | 'problem'> = { draft: null, problem: null },
): Promise<Response> {
  const { url, query, session } = context;
  const { searchParams } = url;
  const words = cleanLine((searchParams.get('words') ?? '').slice(0, 100));
  const old = searchParams.has('old');
  const name = searchParams.get('did');
  const [memory, about, replaced] = await Promise.all([
    readMemory(query, { words, old, id }),
    isEvent(name) ? factOf(query, searchParams.get('fact')) : null,
    isEvent(name) ? factOf(query, searchParams.get('replaced')) : null,
  ]);
  const { shown } = memory;
  if (id && shown?.status !== 'approved' && shown?.status !== 'superseded') return notFound(context);
  const screen: MemoryScreen = {
    words,
    old,
    isOpen: id !== null,
    editing: shown?.status === 'approved' && (searchParams.has('edit') || again.draft !== null),
    ...again,
    event: isEvent(name) && about ? { name, fact: about, replaced } : null,
    embeddingFailed: searchParams.has('unprepared'),
  };
  return page(memoryPage(session, memory, screen), again.problem ? 409 : 200);
}

const factOf = (query: Query, value: string | null) => {
  const id = readId(value);
  return id ? getFact(query, id) : null;
};

/** Every change goes through here, so none can happen with a GET or from another site. */
async function act(context: Context, request: Request): Promise<Response> {
  const { url, session } = context;
  const refuse = (reason: string) => {
    log('review_denied', { reason });
    return page(messagePage('Pedido recusado', 'Ele não veio desta página. Nada foi gravado.', session), 403);
  };
  // The MCP server is on the same site for the cookies, so only the exact origin will do.
  if (request.headers.get('origin') !== url.origin) return refuse('origin');
  const form = await request.formData().catch(() => null);
  if (form?.get('token') !== session.formToken) return refuse('form_token');

  if (form.get('action') === 'stay') return stay();
  if (url.pathname === '/logout') {
    const response = redirect('/?bye=1');
    response.headers.append('Set-Cookie', FORGET_SESSION);
    return response;
  }
  if (url.pathname === '/embed') {
    const done = await embedMissing(context, null);
    log('review_action', { action: 'embed', result: done ? 'done' : 'failed' });
    return redirect(done ? '/facts' : '/facts?unprepared=1');
  }
  if (url.pathname === '/reject') return rejectSeveral(context, readSeen(form, 'seen'));
  if (url.pathname === '/undo') return undoDecision(context, form, readSeen(form, 'seen'));
  const [, type, id] = ITEM.exec(url.pathname) ?? [];
  const [seen] = readSeen(form, 'seen');
  if (!id || seen?.id !== id) return notFound(context);
  if (type === 'facts') return changeFact(context, form, seen);
  return form.get('action') === 'reject' ? rejectOne(context, form, seen) : decide(context, form, seen);
}

/** Values like "<id>:<version>", from the hidden inputs of a page. */
function readSeen(form: FormData, name: string): Seen[] {
  return form.getAll(name).flatMap((value) => {
    const [, id, version] = SEEN.exec(String(value)) ?? [];
    return id && version ? [{ id, version }] : [];
  });
}

const text = (form: FormData, name: string) => String(form.get(name) ?? '');

/** What the owner typed, or null when the form has no text and the proposal is approved as it is. */
function readDraft(form: FormData, stored: Fact): Draft | null {
  if (!form.has('title')) return null;
  const title = cleanLine(text(form, 'title'));
  return {
    title,
    body: clean(text(form, 'body')),
    kind: KINDS.find((kind) => kind === form.get('kind')) ?? '',
    // An empty field is a mistake to point out. A name made up from the title would be stored without being seen.
    key: form.has('key') ? toKey(text(form, 'key')) : (stored.key ?? keyFromTitle(title)),
    other_key: toKey(text(form, 'other_key')),
  };
}

function problemWith({ title, body, kind, key }: Fields): Problem | null {
  // Postgres counts characters, not UTF-16 units.
  const fits = (value: string, max: number) => value.length > 0 && [...value].length <= max;
  if (!fits(title, 120)) return 'no_title';
  if (!fits(body, 2000)) return 'no_body';
  if (!isKey(key)) return 'no_key';
  return kind ? null : 'no_kind';
}

/** What a form of the queue stores if the proposal is approved with it. */
function readAnswer(form: FormData, proposal: Fact) {
  const draft = readDraft(form, proposal);
  const fields: Fields = draft ?? {
    ...fieldsOf(proposal),
    kind: proposal.kind ?? KINDS.find((kind) => kind === form.get('kind')) ?? '',
  };
  const otherKey = toKey(text(form, 'other_key'));
  // The subject of its own that it gets when the fact that is already there stays.
  const key = form.get('action') === 'keep' ? otherKey || freeKey(fields.key, []) : fields.key;
  return { draft, fields, key };
}

/** Where to go after a decision: the next proposal, with a way back from this one. */
const onward = (form: FormData, id: string) =>
  redirect(
    address('/', { p: readId(form.get('next')), done: id, later: readLater(form.get('later')).join() }),
  );

async function rejectOne(context: Context, form: FormData, seen: Seen): Promise<Response> {
  const { length: count } = await reject(context.query, [seen]);
  log('review_action', { action: 'reject', count });
  return count > 0 ? onward(form, seen.id) : tooLate(context, form, seen.id);
}

async function rejectSeveral({ query, session }: Context, seen: Seen[]): Promise<Response> {
  const rejected = seen.length > 0 ? await reject(query, seen) : [];
  log('review_action', { action: 'reject', count: rejected.length });
  const [first] = rejected;
  if (first) return redirect(address('/', { done: first.id, missed: seen.length - rejected.length }));
  const explanation = 'Essas propostas mudaram ou já tinham sido decididas.';
  return page(messagePage('Nada foi rejeitado agora', explanation, session), 409);
}

/** Approves a proposal, alone or in the place of what is in use, or shows the page again when something is missing. */
async function decide(context: Context, form: FormData, seen: Seen): Promise<Response> {
  const { query } = context;
  const { id } = seen;
  const proposal = await getFact(query, id);
  if (proposal?.status !== 'proposed' || proposal.expired || proposal.version !== seen.version) {
    return tooLate(context, form, id, proposal);
  }
  const action = form.get('action');
  const { draft, fields, key } = readAnswer(form, proposal);
  const isClean = form.get('clean') === '1';
  const again = (view: Screen['view'], more: Partial<Screen> = {}) =>
    showQueue(context, { id, view, draft, later: readLater(form.get('later')), ...more });

  if (action === 'edit') return again('edit');
  const care = careFor(proposal);
  // Nobody has seen yet what would be stored, or there is no way to take out what is hidden.
  if (care === 'evidence' || (care === 'hidden' && !isClean && !draft)) return again('card');

  const comparing = action === 'replace' || action === 'keep';
  const problem =
    problemWith({ ...fields, key }) ?? (draft?.other_key && !isKey(draft.other_key) ? 'no_key' : null);
  if (problem) {
    const view = isClean ? 'clean' : 'card';
    const isInField = action === 'save' || problem === 'no_key';
    return again(isInField ? 'edit' : comparing ? 'compare' : view, { problem });
  }
  // The edited text has not been seen with its marks.
  if (action === 'save' && (hasForeign(fields.title) || hasForeign(fields.body))) return again('card');
  if (action !== 'approve' && action !== 'save' && !comparing) return notFound(context);

  const outcome = await approve(
    query,
    seen,
    { ...fields, key },
    action === 'replace' ? readSeen(form, 'replaces') : [],
  );
  log('review_action', { action, result: outcome });
  if (outcome === 'changed') return tooLate(context, form, id);
  if (outcome === 'done') {
    context.later(embedInBackground(context, [id]));
    return onward(form, id);
  }
  const inTheWay = holders(await findRelated(query, key, id), key);
  if (inTheWay.length > 0 && action !== 'keep')
    return again('compare', { problem: comparing ? 'changed' : null });
  // Something that this page cannot see has the name, or somebody has just taken it.
  const typed = draft ?? { ...fields, other_key: '' };
  const suggestion = freeKey(
    fields.key,
    [...inTheWay, { key }].map((fact) => fact.key),
  );
  return again('edit', {
    draft: action === 'keep' ? { ...typed, other_key: suggestion } : { ...typed, key: suggestion },
    problem: inTheWay.length > 0 ? 'taken' : 'reserved',
  });
}

/** What this form asks for is already done, so it is a second tap on its button. An approval with other words is not. */
function isDone(form: FormData, now: Fact): boolean {
  if (!now.just_decided) return false;
  const action = String(form.get('action'));
  if (action === 'reject') return now.status === 'rejected';
  if (now.status !== 'approved' || !['approve', 'save', 'replace', 'keep'].includes(action)) return false;
  const { fields, key } = readAnswer(form, { ...now, ...now.just_decided });
  return (
    now.key === key && now.kind === fields.kind && now.title === fields.title && now.body === fields.body
  );
}

/** The proposal is not as the owner saw it. */
async function tooLate(context: Context, form: FormData, id: string, fact?: Fact | null): Promise<Response> {
  const now = fact === undefined ? await getFact(context.query, id) : fact;
  if (now && isDone(form, now)) return onward(form, id);
  if (now?.status === 'proposed' && !now.expired) return showQueue(context, { id, problem: 'changed' });
  const explanation =
    'Ela já foi decidida, talvez em outra aba, ou venceu. O que você pediu agora não foi gravado. Confira em “Decididas há pouco”, no menu.';
  return page(messagePage('Esta proposta não espera mais a sua decisão', explanation, context.session), 409);
}

async function undoDecision(context: Context, form: FormData, seen: Seen[]): Promise<Response> {
  const { query, session } = context;
  const [first] = seen;
  if (!first) return notFound(context);
  const { outcome, restored } = await undo(query, seen);
  log('review_action', { action: 'undo', result: outcome });
  // The second tap finds what the first one did.
  const isBack = outcome === 'done' || (outcome === 'changed' && (await areWaiting(query, seen)));
  if (!isBack) {
    const explanation =
      outcome === 'key_taken'
        ? 'Outro fato em uso já trata deste assunto. Tire esse fato de uso, em Memória, e tente de novo.'
        : 'O fato mudou depois da decisão, ou já se passaram 24 horas.';
    return page(messagePage('Não deu para desfazer', `${explanation} Nada mudou agora.`, session), 409);
  }
  if (restored.length > 0) context.later(embedInBackground(context, restored));
  if (form.get('from') === 'recent') return redirect(address('/recent', { back: first.id }));
  const later = readLater(form.get('later')).filter((id) => !first.id.startsWith(id));
  return redirect(
    address('/', { p: seen.length === 1 ? first.id : null, back: seen.length, later: later.join() }),
  );
}

async function changeFact(context: Context, form: FormData, seen: Seen): Promise<Response> {
  const { query } = context;
  const { id } = seen;
  const action = form.get('action');
  const isQuiet = form.get('quiet') === '1';
  const finished = (outcome: Outcome) => {
    log('review_action', { action, result: outcome });
    return outcome === 'done';
  };

  if (action === 'correct') {
    const stored = await getFact(query, id);
    if (stored?.status !== 'approved') return notFound(context);
    const draft = readDraft(form, stored);
    if (!draft) return notFound(context);
    const problem = problemWith(draft);
    if (problem) return showMemory(context, id, { draft, problem });
    const outcome = await correct(query, seen, draft);
    if (finished(outcome)) return ready(context, id, 'corrected');
    // Shows the current text, and not what was typed about another one.
    if (outcome === 'changed') return showMemory(context, id, { draft: null, problem: 'changed' });
    const taken = holders(await findRelated(query, draft.key, id), draft.key).length > 0;
    return showMemory(context, id, { draft, problem: taken ? 'taken' : 'reserved' });
  }
  if (action === 'retire') {
    if (!finished(await retire(query, seen)))
      return showMemory(context, id, { draft: null, problem: 'changed' });
    return redirect(isQuiet ? `/facts/${id}` : address('/facts', { did: 'retired', fact: id }));
  }
  if (action === 'restore') {
    const replaced = readSeen(form, 'replaces');
    const outcome = await restore(query, seen, replaced);
    if (finished(outcome)) return ready(context, id, isQuiet ? null : 'restored', replaced);
    const hidden = outcome === 'key_taken' && !(await getFact(query, id))?.related;
    return showMemory(context, id, { draft: null, problem: hidden ? 'reserved' : 'changed' });
  }
  return notFound(context);
}

/** Back to a fact that has a new text to be found by. This time the owner waits, because the page says what is missing. */
async function ready(
  context: Context,
  id: string,
  did: Event | null,
  replaced: Seen[] = [],
): Promise<Response> {
  await embedInBackground(context, [id]);
  const other = replaced.length === 1 ? replaced[0]?.id : null;
  return redirect(address(`/facts/${id}`, { did, fact: did && id, replaced: did && other }));
}

/** The decision is already stored, so nothing that goes wrong here may look like it was not. The memory page shows what is missing. */
async function embedInBackground(context: Context, factIds: string[]): Promise<void> {
  await embedMissing(context, factIds).catch((error) => {
    if (!(error instanceof DatabaseError)) throw error;
  });
}

/**
 * Returns false when some text still has no embedding. All of them go together, and one by one if that fails, so a text that
 * the model refuses does not hold the others back. That is 45 requests at most in the daily run, with 50 in the free plan.
 */
async function embedMissing({ query, ai }: Pick<Context, 'query' | 'ai'>, factIds: string[] | null) {
  const passages = await passagesToEmbed(query, factIds);
  const embed = async (some: typeof passages) => {
    const made = await embedOrSay(
      ai,
      some.map((passage) => passage.text),
    );
    if (made.vectors) await saveEmbeddings(query, some, made.vectors);
    return made;
  };
  if (passages.length === 0) return true;
  const together = await embed(passages);
  if (together.vectors) return true;
  if (!together.tryOthers || passages.length === 1) return false;
  let isDone = true;
  for (const passage of passages) {
    const alone = await embed([passage]);
    if (alone.vectors) continue;
    isDone = false;
    if (!alone.tryOthers) break;
  }
  return isDone;
}

// Compiled while the Worker starts instead of during the first request; see src/index.ts. The first one always fails.
warmUpDatabase().catch(() => {});
warmUpPages();

export default {
  async fetch(request, env, execution) {
    const response = await route(request, env, execution);
    for (const [name, value] of Object.entries(EVERY_RESPONSE)) response.headers.set(name, value);
    if (!response.headers.has('Cache-Control')) response.headers.set('Cache-Control', 'no-store');
    return response;
  },

  /** Every day. A proposal that expired can no longer be approved, so its text should not stay around. */
  async scheduled(_controller, env) {
    const databaseUrl = checkDatabaseUrl(env.REVIEW_DATABASE_URL, 'brain_review');
    if (!databaseUrl) return log('review_denied', { reason: 'not_configured' });
    const query = openDatabase(databaseUrl);
    log('review_cleared', await clearExpired(query));
    // A second chance for what Workers AI missed.
    await embedMissing({ query, ai: env.AI }, null);
  },
} satisfies ExportedHandler<ReviewEnv>;
