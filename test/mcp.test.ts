// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import * as z from 'zod/mini';
import {
  API_ERROR,
  DEFAULT_ORGANIZATION_ID,
  HTTP_STATUS,
  JSON_BODY_MAX_BYTES,
  MCP_RESULT_MAX_BYTES,
  MCP_TOOL_CALLS_PER_HOUR,
} from '../shared/constants.ts';
import { TOOLS } from '../worker/mcp/tools.ts';
import { addAccount, apiClient, call, login, signInAs, type ApiClient } from './helpers.ts';
import {
  ACCEPT,
  buildEstate,
  callTool,
  LEGACY,
  legacyRequest,
  type McpEstate,
  mintToken,
  MODERN,
  modernRequest,
  postMcp,
  SECRETS,
} from './mcp-fixtures.ts';
import type { AuditEvent } from '../shared/schemas/audit.ts';
import type { Client } from '../shared/schemas/client.ts';

// The MCP server through the real Worker: the transport's refusals, both
// protocol eras message by message, every tool against a real estate, a
// client-scoped token kept to its client, every call audited and counted, and —
// across every tool and every id the estate has — no secret value ever in a
// reply.

// Made-up passphrases for the throwaway accounts below; none is a credential anywhere.
const SCOPED_PHRASE = 'harbour-lantern-phrase-4';
const QUOTA_PHRASE = 'meadow-kettle-phrase-5';
const PORTAL_PHRASE = 'cobalt-garden-phrase-6';
const SWEEPER_PHRASE = 'quarry-violet-phrase-7';

let owner: ApiClient;
let ownerCookie: string;
let estate: McpEstate;
let other: McpEstate;
let readToken: string;
let writeToken: string;
let scopedToken: string;

const errorSchema = z.object({
  jsonrpc: z.literal('2.0'),
  id: z.nullable(z.union([z.string(), z.number()])),
  error: z.object({ code: z.number(), message: z.string(), data: z.optional(z.unknown()) }),
});
const resultSchema = z.object({
  jsonrpc: z.literal('2.0'),
  id: z.union([z.string(), z.number()]),
  result: z.record(z.string(), z.unknown()),
});

function rpcError(body: unknown) {
  return z.parse(errorSchema, body).error;
}

function rpcResult(body: unknown): Record<string, unknown> {
  return z.parse(resultSchema, body).result;
}

/** The result of a handshake-era request. */
async function legacyResult(...args: Parameters<typeof legacyRequest>) {
  const exchange = await legacyRequest(...args);
  return rpcResult(exchange.body);
}

/** The result of a stateless-revision request. */
async function modernResult(...args: Parameters<typeof modernRequest>) {
  const exchange = await modernRequest(...args);
  return rpcResult(exchange.body);
}

/** The HTTP status an exchange answered. */
async function statusOf(pending: Promise<{ readonly status: number }>): Promise<number> {
  const exchange = await pending;
  return exchange.status;
}

const toolListSchema = z.object({
  tools: z.array(
    z.object({
      name: z.string(),
      title: z.optional(z.string()),
      description: z.string(),
      inputSchema: z.record(z.string(), z.unknown()),
      outputSchema: z.optional(z.record(z.string(), z.unknown())),
      annotations: z.object({ readOnlyHint: z.literal(true) }),
    }),
  ),
});

beforeAll(async () => {
  ownerCookie = await login();
  owner = apiClient(ownerCookie);
  estate = await buildEstate(owner, 'Harbor Co');
  other = await buildEstate(owner, 'Inland Co');
  readToken = await mintToken(owner, 'mcp reader', 'read');
  writeToken = await mintToken(owner, 'mcp writer', 'write');
  await owner(
    '/api/users',
    {
      method: 'POST',
      json: {
        username: 'mcp-scoped',
        email: '',
        role: 'user',
        password: SCOPED_PHRASE,
        mustChangePassword: false,
        clientScope: estate.site.client,
      },
    },
    HTTP_STATUS.CREATED,
  );
  scopedToken = await mintToken(
    apiClient(await signInAs('mcp-scoped', SCOPED_PHRASE)),
    'scoped reader',
    'read',
  );
});

