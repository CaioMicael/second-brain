import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReviewEnv } from '../src/config';
import { STYLE_ADDRESS } from '../src/review/pages/style';
import { DATABASE_HOST, databaseUrl } from './support/database-url';
import { events, github, logs, ORIGIN } from './support/harness';
import {
  callReview,
  Owner,
  propose,
  REVIEW,
  read,
  removeProposals,
  signedIn,
  stored,
} from './support/review';
import { OWNER_ID } from './support/secrets';

const NOBODY = '00000000-0000-4000-8000-000000000000';
const PAGES = [
  ...['/', `/?p=${NOBODY}`, '/all', '/all?pick=1', '/recent', '/stop', '/reject?all=1'],
  ...['/facts', '/facts?old=1', `/facts/${NOBODY}`, `/proposals/${NOBODY}`, '/anything'],
];
const FORMS = ['/reject', '/undo', '/embed', '/logout', `/proposals/${NOBODY}`, `/facts/${NOBODY}`];

/** Hosts that the Worker called. */
const called = () =>
  vi.mocked(fetch).mock.calls.map(([input, init]) => new URL(new Request(input, init).url).hostname);

const sessionCookie = (response: Response) =>
  response.headers.getSetCookie().find((cookie) => cookie.startsWith('__Host-session='));

/** The name and value of a cookie, as the browser would send it. */
const pairOf = (cookie: string | undefined) => cookie?.split(';')[0] ?? '';

beforeEach(() => {
  vi.mocked(fetch).mockClear();
});
afterEach(async () => {
  vi.useRealTimers();
  await removeProposals();
});

describe('who gets in', () => {
  it.each<[string, Partial<ReviewEnv>]>([
    ['no client ID', { GITHUB_CLIENT_ID: undefined }],
    ['no client secret', { GITHUB_CLIENT_SECRET: undefined }],
    ['no owner', { ALLOWED_GITHUB_USER_ID: undefined }],
    ['a login instead of the numeric ID', { ALLOWED_GITHUB_USER_ID: 'someone' }],
    ['no database', { REVIEW_DATABASE_URL: undefined }],
    ['the database role of the MCP server', { REVIEW_DATABASE_URL: databaseUrl('brain_mcp') }],
    ['the owner of the database', { REVIEW_DATABASE_URL: databaseUrl('owner') }],
  ])('nobody, with %s', async (_, settings) => {
    const owner = await signedIn();
    owner.change(settings);
    for (const path of ['/', '/login', '/callback?code=x&state=x']) {
      const response = await owner.open(REVIEW + path);
      expect(response.status).toBe(503);
      expect(response.headers.getSetCookie()).toEqual([]);
    }
    expect(events('review_denied').at(-1)).toMatchObject({ reason: 'not_configured' });
  });

  it.each(PAGES)('nobody without a session, at %s', async (path) => {
    const page = await read(await callReview(REVIEW + path));
    expect(page.status).toBe(401);
    expect(page.links.filter((link) => !link.startsWith('#'))).toEqual([STYLE_ADDRESS, '/login']);
    expect(called()).not.toContain(DATABASE_HOST);
  });

  it.each(FORMS)('nobody without a session, posting to %s', async (path) => {
    const response = await callReview(REVIEW + path, {
      method: 'POST',
      headers: { origin: REVIEW },
      body: new URLSearchParams({ token: 'undefined' }),
    });
    expect(response.status).toBe(401);
    expect(await response.text()).toContain('Nada foi gravado');
    expect(called()).not.toContain(DATABASE_HOST);
  });

  it('the owner, for an hour, in this browser only', async () => {
    const owner = new Owner();
    const response = await owner.signIn();
    expect(response.status).toBe(200);
    expect(sessionCookie(response)).toMatch(
      /^__Host-session=[^;]+; Path=\/; Secure; HttpOnly; SameSite=Strict; Max-Age=3600$/,
    );
    expect((await owner.see('/')).status).toBe(200);
    expect((await new Owner().see('/')).status).toBe(401);
    expect(events('review_signed_in')).toHaveLength(1);

    vi.setSystemTime(Date.now() + 61 * 60 * 1000);
    expect((await owner.see('/')).status).toBe(401);
  });

  it('no other GitHub account', async () => {
    const other = new Owner();
    const response = await other.signIn(OWNER_ID + 1);
    expect(response.status).toBe(403);
    expect(sessionCookie(response)).toBeUndefined();
    expect((await other.see('/')).status).toBe(401);
    expect(events('review_denied')[0]).toMatchObject({ reason: 'account_not_allowed' });
  });

  it('nobody whose account is no longer allowed, even with a session', async () => {
    const owner = await signedIn();
    owner.change({ ALLOWED_GITHUB_USER_ID: '2002' });
    expect((await owner.see('/')).status).toBe(401);
  });

  it('nobody after signing out', async () => {
    const owner = await signedIn();
    const page = await owner.press(await owner.see('/'), 'Sair');
    expect(page.status).toBe(401);
    expect(page.text).toContain('Você saiu.');
  });
});

