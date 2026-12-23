import type { Client } from '@modelcontextprotocol/client';
import { describe, expect, it } from 'vitest';
import { warmUpMcp } from '../src/mcp';
import {
  call,
  connect,
  type Era,
  env,
  events,
  getTokens,
  logs,
  MCP_URL,
  ORIGIN,
  requestToken,
} from './support/harness';

const text = (result: Awaited<ReturnType<Client['callTool']>>) => JSON.stringify(result.content);
const propose = (title: string, body: string) => ({
  name: 'propose_memory',
  arguments: { title, text: body },
});

describe.each<Era>(['modern', 'legacy'])('MCP tools, %s protocol', (era) => {
  it('lists two tools with titles and annotations', async () => {
    const client = await connect((await getTokens()).access_token, era);
    const { tools } = await client.listTools();
    expect(tools.map(({ name, title, annotations }) => ({ name, title, ...annotations }))).toEqual([
      expect.objectContaining({ name: 'search_memory', title: 'Search memory', readOnlyHint: true }),
      expect.objectContaining({ name: 'propose_memory', readOnlyHint: false, destructiveHint: false }),
    ]);
  });

  it('searches without caring about accents', async () => {
    const client = await connect((await getTokens()).access_token, era);
    const result = await client.callTool({
      name: 'search_memory',
      arguments: { queries: ['decisao forno eletrico', 'EXPOSIÇÃO'], limit: 2 },
    });
    expect(result.structuredContent).toMatchObject({
      results: [
        { id: 'mem-001', date: '2026-11-18', source: 'reunião com a curadoria' },
        { id: 'mem-002', title: 'Decisão: trocar o forno a gás por um elétrico' },
      ],
    });
  });

  it.each([
    ['no queries', []],
    ['too many queries', ['aa', 'bb', 'cc', 'dd', 'ee']],
    ['a query that is too long', ['x'.repeat(201)]],
  ])('rejects %s', async (_, queries) => {
    const client = await connect((await getTokens()).access_token, era);
    const result = await client.callTool({ name: 'search_memory', arguments: { queries } });
    expect(result.isError).toBe(true);
    expect(events('mcp_request').at(-1)).toMatchObject({ tool: 'search_memory', result: 'tool_error' });
  });

  it('stores a proposal as pending and never returns it in a search', async () => {
    const client = await connect((await getTokens({ propose: true })).access_token, era);
    const result = await client.callTool(propose('Cor favorita', 'Helena gosta de verde-jabuticaba.'));
    const { id, status } = result.structuredContent as { id: string; status: string };
    expect(status).toBe('pending');
    expect(text(result)).toContain('Nothing was approved');

    const { keys } = await env.PROPOSALS.list();
    const saved = keys.find(({ name }) => name === `proposal:${id}`);
    const days = ((saved?.expiration ?? 0) - Date.now() / 1000) / 86_400;
    expect(Math.round(days)).toBe(30);

    const search = await client.callTool({
      name: 'search_memory',
      arguments: { queries: ['verde-jabuticaba', 'cor favorita'] },
    });
    expect(text(search)).not.toContain('jabuticaba');
  });

  it('rejects a proposal over the limit and stores nothing', async () => {
    const before = (await env.PROPOSALS.list()).keys.length;
    const client = await connect((await getTokens({ propose: true })).access_token, era);
    expect((await client.callTool(propose('Longa', 'x'.repeat(2001)))).isError).toBe(true);
    expect((await env.PROPOSALS.list()).keys).toHaveLength(before);
  });
});

// Startup hides the result of these calls, so a mistake would only show up as slower requests.
it('warms up with calls that the server accepts, without logging them', async () => {
  const responses = await warmUpMcp();
  expect(responses.map(({ status }) => status)).toEqual([200, 200, 200, 200]);
  for (const response of responses) expect(await response.text()).not.toMatch(/"error"|"isError":true/);
  expect(logs).toEqual([]);
});

describe('MCP endpoint', () => {
  const rpc = (token: string, body: unknown, headers: Record<string, string> = {}) =>
    call(MCP_URL, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        ...headers,
      },
      body: JSON.stringify(body),
    });
  const legacyCall = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: propose('Título', 'Um texto.') };

  it('asks for the missing scope when a read-only token proposes', async () => {
    const { access_token } = await getTokens();
    const response = await rpc(access_token, legacyCall);
    expect(response.status).toBe(403);
    const challenge = response.headers.get('www-authenticate');
    expect(challenge).toContain('error="insufficient_scope"');
    expect(challenge).toContain('scope="memory:read memory:propose"');
    expect(challenge).toContain(`${ORIGIN}/.well-known/oauth-protected-resource/mcp`);
  });

  it('refuses a token narrowed to no memory scope', async () => {
    const { refresh_token, clientId } = await getTokens();
    const narrowed = await requestToken({
      grant_type: 'refresh_token',
      refresh_token,
      client_id: clientId,
      scope: 'offline_access',
    });
    const { access_token } = await narrowed.json<{ access_token: string }>();
    expect((await rpc(access_token, legacyCall)).status).toBe(403);
  });

  it('rejects an invalid token and says why in the log', async () => {
    expect((await rpc('not-a-token', legacyCall)).status).toBe(401);
    expect(events('unauthorized')).toMatchObject([{ reason: 'token_rejected' }]);
  });

  it('refuses oversized bodies and foreign browser origins', async () => {
    const { access_token } = await getTokens({ propose: true });
    const huge = { ...legacyCall, params: propose('Título', 'x'.repeat(70_000)) };
    expect((await rpc(access_token, huge)).status).toBe(413);
    expect((await rpc(access_token, legacyCall, { origin: 'https://evil.example' })).status).toBe(403);
  });

  it('logs names and versions, never content', async () => {
    const { access_token, refresh_token } = await getTokens({ propose: true });
    const client = await connect(access_token);
    await client.callTool({ name: 'search_memory', arguments: { queries: ['argila branca'] } });
    await client.callTool(propose('Título secreto', 'Conteúdo secreto.'));
    expect(events('mcp_request').at(-1)).toMatchObject({
      method: 'tools/call',
      tool: 'propose_memory',
      protocol: '2026-07-28',
      client_name: 'vitest',
      client_version: '1.2.3',
      status: 200,
      result: 'ok',
      duration_ms: expect.any(Number),
    });
    for (const secret of ['argila', 'secreto', access_token, refresh_token]) {
      expect(logs.join('\n')).not.toContain(secret);
    }
  });

  it('exposes a health check without data, and refuses plain HTTP', async () => {
    expect(await (await call(`${ORIGIN}/health`)).json()).toEqual({ status: 'ok' });
    expect((await call('http://brain.example.com/mcp')).status).toBe(400);
  });
});