describe('the transport', () => {
  it('answers GET and DELETE with 405 and Allow: POST, keeping no session and no stream', async () => {
    for (const method of ['GET', 'DELETE']) {
      const response = await call('/api/mcp', {
        method,
        bearer: readToken,
        headers: { Accept: 'text/event-stream' },
      });
      expect({ method, status: response.status }).toEqual({
        method,
        status: HTTP_STATUS.METHOD_NOT_ALLOWED,
      });
      expect(response.headers.get('Allow')).toBe('POST');
      expect(rpcError(await response.json()).code).toBe(-32_600);
    }
  });

  it('asks for a token with a Bearer challenge, and the session cookie does not open it', async () => {
    const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' });
    const bare = await postMcp(null, body);
    expect(bare.status).toBe(HTTP_STATUS.UNAUTHORIZED);
    expect(bare.headers.get('WWW-Authenticate')).toMatch(/^Bearer /u);
    expect(rpcError(bare.body).message).toContain('API token');
    const cookieOnly = await postMcp(null, body, {}, ownerCookie);
    expect(cookieOnly.status).toBe(HTTP_STATUS.UNAUTHORIZED);
    const ok = await postMcp(readToken, body);
    expect(ok.status).toBe(HTTP_STATUS.OK);
    // As an AI client sends it, with no Origin and no Fetch Metadata: still
    // the challenge, not the cross-site refusal a browser form would get.
    const asClient = { 'Content-Type': 'application/json', Accept: ACCEPT };
    const fromClient = await call('/api/mcp', {
      method: 'POST',
      origin: false,
      headers: asClient,
      body,
    });
    expect(fromClient.status).toBe(HTTP_STATUS.UNAUTHORIZED);
    expect(fromClient.headers.get('WWW-Authenticate')).toMatch(/^Bearer /u);
    // With the cookie and no Origin, the cross-site check still applies.
    const cookieNoOrigin = await call('/api/mcp', {
      method: 'POST',
      origin: false,
      cookie: ownerCookie,
      headers: asClient,
      body,
    });
    expect(cookieNoOrigin.status).toBe(HTTP_STATUS.FORBIDDEN);
  });

  it('refuses an unknown or revoked token as the REST API does, challenged and audited', async () => {
    const refused = await postMcp(
      'pm_not-a-real-token',
      JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
    );
    expect(refused.status).toBe(HTTP_STATUS.UNAUTHORIZED);
    expect(refused.headers.get('WWW-Authenticate')).toBe('Bearer error="invalid_token"');
    expect(z.parse(z.object({ error: z.string() }), refused.body).error).toBe(
      API_ERROR.TOKEN_INVALID,
    );
    const { events } = await owner<{ events: AuditEvent[] }>('/api/audit?action=token_rejected');
    expect(events[0]?.detail).toContain('not recognized: pm_not-a');
  });

  it('refuses a request from another site’s Origin with 403, and takes its own', async () => {
    const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' });
    const foreign = await postMcp(readToken, body, { Origin: 'https://evil.example' });
    expect(foreign.status).toBe(HTTP_STATUS.FORBIDDEN);
    const own = await postMcp(readToken, body, { Origin: 'http://localhost' });
    expect(own.status).toBe(HTTP_STATUS.OK);
  });

  it('refuses a body that is not JSON, and a client that will not take JSON', async () => {
    const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' });
    const form = await postMcp(readToken, body, { 'Content-Type': 'text/plain' });
    expect(form.status).toBe(HTTP_STATUS.UNSUPPORTED_MEDIA_TYPE);
    const streamOnly = await postMcp(readToken, body, { Accept: 'text/event-stream' });
    expect(streamOnly.status).toBe(HTTP_STATUS.NOT_ACCEPTABLE);
    const anything = await postMcp(readToken, body, { Accept: '*/*' });
    expect(anything.status).toBe(HTTP_STATUS.OK);
  });

  it('refuses an oversize request with 413 before parsing it', async () => {
    const padding = 'x'.repeat(JSON_BODY_MAX_BYTES);
    const big = await postMcp(
      readToken,
      JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping', params: { padding } }),
    );
    expect(big.status).toBe(HTTP_STATUS.PAYLOAD_TOO_LARGE);
    expect(rpcError(big.body).code).toBe(-32_600);
  });

  it('answers malformed JSON-RPC with the error the specification names', async () => {
    const parse = await postMcp(readToken, '{"jsonrpc": "2.0", "id": 1,');
    expect([parse.status, rpcError(parse.body).code]).toEqual([HTTP_STATUS.BAD_REQUEST, -32_700]);
    const cases: readonly [string, number, string | number | null][] = [
      ['[{"jsonrpc":"2.0","id":1,"method":"ping"}]', -32_600, null],
      ['{"jsonrpc":"1.0","id":7,"method":"ping"}', -32_600, 7],
      ['{"jsonrpc":"2.0","id":8,"result":{}}', -32_600, 8],
      ['{"jsonrpc":"2.0","id":null,"method":"ping"}', -32_600, null],
      ['{"jsonrpc":"2.0","id":1.5,"method":"ping"}', -32_600, null],
      ['{"jsonrpc":"2.0","id":9,"method":"ping","params":[1]}', -32_602, 9],
      ['"ping"', -32_600, null],
    ];
    for (const [body, code, id] of cases) {
      const exchange = await postMcp(readToken, body);
      const parsed = z.parse(errorSchema, exchange.body);
      expect([body, exchange.status, parsed.error.code, parsed.id]).toEqual([
        body,
        HTTP_STATUS.BAD_REQUEST,
        code,
        id,
      ]);
    }
  });

  it('accepts a notification with 202 and no body', async () => {
    const exchange = await postMcp(
      readToken,
      JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
      { 'MCP-Protocol-Version': LEGACY },
    );
    expect([exchange.status, exchange.text]).toEqual([HTTP_STATUS.ACCEPTED, '']);
  });

  it('refuses a request carrying both the cookie and a token', async () => {
    const exchange = await postMcp(
      readToken,
      JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
      {},
      ownerCookie,
    );
    expect(exchange.status).toBe(HTTP_STATUS.BAD_REQUEST);
  });

  it('opens to a read token, which still may not write anywhere else', async () => {
    expect(await statusOf(legacyRequest(readToken, 'ping'))).toBe(HTTP_STATUS.OK);
    expect(await statusOf(legacyRequest(writeToken, 'ping'))).toBe(HTTP_STATUS.OK);
    const write = await call('/api/clients', {
      method: 'POST',
      bearer: readToken,
      json: { name: 'Not allowed' },
    });
    expect(write.status).toBe(HTTP_STATUS.FORBIDDEN);
  });

  it('refuses a client (portal) account’s token, as every other route but its own client', async () => {
    await owner(
      '/api/users',
      {
        method: 'POST',
        json: {
          username: 'mcp-portal',
          email: '',
          role: 'client',
          password: PORTAL_PHRASE,
          mustChangePassword: false,
          clientScope: estate.site.client,
        },
      },
      HTTP_STATUS.CREATED,
    );
    const portal = apiClient(await signInAs('mcp-portal', PORTAL_PHRASE));
    const token = await mintToken(portal, 'portal reader', 'read');
    expect(await statusOf(legacyRequest(token, 'ping'))).toBe(HTTP_STATUS.FORBIDDEN);
  });
});

