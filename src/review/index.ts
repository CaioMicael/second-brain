import { tryEmbed } from '../ai';
import { type Config, isPrivateConnection, loadConfig, type ReviewEnv } from '../config';
import { checkDatabaseUrl, DatabaseError, openDatabase, type Query, warmUpDatabase } from '../database';
import { EMBEDDING_MODEL } from '../embeddings';
import { log } from '../log';
import {
  approve,
  clearExpired,
  correct,
  countWithoutEmbedding,
  type Fields,
  factsWithKey,
  getFact,
  KINDS,
  listFacts,
  listProposals,
  type Outcome,
  passagesToEmbed,
  reject,
  restore,
  retire,
  type Seen,
  saveEmbeddings,
} from './facts';
import {
  factPage,
  factsPage,
  fieldsOf,
  isNotice,
  listPage,
  messagePage,
  type Notice,
  type Problem,
  proposalPage,
  STYLE,
  signedInPage,
  signInPage,
} from './pages';
import {
  FORGET_LOGIN,
  FORGET_SESSION,
  finishSignIn,
  readSession,
  type Session,
  startSignIn,
} from './session';
import { clean, cleanLine, toKey } from './text';

/** What a signed-in request works with. */
interface Context {
  url: URL;
  query: Query;
  ai: Ai;
  session: Session;
}

const UUID = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
const ITEM = new RegExp(`^/(proposals|facts)/(${UUID})$`);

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