describe('signing in', () => {
  it('asks GitHub with PKCE, without scopes, and comes back only to this page', async () => {
    const response = await callReview(
      `${REVIEW}/login?next=https://evil.example&redirect_uri=https://evil.example`,
    );
    expect(response.status).toBe(302);
    const url = new URL(response.headers.get('location') ?? '');
    expect(url.origin + url.pathname).toBe('https://github.com/login/oauth/authorize');
    expect(url.searchParams.get('redirect_uri')).toBe(`${REVIEW}/callback`);
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.has('scope')).toBe(false);
    expect(url.href).not.toContain('evil');
    expect(response.headers.getSetCookie()).toEqual([
      expect.stringMatching(/^__Host-login=[^;]+; Path=\/; Secure; HttpOnly; SameSite=Lax; Max-Age=600$/),
    ]);
  });

  it('refuses an answer that this browser did not ask for, without calling GitHub', async () => {
    const attacker = await callReview(`${REVIEW}/login`);
    const callback = github.authorize(attacker.headers.get('location') ?? '', OWNER_ID);
    const victim = new Owner();
    expect((await victim.open(callback)).status).toBe(403);
    // Now with a sign-in of its own, which has another state.
    await victim.open(`${REVIEW}/login`);
    const response = await victim.open(callback);
    expect(response.status).toBe(403);
    expect(sessionCookie(response)).toBeUndefined();
    expect(events('review_denied')).toMatchObject([{ reason: 'no_login' }, { reason: 'no_login' }]);
    expect(called()).toEqual([]);
  });

  it('works once, and only in the ten minutes after it started', async () => {
    const owner = new Owner();
    const start = await owner.open(`${REVIEW}/login`);
    const callback = github.authorize(start.headers.get('location') ?? '', OWNER_ID);
    expect((await owner.open(callback)).status).toBe(200);
    expect((await owner.open(callback)).status).toBe(403);
    // Refused here already, before GitHub sees the used code.
    expect(events('review_denied')).toMatchObject([{ reason: 'no_login' }]);

    const late = new Owner();
    const again = await late.open(`${REVIEW}/login`);
    vi.setSystemTime(Date.now() + 11 * 60 * 1000);
    const response = await late.open(github.authorize(again.headers.get('location') ?? '', OWNER_ID));
    expect(response.status).toBe(403);
  });

  it.each([
    ['github_denied', (state: string) => `error=access_denied&state=${state}`],
    ['github_error', (state: string) => `code=made-up&state=${state}`],
  ])('says so when it ends in %s', async (reason, query) => {
    const owner = new Owner();
    const start = await owner.open(`${REVIEW}/login`);
    const state = new URL(start.headers.get('location') ?? '').searchParams.get('state') ?? '';
    const response = await owner.open(`${REVIEW}/callback?${query(state)}`);
    expect(response.status).toBe(403);
    expect(sessionCookie(response)).toBeUndefined();
    expect(events('review_denied')).toMatchObject([{ reason }]);
  });

  it('does not accept a cookie that it did not sign as a session', async () => {
    const good = pairOf(sessionCookie(await new Owner().signIn()));
    const open = (cookie: string, settings: Partial<ReviewEnv> = {}) =>
      callReview(`${REVIEW}/`, { headers: { cookie } }, settings).then(({ status }) => status);
    expect(await open(good)).toBe(200);

    const [content = '', signature = ''] = good.replace('__Host-session=', '').split('.');
    const longer = btoa(atob(content).replace(/"expires":\d+/, '"expires":99999999999999'));
    expect(longer).not.toBe(content);
    expect(await open(`__Host-session=${longer}.${signature}`)).toBe(401);
    expect(await open(`__Host-session=${content}.`)).toBe(401);
    expect(await open(`__Host-session=${content}`)).toBe(401);
    expect(await open('__Host-session=%.%')).toBe(401);
    expect(await open(good.replace('__Host-session', 'session'))).toBe(401);
    // A new GitHub secret ends every session.
    expect(await open(good, { GITHUB_CLIENT_SECRET: 'new' })).toBe(401);
  });

  it('does not accept a login cookie as a session', async () => {
    // Anyone can get a login cookie, and both are signed with the same key.
    const login = pairOf((await callReview(`${REVIEW}/login`)).headers.getSetCookie()[0]);
    const session = pairOf(sessionCookie(await new Owner().signIn()));
    const cookies = [
      login.replace('__Host-login', '__Host-session'),
      session.replace('__Host-session', '__Host-login'),
    ];
    expect((await callReview(`${REVIEW}/`, { headers: { cookie: cookies.join('; ') } })).status).toBe(401);
    const response = await callReview(`${REVIEW}/callback?code=x&state=undefined`, {
      headers: { cookie: cookies.join('; ') },
    });
    expect(events('review_denied').at(-1)).toMatchObject({ reason: 'no_login' });
    expect(response.status).toBe(403);
  });

  it('refuses plain HTTP outside this computer', async () => {
    expect((await callReview('http://brain-review.example.com/login')).status).toBe(400);
  });
});