describe('the handshake era (2025-11-25 and earlier)', () => {
  it('answers initialize with the revision, its tools capability, and no session id', async () => {
    const exchange = await legacyRequest(
      readToken,
      'initialize',
      { protocolVersion: LEGACY, capabilities: {}, clientInfo: { name: 't', version: '1' } },
      null,
    );
    expect(exchange.status).toBe(HTTP_STATUS.OK);
    expect(exchange.headers.get('Mcp-Session-Id')).toBeNull();
    const result = rpcResult(exchange.body);
    expect(result).toMatchObject({
      protocolVersion: LEGACY,
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: env.APP_NAME },
    });
    expect(String(result['instructions'])).toContain(`Read-only access to ${env.APP_NAME}`);
  });

  it('answers an initialize for a revision it does not speak with its newest of the era', async () => {
    for (const asked of ['2024-11-05', MODERN]) {
      const result = await legacyResult(
        readToken,
        'initialize',
        { protocolVersion: asked, capabilities: {} },
        null,
      );
      expect({ asked, answered: result['protocolVersion'] }).toEqual({ asked, answered: LEGACY });
    }
    const older = await legacyResult(
      readToken,
      'initialize',
      { protocolVersion: '2025-06-18', capabilities: {} },
      null,
    );
    expect(older['protocolVersion']).toBe('2025-06-18');
    const missing = await legacyRequest(readToken, 'initialize', { capabilities: {} }, null);
    expect(rpcError(missing.body).code).toBe(-32_602);
  });

  it('answers ping, and refuses an unknown method and an unsupported revision header', async () => {
    expect(await legacyResult(readToken, 'ping')).toEqual({});
    const unknown = await legacyRequest(readToken, 'resources/list');
    expect(rpcError(unknown.body).code).toBe(-32_601);
    const future = await legacyRequest(readToken, 'ping', {}, '1999-01-01');
    expect(future.status).toBe(HTTP_STATUS.BAD_REQUEST);
    const error = rpcError(future.body);
    expect(error.code).toBe(-32_022);
    expect(error.data).toEqual({
      supported: [MODERN, LEGACY, '2025-06-18', '2025-03-26'],
      requested: '1999-01-01',
    });
  });

  it('lists titles and output schemas from 2025-06-18 on, and neither to a 2025-03-26 client', async () => {
    const current = z.parse(toolListSchema, await legacyResult(readToken, 'tools/list'));
    expect(current.tools.map((tool) => tool.name)).toEqual(TOOLS.map((tool) => tool.name));
    expect(
      current.tools.every((tool) => tool.title !== undefined && tool.outputSchema !== undefined),
    ).toBe(true);
    const headerless = z.parse(
      toolListSchema,
      await legacyResult(readToken, 'tools/list', {}, null),
    );
    expect(
      headerless.tools.some((tool) => tool.title !== undefined || tool.outputSchema !== undefined),
    ).toBe(false);
    const paged = await legacyRequest(readToken, 'tools/list', { cursor: 'abc' });
    expect(rpcError(paged.body).code).toBe(-32_602);
  });

  it('answers a tool call with structured content, and only text to a 2025-03-26 client', async () => {
    const call2025 = await legacyResult(readToken, 'tools/call', {
      name: 'get_client',
      arguments: { client_id: estate.site.client },
    });
    expect(call2025).toMatchObject({
      isError: false,
      structuredContent: { client: { name: 'Harbor Co' } },
    });
    expect(call2025['resultType']).toBeUndefined();
    const old = await legacyResult(
      readToken,
      'tools/call',
      { name: 'get_client', arguments: { client_id: estate.site.client } },
      null,
    );
    expect(old['structuredContent']).toBeUndefined();
    expect(JSON.stringify(old['content'])).toContain('Harbor Co');
  });
});

