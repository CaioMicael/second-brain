import { describe, expect, it, vi } from 'vitest';
import {
  authorizeUrl,
  Browser,
  CLAUDE,
  CLAUDE_CODE,
  CLIENT_REDIRECT,
  call,
  codeFields,
  connect,
  env,
  events,
  getTokens,
  github,
  handleIn,
  logs,
  MCP_URL,
  ORIGIN,
  publishClient,
  requestToken,
  signIn,
} from './support/harness';
import { OWNER_ID } from './support/secrets';

describe('discovery', () => {
  it('answers 401 with a challenge that points at the resource metadata', async () => {
    const response = await call(MCP_URL, { method: 'POST', body: '{}' });
    expect(response.status).toBe(401);
    const challenge = response.headers.get('www-authenticate');
    expect(challenge).toMatch(/^Bearer /);
    expect(challenge).toContain(`resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource/mcp"`);
    expect(challenge).toContain('scope="memory:read"');
    expect(events('unauthorized')).toMatchObject([{ reason: 'no_token' }]);
  });

  it('serves the same resource metadata at the root and under /mcp, for GET and HEAD', async () => {
    for (const path of ['', '/mcp']) {
      const url = `${ORIGIN}/.well-known/oauth-protected-resource${path}`;
      const response = await call(url);
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        resource: MCP_URL,
        authorization_servers: [ORIGIN],
        scopes_supported: ['memory:read'],
      });
      expect((await call(url, { method: 'HEAD' })).status).toBe(200);
    }
  });

  it('advertises CIMD and S256', async () => {
    const response = await call(`${ORIGIN}/.well-known/oauth-authorization-server`);
    const metadata = await response.json<Record<string, unknown>>();
    expect(metadata).toMatchObject({
      issuer: ORIGIN,
      client_id_metadata_document_supported: true,
      code_challenge_methods_supported: ['S256'],
    });
    // Claude only picks CIMD when "none" is listed too.
    expect(metadata.token_endpoint_auth_methods_supported).toContain('none');
  });

  it('has no dynamic registration, which would let anyone write to storage', async () => {
    const response = await call(`${ORIGIN}/.well-known/oauth-authorization-server`);
    expect(await response.json()).not.toHaveProperty('registration_endpoint');
    const register = { method: 'POST', body: JSON.stringify({ redirect_uris: [CLIENT_REDIRECT] }) };
    expect((await call(`${ORIGIN}/oauth/register`, register)).status).toBe(404);
    expect((await env.OAUTH_KV.list({ prefix: 'client:' })).keys).toEqual([]);
  });
});

