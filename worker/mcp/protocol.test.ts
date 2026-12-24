// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import {
  LEGACY_PROTOCOL_VERSIONS,
  MODERN_PROTOCOL_VERSION,
  SUPPORTED_PROTOCOL_VERSIONS,
} from './constants.ts';
import {
  decodeHeaderValue,
  handleMcp,
  type McpReply,
  type McpServer,
  type ToolOutcome,
} from './protocol.ts';

// The MCP protocol layer on its own, message by message: both eras, every
// refusal the specification names, and the shape a result takes in each
// revision. test/mcp.test.ts holds the same through the real Worker.

const LEGACY = LEGACY_PROTOCOL_VERSIONS[0];
const MODERN = MODERN_PROTOCOL_VERSION;

const TOOL = {
  name: 'echo',
  title: 'Echo',
  description: 'Answers its arguments.',
  inputSchema: { type: 'object' },
  outputSchema: { type: 'object' },
};

/** A server whose one tool answers its arguments, refuses `refuse`, and breaks on `explode`. */
function server(calls: [string, unknown][] = []): McpServer {
  return {
    info: { name: 'Test Map', version: '9.9.9' },
    instructions: 'Read things.',
    tools: [TOOL],
    callTool: async (name, args): Promise<ToolOutcome> => {
      calls.push([name, args]);
      if (args['explode'] === true) {
        throw new Error('broken');
      }
      return await Promise.resolve(
        args['refuse'] === true
          ? { ok: false, message: 'Not here' }
          : { ok: true, structured: { echoed: args } },
      );
    },
  };
}

function headers(values: Record<string, string> = {}) {
  const map = new Map(Object.entries(values).map(([name, value]) => [name.toLowerCase(), value]));
  return { get: (name: string) => map.get(name.toLowerCase()) ?? null };
}

const META = {
  'io.modelcontextprotocol/protocolVersion': MODERN,
  'io.modelcontextprotocol/clientCapabilities': {},
};

/** A modern request with its headers mirrored correctly, unless `overrides` says otherwise. */
async function modern(
  method: string,
  params: Record<string, unknown> = {},
  overrides: Record<string, string> = {},
  calls?: [string, unknown][],
): Promise<McpReply> {
  const name = typeof params['name'] === 'string' ? { 'Mcp-Name': params['name'] } : {};
  return await handleMcp(
    { jsonrpc: '2.0', id: 1, method, params: { ...params, _meta: META } },
    headers({ 'MCP-Protocol-Version': MODERN, 'Mcp-Method': method, ...name, ...overrides }),
    server(calls),
  );
}

async function legacy(
  method: string,
  params?: Record<string, unknown>,
  version: string | null = LEGACY,
): Promise<McpReply> {
  return await handleMcp(
    { jsonrpc: '2.0', id: 'a', method, ...(params === undefined ? {} : { params }) },
    headers(version === null ? {} : { 'MCP-Protocol-Version': version }),
    server(),
  );
}

function errorOf(reply: McpReply) {
  if (reply.body === null || !('error' in reply.body)) {
    throw new Error(`not an error: ${JSON.stringify(reply)}`);
  }
  return reply.body.error;
}

function resultOf(reply: McpReply) {
  if (reply.body === null || !('result' in reply.body)) {
    throw new Error(`not a result: ${JSON.stringify(reply)}`);
  }
  return reply.body.result;
}

describe('a message that is not a request', () => {
  it('refuses a batch, a non-2.0 message, a response, a null id, and positional params', async () => {
    const cases: readonly [unknown, number][] = [
      [[{ jsonrpc: '2.0', id: 1, method: 'ping' }], -32_600],
      [{ jsonrpc: '1.0', id: 1, method: 'ping' }, -32_600],
      ['ping', -32_600],
      [{ jsonrpc: '2.0', id: 1, result: {} }, -32_600],
      [{ jsonrpc: '2.0', id: 1 }, -32_600],
      [{ jsonrpc: '2.0', id: null, method: 'ping' }, -32_600],
      [{ jsonrpc: '2.0', id: 0.5, method: 'ping' }, -32_600],
      [{ jsonrpc: '2.0', id: 1, method: 'ping', params: [1] }, -32_602],
    ];
    for (const [message, code] of cases) {
      const reply = await handleMcp(message, headers(), server());
      expect({ message, status: reply.status, code: errorOf(reply).code }).toEqual({
        message,
        status: 400,
        code,
      });
    }
    expect(
      errorOf(await handleMcp({ jsonrpc: '2.0', id: 1, result: {} }, headers(), server())).message,
    ).toContain('takes no responses');
  });

  it('keeps the id of an otherwise malformed request when it has one', async () => {
    const reply = await handleMcp({ jsonrpc: '1.0', id: 'x' }, headers(), server());
    expect(reply.body).toMatchObject({ id: 'x' });
  });

  it('accepts a notification with 202 and nothing to answer', async () => {
    const reply = await handleMcp(
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      headers(),
      server(),
    );
    expect(reply).toEqual({ status: 202, body: null });
  });
});