describe('the stateless revision (2026-07-28)', () => {
  it('answers server/discover with every revision, its capabilities, and who it is', async () => {
    const result = await modernResult(readToken, 'server/discover');
    expect(result).toMatchObject({
      resultType: 'complete',
      supportedVersions: [MODERN, LEGACY, '2025-06-18', '2025-03-26'],
      capabilities: { tools: { listChanged: false } },
      cacheScope: 'private',
      _meta: { 'io.modelcontextprotocol/serverInfo': { name: env.APP_NAME } },
    });
    expect(result['ttlMs']).toBeGreaterThan(0);
  });

  it('lists every tool in a fixed order, cacheable, each read-only with both schemas', async () => {
    const result = await modernResult(readToken, 'tools/list');
    expect(result['resultType']).toBe('complete');
    expect(result['ttlMs']).toBeGreaterThan(0);
    const { tools } = z.parse(toolListSchema, result);
    expect(tools.map((tool) => tool.name)).toEqual(TOOLS.map((tool) => tool.name));
    for (const tool of tools) {
      expect({
        name: tool.name,
        type: tool.inputSchema['type'],
        closed: tool.inputSchema['additionalProperties'],
        described: tool.description.length > 80,
      }).toEqual({ name: tool.name, type: 'object', closed: false, described: true });
    }
  });

  it('holds the mirrored headers to the body', async () => {
    const message = (method: string, params: Record<string, unknown> = {}) =>
      JSON.stringify({
        jsonrpc: '2.0',
        id: 5,
        method,
        params: {
          ...params,
          _meta: {
            'io.modelcontextprotocol/protocolVersion': MODERN,
            'io.modelcontextprotocol/clientCapabilities': {},
          },
        },
      });
    const noVersion = await postMcp(readToken, message('tools/list'), {
      'Mcp-Method': 'tools/list',
    });
    expect([noVersion.status, rpcError(noVersion.body).code]).toEqual([
      HTTP_STATUS.BAD_REQUEST,
      -32_020,
    ]);
    const wrongMethod = await postMcp(readToken, message('tools/list'), {
      'MCP-Protocol-Version': MODERN,
      'Mcp-Method': 'server/discover',
    });
    expect(rpcError(wrongMethod.body).message).toContain(
      "Mcp-Method header value 'server/discover'",
    );
    const call = message('tools/call', { name: 'search', arguments: { query: 'core' } });
    const headers = { 'MCP-Protocol-Version': MODERN, 'Mcp-Method': 'tools/call' };
    const noName = await postMcp(readToken, call, headers);
    expect([noName.status, rpcError(noName.body).code]).toEqual([HTTP_STATUS.BAD_REQUEST, -32_020]);
    const wrongName = await postMcp(readToken, call, { ...headers, 'Mcp-Name': 'list_clients' });
    expect(rpcError(wrongName.body).code).toBe(-32_020);
    const encoded = await postMcp(readToken, call, {
      ...headers,
      'Mcp-Name': `=?base64?${btoa('search')}?=`,
    });
    expect(encoded.status).toBe(HTTP_STATUS.OK);
    expect(rpcResult(encoded.body)['isError']).toBe(false);
  });

  it('refuses a request missing its capabilities, an unknown revision, and a header with no _meta', async () => {
    const bare = await postMcp(
      readToken,
      JSON.stringify({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/list',
        params: { _meta: { 'io.modelcontextprotocol/protocolVersion': MODERN } },
      }),
      { 'MCP-Protocol-Version': MODERN, 'Mcp-Method': 'tools/list' },
    );
    expect([bare.status, rpcError(bare.body).code]).toEqual([HTTP_STATUS.BAD_REQUEST, -32_602]);
    const future = await postMcp(
      readToken,
      JSON.stringify({
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/list',
        params: {
          _meta: {
            'io.modelcontextprotocol/protocolVersion': '2099-01-01',
            'io.modelcontextprotocol/clientCapabilities': {},
          },
        },
      }),
      { 'MCP-Protocol-Version': '2099-01-01', 'Mcp-Method': 'tools/list' },
    );
    expect(rpcError(future.body)).toMatchObject({
      code: -32_022,
      data: { requested: '2099-01-01' },
    });
    const headerOnly = await postMcp(
      readToken,
      JSON.stringify({ jsonrpc: '2.0', id: 6, method: 'tools/list' }),
      {
        'MCP-Protocol-Version': MODERN,
      },
    );
    expect([headerOnly.status, rpcError(headerOnly.body).code]).toEqual([
      HTTP_STATUS.BAD_REQUEST,
      -32_602,
    ]);
  });

  it('answers a method it does not have with 404 and -32601, ping included', async () => {
    for (const method of ['ping', 'initialize', 'resources/list']) {
      const exchange = await modernRequest(readToken, method);
      expect([method, exchange.status, rpcError(exchange.body).code]).toEqual([
        method,
        HTTP_STATUS.NOT_FOUND,
        -32_601,
      ]);
    }
  });

  it('refuses an unknown tool and arguments that are not an object as protocol errors', async () => {
    const unknown = await modernRequest(readToken, 'tools/call', {
      name: 'delete_everything',
      arguments: {},
    });
    expect(rpcError(unknown.body)).toMatchObject({
      code: -32_602,
      message: 'Unknown tool: delete_everything',
    });
    const notObject = await modernRequest(readToken, 'tools/call', {
      name: 'search',
      arguments: ['core'],
    });
    expect(rpcError(notObject.body).code).toBe(-32_602);
  });
});