describe('sign-in', () => {
  it('issues a short-lived token to the allowed account', async () => {
    const tokens = await getTokens();
    expect(tokens.expires_in).toBe(3600);
    expect(tokens.scope.split(' ').sort()).toEqual(['memory:read', 'offline_access']);
    expect((await (await connect(tokens.access_token)).listTools()).tools).toHaveLength(2);
    expect(events('authorize_started')).toHaveLength(1);
    expect(events('authorize_completed')).toHaveLength(1);
    expect(events('token_issued')).toHaveLength(1);
  });

  it.each([
    ['Claude', CLAUDE, CLIENT_REDIRECT],
    ['Claude Code', CLAUDE_CODE, 'http://localhost:51234/callback'],
  ])('works for %s', async (_, clientId, redirectUri) => {
    const { access_token } = await getTokens({ clientId, redirectUri });
    expect((await (await connect(access_token)).listTools()).tools).toHaveLength(2);
  });

  it('refuses any other GitHub account', async () => {
    const redirect = await signIn(publishClient(), { githubId: OWNER_ID + 1 });
    expect(redirect.origin + redirect.pathname).toBe(CLIENT_REDIRECT);
    expect(redirect.searchParams.get('error')).toBe('access_denied');
    expect(redirect.searchParams.has('code')).toBe(false);
    expect(events('authorize_failed')).toMatchObject([{ reason: 'account_not_allowed' }]);
  });

  it.each([undefined, '', 'some-login', '0'])('fails closed when the allowed ID is %j', async (value) => {
    const { access_token } = await getTokens();
    const overrides = { ALLOWED_GITHUB_USER_ID: value };

    const page = await new Browser(overrides).open(await authorizeUrl(publishClient()));
    expect(page.status).toBe(503);
    expect(page.headers.has('set-cookie')).toBe(false);

    // A token issued earlier stops working too.
    const init = { method: 'POST', body: '{}', headers: { authorization: `Bearer ${access_token}` } };
    expect((await call(MCP_URL, init, overrides)).status).toBe(403);
  });

  it('cuts off existing tokens when the allowed ID changes', async () => {
    const { access_token } = await getTokens();
    const init = { method: 'POST', body: '{}', headers: { authorization: `Bearer ${access_token}` } };
    expect((await call(MCP_URL, init, { ALLOWED_GITHUB_USER_ID: '2002' })).status).toBe(403);
  });

  it.each([undefined, '2002'])('revokes the login on renewal when the allowed ID is %j', async (value) => {
    const { access_token, refresh_token, clientId } = await getTokens();
    const fields = { grant_type: 'refresh_token', refresh_token, client_id: clientId };
    const cut = await requestToken(fields, { ALLOWED_GITHUB_USER_ID: value });
    expect(cut.status).toBe(400);
    expect(await cut.json()).toMatchObject({ error: 'invalid_grant' });
    expect(events('token_refreshed')).toHaveLength(0);
    expect(events('oauth_error').at(-1)?.reason).toContain('account_not_allowed');

    // Restoring the ID does not bring the old login back.
    expect((await requestToken(fields)).status).toBe(400);
    const init = { method: 'POST', body: '{}', headers: { authorization: `Bearer ${access_token}` } };
    expect((await call(MCP_URL, init)).status).toBe(401);
  });

  it('does not turn a code into a token once access is cut', async () => {
    const clientId = publishClient();
    const fields = codeFields(await signIn(clientId), clientId);
    expect((await requestToken(fields, { ALLOWED_GITHUB_USER_ID: undefined })).status).toBe(400);
    expect((await requestToken(fields)).status).toBe(400);
  });

  it('does not keep the GitHub token or e-mail anywhere', async () => {
    await getTokens();
    const { keys } = await env.OAUTH_KV.list();
    const values = await Promise.all(keys.map(({ name }) => env.OAUTH_KV.get(name)));
    expect(keys.length).toBeGreaterThan(0);
    for (const secret of ['gho_fake', 'private@example.com']) {
      expect(JSON.stringify([keys, values, logs])).not.toContain(secret);
    }
  });

  it('refreshes, and names the reason when a refresh fails', async () => {
    const { refresh_token, clientId } = await getTokens();
    const fields = { grant_type: 'refresh_token', client_id: clientId };
    const refreshed = await requestToken({ ...fields, refresh_token });
    expect(refreshed.status).toBe(200);
    expect(await refreshed.json()).toMatchObject({ expires_in: 3600, refresh_token: expect.any(String) });
    expect(events('token_refreshed')).toHaveLength(1);

    const failed = await requestToken({ ...fields, refresh_token: `${refresh_token}x` });
    expect(await failed.json()).toMatchObject({ error: 'invalid_grant' });
    expect(events('oauth_error')).toMatchObject([{ code: 'invalid_grant' }]);
  });
});

describe('when KV fails', () => {
  const quota = new Error('KV put() limit exceeded for the day.');

  it('answers a renewal with 503 and lets the client retry later', async () => {
    const { refresh_token, clientId } = await getTokens();
    const fields = { grant_type: 'refresh_token', refresh_token, client_id: clientId };
    const put = vi.spyOn(env.OAUTH_KV, 'put').mockRejectedValue(quota);
    const failed = await requestToken(fields);
    expect(failed.status).toBe(503);
    expect(await failed.json()).toMatchObject({ error: 'temporarily_unavailable' });
    expect(events('storage_error')).toEqual([
      { event: 'storage_error', operation: 'put', path: '/oauth/token' },
    ]);
    put.mockRestore();
    expect((await requestToken(fields)).status).toBe(200);
  });

  it('answers sign-in with a 503 page', async () => {
    vi.spyOn(env.OAUTH_KV, 'put').mockRejectedValue(quota);
    const response = await new Browser().open(await authorizeUrl(publishClient()));
    expect(response.status).toBe(503);
    expect(await response.text()).toContain('try again later');
    expect(events('storage_error')).toMatchObject([{ operation: 'put', path: '/authorize' }]);
  });

  it('answers MCP calls with 503', async () => {
    const { access_token } = await getTokens();
    vi.spyOn(env.OAUTH_KV, 'get').mockRejectedValue(quota);
    const init = { method: 'POST', body: '{}', headers: { authorization: `Bearer ${access_token}` } };
    expect((await call(MCP_URL, init)).status).toBe(503);
    expect(events('storage_error')).toMatchObject([{ operation: 'get', path: '/mcp' }]);
  });
});