/** The form that decides about this proposal. */
async function formOf(owner: Owner, id: string) {
  const form = (await owner.see(`/?p=${id}`)).forms.find(({ action }) => action === `/proposals/${id}`);
  if (!form) throw new Error('The proposal is not on the page');
  return form;
}

describe('requests from elsewhere', () => {
  it.each<[string, Record<string, string>]>([
    ['another site', { origin: 'https://evil.example' }],
    // Same site for the cookies: both Workers live under the same workers.dev name.
    ['the MCP server', { origin: ORIGIN }],
    ['a page that hides where it is', { origin: 'null' }],
    ['something that does not say', {}],
  ])('are refused when they come from %s, even with the right token', async (_, headers) => {
    const owner = await signedIn();
    const id = await propose({ key: 'canoagem' });
    const { action, fields } = await formOf(owner, id);
    const response = await owner.post(action, [...fields, ['action', 'approve']], headers);
    expect(response.status).toBe(403);
    expect(await stored(id)).toMatchObject({ status: 'proposed' });
    // The same form works from the page itself.
    expect((await owner.post(action, [...fields, ['action', 'approve']])).status).toBe(303);
    expect(events('review_denied')).toMatchObject([{ reason: 'origin' }]);
  });

  it.each([
    ['no token', undefined],
    ['the token of another session', 'other'],
  ])('are refused with %s, even from the right origin', async (_, token) => {
    const owner = await signedIn();
    const id = await propose({ key: 'canoagem' });
    const other = await (await signedIn()).see('/');
    const { fields } = await formOf(owner, id);
    const kept = fields.filter(([name]) => name !== 'token');
    const stolen = other.forms[0]?.fields.find(([name]) => name === 'token')?.[1] ?? '';
    expect(stolen).toMatch(/^[0-9a-f-]{36}$/);
    const sent: [string, string][] = token ? [...kept, ['token', stolen]] : kept;
    const response = await owner.post(`/proposals/${id}`, [...sent, ['action', 'approve']]);
    expect(response.status).toBe(403);
    expect(await stored(id)).toMatchObject({ status: 'proposed' });
  });

  it('cannot decide with a link: GET never changes anything', async () => {
    const owner = await signedIn();
    const id = await propose({ key: 'canoagem' });
    const query = new URLSearchParams([...(await formOf(owner, id)).fields, ['action', 'approve']]);
    for (const path of [`/proposals/${id}`, `/facts/${id}`, '/', '/reject', '/undo', '/embed', '/logout']) {
      const response = await owner.open(`${REVIEW}${path}?${query}`);
      expect(response.headers.getSetCookie()).toEqual([]);
    }
    expect(await stored(id)).toMatchObject({ status: 'proposed' });
    expect((await owner.see('/')).status).toBe(200);
  });

  it('do nothing with other methods', async () => {
    const owner = await signedIn();
    for (const method of ['PUT', 'DELETE', 'PATCH', 'HEAD']) {
      expect((await owner.open(`${REVIEW}/`, { method, headers: { origin: REVIEW } })).status).toBe(405);
    }
  });
});