/** Assert a call answered, held to its tool's output schema, and give its structured content. */
async function answered(name: string, args: Record<string, unknown>, token = readToken) {
  const result = await callTool(token, name, args);
  // A refusal's text in the comparison, so a failure says why the tool refused.
  expect({ name, refused: result.isError ? result.content[0]?.text : null }).toEqual({
    name,
    refused: null,
  });
  expect(result.resultType).toBe('complete');
  const tool = TOOLS.find((entry) => entry.name === name);
  const structured = result.structuredContent ?? {};
  z.parse(tool!.output, structured);
  expect(JSON.parse(result.content[0]?.text ?? '')).toEqual(structured);
  expect(new TextEncoder().encode(JSON.stringify(structured)).byteLength).toBeLessThanOrEqual(
    MCP_RESULT_MAX_BYTES,
  );
  return structured;
}

/** How many entries a list in a result holds. */
function rowCount(value: unknown): number {
  return z.parse(z.array(z.unknown()), value).length;
}

/** Assert a call was refused as a tool error the model can act on, and give its message. */
async function refused(name: string, args: Record<string, unknown>, token = readToken) {
  const result = await callTool(token, name, args);
  expect({ name, isError: result.isError }).toEqual({ name, isError: true });
  expect(result.structuredContent).toBeUndefined();
  return result.content[0]?.text ?? '';
}