describe('the handshake era', () => {
  it('answers initialize with the revision asked for, or its newest', async () => {
    for (const asked of LEGACY_PROTOCOL_VERSIONS) {
      expect(
        resultOf(await legacy('initialize', { protocolVersion: asked }, null))['protocolVersion'],
      ).toBe(asked);
    }
    const result = resultOf(await legacy('initialize', { protocolVersion: '2024-11-05' }, null));
    expect(result).toEqual({
      protocolVersion: LEGACY,
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: 'Test Map', version: '9.9.9' },
      instructions: 'Read things.',
    });
    expect(errorOf(await legacy('initialize', {}, null)).code).toBe(-32_602);
  });

  it('answers ping, and a method it does not have with -32601', async () => {
    expect(await legacy('ping')).toEqual({
      status: 200,
      body: { jsonrpc: '2.0', id: 'a', result: {} },
    });
    const unknown = await legacy('server/discover');
    expect([unknown.status, errorOf(unknown).code]).toEqual([200, -32_601]);
  });

  it('refuses a revision header it does not speak, listing those it does', async () => {
    const reply = await legacy('ping', {}, 'yesterday');
    expect(reply.status).toBe(400);
    expect(errorOf(reply)).toEqual({
      code: -32_022,
      message: 'Unsupported protocol version',
      data: { supported: SUPPORTED_PROTOCOL_VERSIONS, requested: 'yesterday' },
    });
  });

  it('lists tools with titles and output schemas from 2025-06-18, without before', async () => {
    const current = resultOf(await legacy('tools/list'));
    expect(current).toEqual({
      tools: [
        {
          name: 'echo',
          title: 'Echo',
          description: 'Answers its arguments.',
          inputSchema: { type: 'object' },
          outputSchema: { type: 'object' },
          annotations: {
            readOnlyHint: true,
            destructiveHint: false,
            idempotentHint: true,
            openWorldHint: false,
          },
        },
      ],
    });
    const headerless = resultOf(await legacy('tools/list', undefined, null));
    expect(headerless['tools']).toEqual([
      expect.not.objectContaining({ title: expect.anything(), outputSchema: expect.anything() }),
    ]);
    expect(errorOf(await legacy('tools/list', { cursor: 'next' })).code).toBe(-32_602);
  });

  it('calls a tool: structured content and its text, text alone for 2025-03-26, isError for a refusal', async () => {
    const answered = resultOf(await legacy('tools/call', { name: 'echo', arguments: { a: 1 } }));
    expect(answered).toEqual({
      content: [{ type: 'text', text: '{"echoed":{"a":1}}' }],
      structuredContent: { echoed: { a: 1 } },
      isError: false,
    });
    const old = resultOf(await legacy('tools/call', { name: 'echo' }, '2025-03-26'));
    expect(old).toEqual({ content: [{ type: 'text', text: '{"echoed":{}}' }], isError: false });
    const refused = resultOf(
      await legacy('tools/call', { name: 'echo', arguments: { refuse: true } }),
    );
    expect(refused).toEqual({ content: [{ type: 'text', text: 'Not here' }], isError: true });
  });

  it('refuses a call with no name, an unknown tool, or arguments that are not an object', async () => {
    expect(errorOf(await legacy('tools/call', {})).message).toContain('params.name');
    expect(errorOf(await legacy('tools/call', { name: 'nope' })).message).toBe(
      'Unknown tool: nope',
    );
    expect(errorOf(await legacy('tools/call', { name: 'echo', arguments: null })).code).toBe(
      -32_602,
    );
  });

  it('answers a fault inside a tool as an internal error, never its message', async () => {
    const reply = await legacy('tools/call', { name: 'echo', arguments: { explode: true } });
    expect(reply.status).toBe(500);
    expect(errorOf(reply)).toEqual({ code: -32_603, message: 'Internal error while running echo' });
  });

  it('serves a request whose _meta claims a handshake revision by that era', async () => {
    const reply = await handleMcp(
      {
        jsonrpc: '2.0',
        id: 2,
        method: 'ping',
        params: { _meta: { 'io.modelcontextprotocol/protocolVersion': LEGACY } },
      },
      headers({ 'MCP-Protocol-Version': LEGACY }),
      server(),
    );
    expect(resultOf(reply)).toEqual({});
  });
});