describe('consent page', () => {
  it('cannot be framed or run scripts', async () => {
    const page = await new Browser().open(await authorizeUrl(publishClient()));
    expect(page.headers.get('x-frame-options')).toBe('DENY');
    expect(page.headers.get('content-security-policy')).toContain("default-src 'none'");
    expect(page.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
  });

  it('escapes the client name', async () => {
    const clientId = publishClient({ client_name: '<img src=x onerror=alert(1)>"\'&' });
    const page = await (await new Browser().open(await authorizeUrl(clientId))).text();
    expect(page).not.toContain('<img');
    expect(page).toContain('&#60;img src=x onerror=alert(1)&#62;&#34;&#39;&#38;');
  });

  it('shows where access goes and warns about local apps', async () => {
    const local = 'http://localhost:3118/callback';
    const clientId = publishClient({ redirect_uris: [CLIENT_REDIRECT, local] });
    const remotePage = await (await new Browser().open(await authorizeUrl(clientId))).text();
    expect(remotePage).toContain('Access goes to <strong>claude.ai</strong>');
    expect(remotePage).toContain('Continue only if you started this connection');
    expect(remotePage).not.toContain('your own computer');
    const localUrl = await authorizeUrl(clientId, { redirect_uri: local });
    expect(await (await new Browser().open(localUrl)).text()).toContain('your own computer');
  });

  it('puts the verified domain first and tames a misleading name', async () => {
    const clientId = publishClient({
      client_name: `\u202eClaude\u200b\u3164\u0007 (published by claude.ai)${'\u00a0'.repeat(40)}${'x'.repeat(500)}`,
    });
    const page = await (await new Browser().open(await authorizeUrl(clientId))).text();
    expect(page).toContain('<h1>Allow an app from <strong>client.example</strong>');
    const name = /calls itself “([^”]*)”/.exec(page)?.[1] ?? '';
    expect(name).toMatch(/^Claude \(published by claude\.ai\) x+…$/);
    expect(name).toHaveLength(61);
    expect(page).toContain('Continue only if you started this connection');
  });

  it('has a fallback for a name made only of invisible characters', async () => {
    const clientId = publishClient({ client_name: '\u200b\u202e\u3164' });
    const page = await (await new Browser().open(await authorizeUrl(clientId))).text();
    expect(page).toContain('did not give a name');
  });

  it.each([
    ['application/json', '{}'],
    ['multipart/form-data', 'no boundary'],
    [undefined, undefined],
  ])('answers 400 to a post with content type %s', async (type, body) => {
    const headers = type ? { 'content-type': type } : undefined;
    const response = await call(`${ORIGIN}/authorize`, { method: 'POST', body, headers });
    expect(response.status).toBe(400);
    expect(events('authorize_failed')).toMatchObject([{ reason: 'invalid_form' }]);
  });

  it('refuses a handle that was already used', async () => {
    const browser = new Browser();
    const page = await (await browser.open(await authorizeUrl(publishClient()))).text();
    const form = { handle: handleIn(page), decision: 'approve' };
    expect((await browser.submit(form)).status).toBe(302);
    expect((await browser.submit(form)).status).toBe(400);
  });

  it('refuses a handle opened in another browser', async () => {
    const page = await (await new Browser().open(await authorizeUrl(publishClient()))).text();
    const response = await new Browser().submit({ handle: handleIn(page), decision: 'approve' });
    expect(response.status).toBe(400);
    expect(response.headers.has('location')).toBe(false);
  });

  it('refuses a GitHub callback in another browser, or a second time', async () => {
    const browser = new Browser();
    const page = await (await browser.open(await authorizeUrl(publishClient()))).text();
    const approved = await browser.submit({ handle: handleIn(page), decision: 'approve' });
    const callback = github.authorize(approved.headers.get('location') ?? '', OWNER_ID);
    expect((await new Browser().open(callback)).status).toBe(400);
    expect((await browser.open(callback)).status).toBe(302);
    expect((await browser.open(callback)).status).toBe(400);
  });

  it('never redirects to an unregistered redirect_uri', async () => {
    const url = await authorizeUrl(publishClient(), { redirect_uri: 'https://evil.example/cb' });
    const response = await new Browser().open(url);
    expect(response.status).toBe(400);
    expect(response.headers.has('location')).toBe(false);
  });

  it('returns access_denied when the user says no', async () => {
    const browser = new Browser();
    const page = await (await browser.open(await authorizeUrl(publishClient()))).text();
    const response = await browser.submit({ handle: handleIn(page), decision: 'deny' });
    const location = new URL(response.headers.get('location') ?? '');
    expect(location.searchParams.get('error')).toBe('access_denied');
    expect(location.searchParams.get('state')).toBe('client-state');
  });
});