const page = (body: string, status = 200) =>
  new Response(body, { status, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
const redirect = (location: string, status: 302 | 303 = 303) =>
  new Response(null, { status, headers: { Location: location } });

async function route(request: Request, env: ReviewEnv): Promise<Response> {
  const url = new URL(request.url);
  if (!isPrivateConnection(url)) return new Response('HTTPS required', { status: 400 });
  const { method } = request;
  if (method === 'GET' && url.pathname === '/style.css') {
    return new Response(STYLE, { headers: { 'Content-Type': 'text/css', 'Cache-Control': 'max-age=300' } });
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
  if (!session) return page(signInPage(method === 'POST'), 401);
  const context = { url, query: openDatabase(databaseUrl), ai: env.AI, session };
  try {
    if (method === 'GET') return await show(context);
    if (method === 'POST') return await act(context, request);
  } catch (error) {
    if (!(error instanceof DatabaseError)) throw error;
    const text = error.uncertain
      ? 'O banco não confirmou. Se você estava gravando algo, confira na lista antes de repetir.'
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

async function show(context: Context): Promise<Response> {
  const { url, query, session } = context;
  const done = url.searchParams.get('done');
  const notice = isNotice(done) ? done : null;
  if (url.pathname === '/') {
    const [proposals, withoutEmbedding] = await Promise.all([
      listProposals(query),
      countWithoutEmbedding(query, EMBEDDING_MODEL),
    ]);
    const selectAll = url.searchParams.get('select') === 'all';
    return page(listPage(session, proposals, { notice, withoutEmbedding, selectAll }));
  }
  if (url.pathname === '/facts') {
    const words = cleanLine((url.searchParams.get('words') ?? '').slice(0, 100));
    const old = url.searchParams.has('old');
    return page(factsPage(session, await listFacts(query, words, old), { words, old }));
  }
  const [, type, id] = ITEM.exec(url.pathname) ?? [];
  if (!id) return notFound(context);
  return type === 'proposals' ? showProposal(context, id) : showFact(context, id, { notice });
}

/** A form that did nothing comes back with what the owner typed, unless that was about another version. */
interface Again {
  seen: Seen;
  fields: Fields;
  problem: Problem | null;
}

async function showProposal(context: Context, id: string, again?: Again): Promise<Response> {
  const { query, session } = context;
  const proposal = await getFact(query, id);
  if (proposal?.status !== 'proposed' || proposal.expired) {
    const text =
      'Ela já foi decidida, venceu ou foi apagada. Se você acabou de decidir, confira nos fatos aprovados.';
    return page(messagePage('Esta proposta não está mais pendente', text, session), again ? 409 : 404);
  }
  const fields = again?.seen.version === proposal.version ? again.fields : fieldsOf(proposal);
  const current = fields.key ? await factsWithKey(query, fields.key, id) : [];
  const problem = again?.problem ?? null;
  return page(proposalPage(session, proposal, { fields, current, problem }), problem ? 409 : 200);
}

async function showFact(
  context: Context,
  id: string,
  options: { notice?: Notice | null; again?: Again } = {},
): Promise<Response> {
  const { query, session } = context;
  const { notice = null, again } = options;
  const fact = await getFact(query, id);
  if (fact?.status !== 'approved' && fact?.status !== 'superseded') return notFound(context);
  const fields = again?.seen.version === fact.version ? again.fields : fieldsOf(fact);
  const problem = again?.problem ?? null;
  return page(factPage(session, fact, { fields, problem, notice }), problem ? 409 : 200);
}

/** Every change goes through here, so none can happen with a GET or from another site. */
async function act(context: Context, request: Request): Promise<Response> {
  const { url, query, session } = context;
  const refuse = (reason: string) => {
    log('review_denied', { reason });
    return page(messagePage('Pedido recusado', 'Ele não veio desta página. Nada foi gravado.', session), 403);
  };
  // The MCP server is on the same site for the cookies, so only the exact origin will do.
  if (request.headers.get('origin') !== url.origin) return refuse('origin');
  const form = await request.formData().catch(() => null);
  if (form?.get('token') !== session.formToken) return refuse('form_token');

  if (url.pathname === '/logout') {
    const response = redirect('/');
    response.headers.append('Set-Cookie', FORGET_SESSION);
    return response;
  }
  if (url.pathname === '/embed') {
    const done = await embedMissing(context, null);
    log('review_action', { action: 'embed', result: done ? 'done' : 'failed' });
    return redirect(`/?done=${done ? 'embedded' : 'embedding_failed'}`);
  }
  if (url.pathname === '/reject') {
    const seen = readSeen(form, 'seen');
    const count = seen.length > 0 ? await reject(query, seen) : 0;
    log('review_action', { action: 'reject', count });
    return redirect(
      seen.length === 0 ? '/' : `/?done=${count === seen.length ? 'rejected' : 'rejected_some'}`,
    );
  }
  const [, type, id] = ITEM.exec(url.pathname) ?? [];
  const [seen] = readSeen(form, 'seen');
  if (!id || seen?.id !== id) return notFound(context);
  return type === 'proposals' ? decideProposal(context, form, seen) : changeFact(context, form, seen);
}

/** Values like "<id>:<version>", from the hidden inputs of a page. */
function readSeen(form: FormData, name: string): Seen[] {
  return form.getAll(name).flatMap((value) => {
    const [, id, version] = new RegExp(`^(${UUID}):(\\d+)$`).exec(String(value)) ?? [];
    return id && version ? [{ id, version }] : [];
  });
}

function readFields(form: FormData): { fields: Fields; problem: Problem | null } {
  const value = (name: string) => String(form.get(name) ?? '');
  const fields = {
    title: cleanLine(value('title')),
    body: clean(value('body')),
    kind: KINDS.find((kind) => kind === value('kind')) ?? '',
    key: toKey(value('key')),
  };
  // Postgres counts characters, not UTF-16 units.
  const fits = (text: string, max: number) => text.length > 0 && [...text].length <= max;
  let problem: Problem | null = null;
  if (!fields.key) problem = 'no_key';
  if (!fields.kind) problem = 'no_kind';
  if (!fits(fields.body, 2000)) problem = 'no_body';
  if (!fits(fields.title, 120)) problem = 'no_title';
  return { fields, problem };
}

async function decideProposal(context: Context, form: FormData, seen: Seen): Promise<Response> {
  const { query } = context;
  const action = form.get('action');
  if (action === 'reject') {
    const count = await reject(query, [seen]);
    log('review_action', { action: 'reject', count });
    if (count === 0) return showProposal(context, seen.id, { seen, ...readFields(form), problem: 'changed' });
    return redirect('/?done=rejected');
  }

  const { fields, problem } = readFields(form);
  if (action !== 'approve' && action !== 'replace') {
    return showProposal(context, seen.id, { seen, fields, problem: null });
  }
  if (problem) return showProposal(context, seen.id, { seen, fields, problem });
  const outcome = await approve(query, seen, fields, action === 'replace' ? readSeen(form, 'replaces') : []);
  log('review_action', { action, result: outcome });
  if (outcome !== 'done') return showProposal(context, seen.id, { seen, fields, problem: outcome });
  await embedApproved(context, seen.id);
  return redirect(`/?done=${action === 'replace' ? 'replaced' : 'approved'}`);
}

async function changeFact(context: Context, form: FormData, seen: Seen): Promise<Response> {
  const { query } = context;
  const action = form.get('action');
  const answer = (outcome: Outcome, notice: Notice, fields: Fields) => {
    log('review_action', { action, result: outcome });
    if (outcome !== 'done') return showFact(context, seen.id, { again: { seen, fields, problem: outcome } });
    return redirect(`/facts/${seen.id}?done=${notice}`);
  };

  const { fields, problem } = readFields(form);
  if (action === 'correct') {
    if (problem) return showFact(context, seen.id, { again: { seen, fields, problem } });
    const outcome = await correct(query, seen, fields);
    if (outcome === 'done') await embedApproved(context, seen.id);
    return answer(outcome, 'corrected', fields);
  }
  if (action === 'retire') return answer(await retire(query, seen), 'retired', fields);
  if (action === 'restore') {
    const outcome = await restore(query, seen);
    if (outcome === 'done') await embedApproved(context, seen.id);
    return answer(outcome, 'restored', fields);
  }
  if (action === 'embed') {
    const done = await embedMissing(context, seen.id);
    log('review_action', { action, result: done ? 'done' : 'failed' });
    return redirect(`/facts/${seen.id}?done=${done ? 'embedded' : 'embedding_failed'}`);
  }
  return notFound(context);
}

/** The decision is already stored, so nothing that goes wrong here may look like it was not. The pages show what is missing. */
async function embedApproved(context: Context, factId: string): Promise<void> {
  await embedMissing(context, factId).catch((error) => {
    if (!(error instanceof DatabaseError)) throw error;
  });
}

/** Returns false when Workers AI did not answer. */
async function embedMissing({ query, ai }: Context, factId: string | null): Promise<boolean> {
  const passages = await passagesToEmbed(query, EMBEDDING_MODEL, factId);
  if (passages.length === 0) return true;
  const vectors = await tryEmbed(
    ai,
    passages.map(({ text }) => text),
  );
  if (!vectors) return false;
  await saveEmbeddings(query, EMBEDDING_MODEL, passages, vectors);
  return true;
}

// Compiled while the Worker starts instead of during the first request; see src/index.ts. It always fails.
warmUpDatabase().catch(() => {});

export default {
  async fetch(request, env) {
    const response = await route(request, env);
    for (const [name, value] of Object.entries(EVERY_RESPONSE)) response.headers.set(name, value);
    if (!response.headers.has('Cache-Control')) response.headers.set('Cache-Control', 'no-store');
    return response;
  },

  /** Every day. A proposal that expired can no longer be approved, so its text should not stay around. */
  async scheduled(_controller, env) {
    const databaseUrl = checkDatabaseUrl(env.REVIEW_DATABASE_URL, 'brain_review');
    if (!databaseUrl) return log('review_denied', { reason: 'not_configured' });
    log('review_cleared', await clearExpired(openDatabase(databaseUrl)));
  },
} satisfies ExportedHandler<ReviewEnv>;