describe('the stateless revision', () => {
  it('answers server/discover with every revision, complete, naming the server', async () => {
    const reply = await modern('server/discover');
    expect(resultOf(reply)).toEqual({
      supportedVersions: SUPPORTED_PROTOCOL_VERSIONS,
      capabilities: { tools: { listChanged: false } },
      instructions: 'Read things.',
      ttlMs: 3_600_000,
      cacheScope: 'private',
      resultType: 'complete',
      _meta: { 'io.modelcontextprotocol/serverInfo': { name: 'Test Map', version: '9.9.9' } },
    });
  });

  it('lists tools cacheably and calls one, each result complete', async () => {
    const list = resultOf(await modern('tools/list'));
    expect(list).toMatchObject({ resultType: 'complete', ttlMs: 3_600_000, cacheScope: 'private' });
    const calls: [string, unknown][] = [];
    const called = resultOf(
      await modern('tools/call', { name: 'echo', arguments: { b: 2 } }, {}, calls),
    );
    expect(called).toMatchObject({
      structuredContent: { echoed: { b: 2 } },
      isError: false,
      resultType: 'complete',
    });
    expect(calls).toEqual([['echo', { b: 2 }]]);
  });

  it('refuses a revision it does not speak, before looking at anything else', async () => {
    const reply = await handleMcp(
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/list',
        params: { _meta: { 'io.modelcontextprotocol/protocolVersion': '2099-12-31' } },
      },
      headers(),
      server(),
    );
    expect([reply.status, errorOf(reply).code]).toEqual([400, -32_022]);
  });

  it('holds MCP-Protocol-Version, Mcp-Method, and Mcp-Name to the body', async () => {
    const missing = await modern('tools/list', {}, { 'MCP-Protocol-Version': '' });
    expect([missing.status, errorOf(missing).code]).toEqual([400, -32_020]);
    const absent = await handleMcp(
      { jsonrpc: '2.0', id: 1, method: 'tools/list', params: { _meta: META } },
      headers({ 'Mcp-Method': 'tools/list' }),
      server(),
    );
    expect(errorOf(absent).message).toContain('MCP-Protocol-Version header is required');
    const method = await modern('tools/list', {}, { 'Mcp-Method': 'tools/call' });
    expect(errorOf(method).message).toContain("Mcp-Method header value 'tools/call'");
    const name = await modern('tools/call', { name: 'echo' }, { 'Mcp-Name': 'other' });
    expect([name.status, errorOf(name).code]).toEqual([400, -32_020]);
    const encoded = await modern(
      'tools/call',
      { name: 'echo' },
      { 'Mcp-Name': `=?base64?${btoa('echo')}?=` },
    );
    expect(resultOf(encoded)['isError']).toBe(false);
  });

  it('refuses a request without client capabilities, and a header claiming the revision with no _meta', async () => {
    const bare = await handleMcp(
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/list',
        params: { _meta: { 'io.modelcontextprotocol/protocolVersion': MODERN } },
      },
      headers({ 'MCP-Protocol-Version': MODERN, 'Mcp-Method': 'tools/list' }),
      server(),
    );
    expect([bare.status, errorOf(bare).code]).toEqual([400, -32_602]);
    const headerOnly = await handleMcp(
      { jsonrpc: '2.0', id: 1, method: 'tools/list' },
      headers({ 'MCP-Protocol-Version': '2027-01-01' }),
      server(),
    );
    expect([headerOnly.status, errorOf(headerOnly).code]).toEqual([400, -32_602]);
  });

  it('answers a method it does not have with 404 and -32601', async () => {
    for (const method of ['ping', 'initialize', 'prompts/list']) {
      const reply = await modern(method);
      expect([method, reply.status, errorOf(reply).code]).toEqual([method, 404, -32_601]);
    }
  });
});

describe('decodeHeaderValue', () => {
  it('reads a plain value as it is and a base64 one decoded', () => {
    expect(decodeHeaderValue(null)).toBeNull();
    expect(decodeHeaderValue('search')).toBe('search');
    const utf8 = btoa(String.fromCodePoint(...new TextEncoder().encode('Grüße')));
    expect(decodeHeaderValue(`=?base64?${utf8}?=`)).toBe('Grüße');
    expect(decodeHeaderValue('=?base64?=')).toBe('=?base64?=');
  });

  it('gives null for a base64 value that does not decode to UTF-8', () => {
    expect(decodeHeaderValue('=?base64?***?=')).toBeNull();
    expect(decodeHeaderValue(`=?base64?${btoa(String.fromCodePoint(0xff))}?=`)).toBeNull();
  });
});