describe('the tools', () => {
  it('search finds a device by its serial, and says where it sits', async () => {
    const found = await answered('search', { query: 'SN-HarborCo' });
    expect(found['results']).toMatchObject([
      { type: 'item', id: estate.site.item, name: 'Harbor Co core' },
    ]);
    expect(found['truncated']).toBe(false);
    expect(await refused('search', { query: 'x' })).toContain('query');
  });

  it('list_clients pages with an opaque cursor until the last page', async () => {
    const first = await answered('list_clients', { limit: 1 });
    expect(first['clients']).toHaveLength(1);
    expect(first['total']).toBeGreaterThanOrEqual(2);
    const second = await answered('list_clients', { limit: 1, cursor: first['nextCursor'] });
    expect(second['clients']).toHaveLength(1);
    expect(second['clients']).not.toEqual(first['clients']);
    const all = await answered('list_clients', {});
    expect(all['nextCursor']).toBeUndefined();
    expect(await refused('list_clients', { cursor: 'not-ours' })).toContain('cursor');
    expect(await refused('list_clients', { limit: 0 })).toContain('limit');
    expect(await refused('list_clients', { surprise: true })).toContain(
      'arguments were not accepted',
    );
  });

  it('get_client and get_property answer the records, and the property says its codes exist', async () => {
    const client = await answered('get_client', { client_id: estate.site.client });
    expect(client['properties']).toMatchObject([{ id: estate.site.property }]);
    const property = await answered('get_property', { property_id: estate.site.property });
    expect(property['access']).toMatchObject({ stored: true });
    expect(await refused('get_client', { client_id: crypto.randomUUID() })).toBe(
      'Client not found',
    );
    expect(await refused('get_client', { client_id: 'not-a-uuid' })).toContain('client_id');
  });

  it('get_property_summary sums the site up', async () => {
    const summary = await answered('get_property_summary', { property_id: estate.site.property });
    expect(summary).toMatchObject({
      accessCodesStored: true,
      holds: { rooms: 2, racks: 1, devices: 3, runs: 1, checklists: 1 },
      checklists: { total: 1, complete: 0 },
      workOrders: { total: 1, byState: { planned: 1, in_progress: 0, done: 0, cancelled: 0 } },
    });
    expect(
      z.parse(z.object({ percent: z.number() }), summary['completeness']).percent,
    ).toBeGreaterThanOrEqual(0);
  });

  it('get_room and get_rack: the rack as an elevation, top down, with U numbers', async () => {
    const room = await answered('get_room', { room_id: estate.site.room });
    expect(room['racks']).toMatchObject([{ id: estate.site.rack }]);
    const rack = await answered('get_rack', { rack_id: estate.site.rack });
    const slots = z.parse(
      z.array(z.object({ position: z.string(), device: z.object({ id: z.string() }) })),
      rack['slots'],
    );
    expect(slots.map((slot) => slot.device.id)).toEqual([estate.site.item, estate.panel]);
    expect(slots[0]?.position).toMatch(/^U\d+/u);
    expect(rack['elevation']).toMatchObject({ usedUnits: 2, numberedFrom: 'bottom' });
  });

  it('get_device names its links, says a login exists, and never gives it', async () => {
    const device = await answered('get_device', { device_id: estate.site.item });
    expect(device['credentials']).toMatchObject({ stored: true });
    expect(device['ports']).toEqual({ count: 8 });
    expect(device['links']).toMatchObject([
      { port: 1, to: { deviceId: estate.panel, name: 'Panel A', port: 1 } },
    ]);
  });

  it('trace_port follows a port through the panel and the run to the far end', async () => {
    const trace = await answered('trace_port', { device_id: estate.site.item, port: 1 });
    expect(trace['linked']).toBe(true);
    expect(trace['path']).toContain('Harbor Co core port 1 → Panel A');
    expect(trace['path']).toContain('via D-01');
    expect(trace['path']).toContain('AP');
    const free = await answered('trace_port', { device_id: estate.site.item, port: 5 });
    expect([free['linked'], free['path']]).toEqual([false, '']);
    expect(await refused('trace_port', { device_id: estate.site.item, port: 9 })).toContain(
      'has 8 ports',
    );
  });

  it('get_run gives the run with its test results', async () => {
    const run = await answered('get_run', { run_id: estate.run });
    expect(run['readings']).toMatchObject([{ result: 'pass', tester: 'Fluke' }]);
    expect(run['toNodeName']).toBe('AP');
  });

  it('list_table lists any kind of record, scoped, filtered, and paged', async () => {
    const devices = await answered('list_table', {
      table: 'devices',
      property_id: estate.site.property,
      filters: { name: 'core' },
    });
    expect(devices['total']).toBe(1);
    expect(devices['rows']).toMatchObject([{ id: estate.site.item }]);
    const paged = await answered('list_table', {
      table: 'devices',
      property_id: estate.site.property,
      limit: 2,
    });
    expect([paged['total'], rowCount(paged['rows'])]).toEqual([3, 2]);
    const rest = await answered('list_table', {
      table: 'devices',
      property_id: estate.site.property,
      cursor: paged['nextCursor'],
    });
    expect(rowCount(rest['rows'])).toBe(1);
    expect(rest['nextCursor']).toBeUndefined();
    expect(await refused('list_table', { table: 'devices', filters: { color: 'red' } })).toContain(
      'has no column color',
    );
    expect(
      await refused('list_table', {
        table: 'runs',
        client_id: estate.site.client,
        property_id: estate.site.property,
      }),
    ).toContain('not both');
  });

  it('list_vlans and get_vlan give the subnet and who uses its addresses', async () => {
    const vlans = await answered('list_vlans', { property_id: estate.site.property });
    expect(vlans['vlans']).toMatchObject([{ tag: 10, subnet: '10.0.10.0/24' }]);
    const vlan = await answered('get_vlan', { vlan_id: estate.vlan });
    expect(vlan['vlan']).toMatchObject({ name: 'Staff' });
    expect(vlan['subnets']).toMatchObject([{ family: 'ipv4', subnet: '10.0.10.0/24' }]);
    expect(await refused('list_vlans', {})).toContain('client_id or property_id');
  });

  it('list_articles and get_article read the knowledge base', async () => {
    const articles = await answered('list_articles', { client_id: estate.site.client });
    expect(articles['articles']).toMatchObject([
      { id: estate.article, title: 'Rebooting the core' },
    ]);
    const article = await answered('get_article', { article_id: estate.article });
    expect(article['article']).toMatchObject({
      body: '# Rebooting\n\nHold the button for ten seconds.',
    });
    expect(article['nextCursor']).toBeUndefined();
  });

  it('list_expiring_records gives days left and keeps those within a window', async () => {
    const records = await answered('list_expiring_records', { client_id: estate.site.client });
    expect(records['records']).toMatchObject([{ id: estate.record, daysLeft: 10 }]);
    const soon = await answered('list_expiring_records', {
      client_id: estate.site.client,
      within_days: 5,
    });
    expect(soon['records']).toEqual([]);
  });

  it('get_attention counts each gap, and lists one', async () => {
    const counts = await answered('get_attention', {});
    const gaps = z.parse(z.array(z.object({ gap: z.string(), total: z.number() })), counts['gaps']);
    expect(gaps.find((gap) => gap.gap === 'recordsExpiringSoon')?.total).toBeGreaterThanOrEqual(2);
    const listed = await answered('get_attention', { gap: 'recordsExpiringSoon' });
    expect(JSON.stringify(listed['rows'])).toContain('harbor-co.example');
  });

  it('list_checklists, get_checklist, list_work_orders, get_work_order', async () => {
    const lists = await answered('list_checklists', { property_id: estate.site.property });
    expect(lists['checklists']).toMatchObject([{ id: estate.checklist, name: 'Commissioning' }]);
    const checklist = await answered('get_checklist', { checklist_id: estate.checklist });
    expect(rowCount(checklist['items'])).toBeGreaterThan(0);
    const orders = await answered('list_work_orders', { property_id: estate.site.property });
    expect(orders['workOrders']).toMatchObject([{ id: estate.workOrder, state: 'planned' }]);
    const order = await answered('get_work_order', { work_order_id: estate.workOrder });
    expect(order['workOrder']).toMatchObject({ title: 'Install the access point' });
  });
});