describe('every response', () => {
  it('forbids scripts, frames, other sites and copies', async () => {
    const owner = await signedIn();
    const responses = [
      await callReview(`${REVIEW}/`),
      await callReview(`${REVIEW}/login`),
      await callReview(`${REVIEW}/callback`),
      await callReview(`${REVIEW}/`, {}, { REVIEW_DATABASE_URL: undefined }),
      await owner.signIn(),
      await owner.open(`${REVIEW}/`),
      await owner.open(`${REVIEW}/facts`),
      await owner.open(`${REVIEW}/anything`),
      await owner.post('/reject', []),
      await owner.open(`${REVIEW}/`, { method: 'PUT' }),
    ];
    for (const { status, headers } of responses) {
      expect(headers.get('content-security-policy'), String(status)).toBe(
        "default-src 'none'; style-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
      );
      expect(headers.get('cache-control')).toBe('no-store');
      expect(headers.get('x-frame-options')).toBe('DENY');
      expect(headers.get('x-content-type-options')).toBe('nosniff');
      expect(headers.get('referrer-policy')).toBe('same-origin');
      expect(headers.get('cross-origin-opener-policy')).toBe('same-origin');
    }
  });

  it('may keep only the style sheet, which has no data and gets another address when it changes', async () => {
    const response = await callReview(REVIEW + STYLE_ADDRESS);
    expect(response.headers.get('content-type')).toBe('text/css');
    expect(response.headers.get('cache-control')).toBe('max-age=31536000, immutable');
    expect(STYLE_ADDRESS).toMatch(/^\/style\.css\?v=\w+$/);
  });

  it('never redirects to an address that came in the request', async () => {
    const owner = await signedIn();
    for (const path of ['//evil.example', '/\\evil.example', '/?next=//evil.example', '/%2F/evil.example']) {
      const response = await owner.open(REVIEW + path);
      expect(response.headers.has('location')).toBe(false);
      expect(await response.text()).not.toContain('evil');
    }
    // Nor in a form.
    const id = await propose({ key: 'canoagem' });
    const { action, fields } = await formOf(owner, id);
    const evil: [string, string][] = ['next', 'later', 'from'].map((name) => [name, '//evil.example/?x=y&z']);
    const response = await owner.post(action, [...evil, ...fields, ['action', 'reject']]);
    expect(response.headers.get('location')).toBe(`/?done=${id}`);
  });

  it('logs no token, code or address', async () => {
    const owner = await signedIn();
    const page = await owner.see('/');
    expect(logs.join()).not.toContain(page.forms[0]?.fields[0]?.[1]);
    expect(logs.join()).not.toMatch(/gho_|__Host|postgres|private@/);
  });
});