describe('a token limited to one client', () => {
  it('lists, reads, and finds only its own client, and another client is not there', async () => {
    const clients = await answered('list_clients', {}, scopedToken);
    expect(clients['clients']).toMatchObject([{ id: estate.site.client }]);
    expect(clients['total']).toBe(1);
    expect(await refused('get_client', { client_id: other.site.client }, scopedToken)).toBe(
      'Client not found',
    );
    expect(await refused('get_device', { device_id: other.site.item }, scopedToken)).toBe(
      'Device not found',
    );
    const found = await answered('search', { query: 'core' }, scopedToken);
    expect(JSON.stringify(found['results'])).not.toContain('Inland Co');
    expect(JSON.stringify(found['results'])).toContain('Harbor Co core');
    const table = await answered('list_table', { table: 'devices' }, scopedToken);
    expect(JSON.stringify(table['rows'])).not.toContain('Inland Co');
    const attention = await answered('get_attention', { gap: 'recordsExpiringSoon' }, scopedToken);
    expect(JSON.stringify(attention['rows'])).not.toContain('inland-co.example');
  });
});

/** Every id the two estates hold: what each tool's id arguments are tried with. */
function idPool(): readonly string[] {
  return [estate, other].flatMap((entry) => [
    entry.site.client,
    entry.site.property,
    entry.site.room,
    entry.site.rack,
    entry.site.item,
    entry.panel,
    entry.office,
    entry.ap,
    entry.run,
    entry.vlan,
    entry.article,
    entry.record,
    entry.checklist,
    entry.workOrder,
  ]);
}

/** Argument sets for a tool: each id argument with every id in the pool, alone, plus its extras. */
function argumentSets(name: string, properties: readonly string[]): Record<string, unknown>[] {
  const ids = idPool();
  const idArguments = properties.filter((property) => property.endsWith('_id'));
  const extras: Record<string, unknown> =
    name === 'trace_port' ? { port: 1 } : name === 'list_table' ? { table: 'devices' } : {};
  const base: Record<string, unknown>[] =
    name === 'search'
      ? Object.values(SECRETS).map((secret) => ({ query: secret }))
      : name === 'get_attention'
        ? [{}, { gap: 'recordsExpiringSoon' }, { gap: 'devicesWithoutIp' }]
        : [{}];
  const sets = base.map((entry) => ({ ...extras, ...entry }));
  for (const argument of idArguments) {
    for (const id of ids) {
      sets.push({ ...extras, [argument]: id });
    }
  }
  return sets;
}

describe('no secret in any result', () => {
  let forbidden: readonly string[] = [];
  let sweeperId = '';
  let sweepToken = '';

  beforeAll(async () => {
    const sealed: string[] = [];
    for (const table of ['item_credentials', 'property_access', 'client_credentials']) {
      const { results } = await env.DB.prepare(`SELECT sealed FROM ${table}`).all<{
        sealed: string;
      }>();
      sealed.push(...results.map((row) => row.sealed));
    }
    if (sealed.length < 6) {
      throw new Error(`the estates should hold six sealed values, found ${String(sealed.length)}`);
    }
    forbidden = [...Object.values(SECRETS), ...sealed];
    // An admin of its own sweeps, so the hundreds of calls spend nobody else's
    // quota; its count is cleared before each tool, since the sweep is about
    // secrets and the quota has its own test below.
    const sweeper = await addAccount(owner, 'mcp-sweeper', SWEEPER_PHRASE, 'admin');
    sweeperId = sweeper.id;
    sweepToken = await mintToken(
      apiClient(await signInAs('mcp-sweeper', SWEEPER_PHRASE)),
      'sweep',
      'read',
    );
  });

  // Every tool, with each of its id arguments set to every id the two estates
  // hold (and a search for every secret): no answer and no refusal carries a
  // secret's value or its sealed form, and most calls answer a real record.
  it.each(TOOLS.map((tool) => [tool.name]))(
    'never answers a secret value or a sealed value through %s, whatever id it is given',
    async (name) => {
      await env.DB.prepare("DELETE FROM login_attempts WHERE kind = 'mcp_tool' AND subject = ?1")
        .bind(sweeperId)
        .run();
      const tool = TOOLS.find((entry) => entry.name === name)!;
      const properties = Object.keys(
        z.parse(z.object({ properties: z.record(z.string(), z.unknown()) }), tool.inputSchema)
          .properties,
      );
      const sets = argumentSets(name, properties);
      let answers = 0;
      for (const args of sets) {
        const result = await callTool(sweepToken, name, args);
        expect(result.content[0]?.text ?? '').not.toContain('Too many tool calls');
        answers += result.isError ? 0 : 1;
        // A search for a secret echoes the query it was asked; what it found must be nothing.
        const searched = name === 'search' ? result.structuredContent?.['results'] : undefined;
        expect({ args, found: searched ?? [] }).toEqual({ args, found: [] });
        const reply = searched === undefined ? result.raw : JSON.stringify(searched);
        for (const secret of forbidden) {
          expect({ args, leaked: reply.includes(secret) }).toEqual({ args, leaked: false });
        }
      }
      expect({ name, answered: answers > 0 }).toEqual({ name, answered: true });
    },
  );

  it('shows that each kind of secret exists, never its value', async () => {
    const device = await answered('get_device', { device_id: estate.site.item });
    expect(device['credentials']).toEqual({ stored: true, updatedAt: expect.any(String) });
    const property = await answered('get_property', { property_id: estate.site.property });
    expect(property['access']).toEqual({ stored: true, updatedAt: expect.any(String) });
  });
});

describe('every tool call is audited and counted', () => {
  it('writes an audit row naming the tool, what it was about, how it ended, and the token', async () => {
    await answered('get_device', { device_id: estate.site.item });
    await refused('get_client', { client_id: other.site.client }, scopedToken);
    const { events } = await owner<{ events: AuditEvent[] }>('/api/audit?action=mcp_tool_called');
    expect(events[0]).toMatchObject({ action: 'mcp_tool_called', actorUsername: 'mcp-scoped' });
    expect(events[0]?.detail).toMatch(
      /^get_client: refused: Client not found \(token scoped reader, pm_/u,
    );
    expect(events[1]).toMatchObject({
      actorUsername: 'tester',
      label: 'read through an AI client (MCP)',
    });
    expect(events[1]?.detail).toMatch(/^get_device: answered \(token mcp reader, pm_/u);
  });

  it('refuses tool calls past the hourly quota, and still lists the tools', async () => {
    const account = await addAccount(owner, 'mcp-quota', QUOTA_PHRASE);
    const token = await mintToken(
      apiClient(await signInAs('mcp-quota', QUOTA_PHRASE)),
      'busy',
      'read',
    );
    const first = await callTool(token, 'list_clients', {});
    expect(first.isError).toBe(false);
    const now = new Date().toISOString();
    await env.DB.batch(
      Array.from({ length: MCP_TOOL_CALLS_PER_HOUR }, () =>
        env.DB.prepare(
          "INSERT INTO login_attempts (id, ip, attempted_at, success, kind, subject, organization_id) VALUES (?1, 'unknown', ?2, 1, 'mcp_tool', ?3, ?4)",
        ).bind(crypto.randomUUID(), now, account.id, DEFAULT_ORGANIZATION_ID),
      ),
    );
    const over = await callTool(token, 'list_clients', {});
    expect(over.isError).toBe(true);
    expect(over.content[0]?.text).toContain(`at most ${String(MCP_TOOL_CALLS_PER_HOUR)} an hour`);
    const listed = await modernResult(token, 'tools/list');
    expect(listed['tools']).toHaveLength(TOOLS.length);
    const { events } = await owner<{ events: AuditEvent[] }>(
      '/api/audit?action=mcp_tool_called&user=mcp-quota',
    );
    expect(events[0]?.detail).toContain('over the hourly quota');
  });

  it('counts every tool call against the caller’s own quota', async () => {
    const { results } = await env.DB.prepare(
      "SELECT count(*) AS total FROM login_attempts WHERE kind = 'mcp_tool' AND subject = (SELECT id FROM users WHERE username = 'tester')",
    ).all<{ total: number }>();
    expect(results[0]?.total).toBeGreaterThan(TOOLS.length);
  });
});

describe('a write token', () => {
  it('reads through MCP as a read token does: there is no write tool', async () => {
    const { tools } = z.parse(toolListSchema, await modernResult(writeToken, 'tools/list'));
    expect(tools.map((tool) => tool.annotations.readOnlyHint)).toEqual(tools.map(() => true));
    const clients = await answered('list_clients', {}, writeToken);
    expect(JSON.stringify(clients['clients'])).toContain('Inland Co');
    const { client } = await owner<{ client: Client }>(`/api/clients/${estate.site.client}`);
    expect(client.name).toBe('Harbor Co');
  });
});
