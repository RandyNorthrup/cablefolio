// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { env, exports } from 'cloudflare:workers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BEARER_SCHEME, MCP_ENDPOINT } from '../shared/constants.ts';
import { TOOLS } from '../worker/mcp/tools.ts';
import { TEST_ORIGIN } from './fixtures.ts';
import { apiClient, login } from './helpers.ts';
import { buildEstate, LEGACY, type McpEstate, mintToken, MODERN } from './mcp-fixtures.ts';

// Interoperability with the official MCP TypeScript SDK's client
// (@modelcontextprotocol/client, the specification's reference
// implementation): connected over Streamable HTTP to the real Worker, once
// the way most desktop hosts still connect (the 2025-11-25 `initialize`
// handshake) and once negotiating the stateless 2026-07-28 revision through
// `server/discover`. The SDK validates every structured result against the
// tool's output schema, so a call that answers is also a call whose answer
// matches what tools/list promised.

let estate: McpEstate;
let token: string;
const clients: Client[] = [];

/** The SDK's client, speaking to the Worker in-process through its own fetch. */
async function connect(mode: 'legacy' | 'auto'): Promise<Client> {
  const client = new Client(
    { name: 'interop-test', version: '1.0.0' },
    { versionNegotiation: { mode } },
  );
  const transport = new StreamableHTTPClientTransport(new URL(MCP_ENDPOINT.path, TEST_ORIGIN), {
    fetch: async (url, init) => await exports.default.fetch(new Request(url, init)),
    requestInit: { headers: { Authorization: `${BEARER_SCHEME} ${token}` } },
  });
  await client.connect(transport);
  clients.push(client);
  return client;
}

/** A valid argument set for every tool, against the estate. */
function argumentsFor(name: string): Record<string, unknown> {
  const { site } = estate;
  const byTool: Readonly<Record<string, Record<string, unknown>>> = {
    search: { query: 'core' },
    list_clients: {},
    get_client: { client_id: site.client },
    get_property: { property_id: site.property },
    get_property_summary: { property_id: site.property },
    get_room: { room_id: site.room },
    get_rack: { rack_id: site.rack },
    get_device: { device_id: site.item },
    trace_port: { device_id: site.item, port: 1 },
    get_run: { run_id: estate.run },
    list_table: { table: 'runs', client_id: site.client },
    list_vlans: { client_id: site.client },
    get_vlan: { vlan_id: estate.vlan },
    list_articles: { client_id: site.client },
    get_article: { article_id: estate.article },
    list_expiring_records: { client_id: site.client, within_days: 30 },
    get_attention: { gap: 'recordsExpiringSoon' },
    list_checklists: { property_id: site.property },
    get_checklist: { checklist_id: estate.checklist },
    list_work_orders: { property_id: site.property },
    get_work_order: { work_order_id: estate.workOrder },
  };
  const args = byTool[name];
  if (args === undefined) {
    throw new Error(`No interop arguments for ${name}`);
  }
  return args;
}

beforeAll(async () => {
  const owner = apiClient(await login());
  estate = await buildEstate(owner, 'Interop Co');
  token = await mintToken(owner, 'sdk reader', 'read');
});

afterAll(async () => {
  await Promise.all(
    clients.map(async (client) => {
      await client.close();
    }),
  );
});

describe('the official SDK client, 2025-11-25 handshake', () => {
  it('initializes, lists every tool, and calls one with a structured answer', async () => {
    const client = await connect('legacy');
    expect(client.getNegotiatedProtocolVersion()).toBe(LEGACY);
    expect(client.getServerVersion()?.name).toBe(env.APP_NAME);
    expect(client.getServerCapabilities()?.tools).toEqual({ listChanged: false });
    expect(client.getInstructions()).toContain('Read-only access');
    await client.ping();
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name)).toEqual(TOOLS.map((tool) => tool.name));
    const result = await client.callTool({
      name: 'get_device',
      arguments: { device_id: estate.site.item },
    });
    expect(result.isError).toBe(false);
    expect(result.structuredContent).toMatchObject({ credentials: { stored: true } });
  });

  it('gets a refusal back as a tool error the model can read', async () => {
    const client = await connect('legacy');
    await client.listTools();
    const result = await client.callTool({
      name: 'get_client',
      arguments: { client_id: crypto.randomUUID() },
    });
    expect(result).toMatchObject({
      isError: true,
      content: [{ type: 'text', text: 'Client not found' }],
    });
  });
});

describe('the official SDK client, 2026-07-28 negotiated through server/discover', () => {
  it('settles on the stateless revision and calls every tool, each answer valid to its output schema', async () => {
    const client = await connect('auto');
    expect(client.getNegotiatedProtocolVersion()).toBe(MODERN);
    expect(client.getServerVersion()?.name).toBe(env.APP_NAME);
    const { tools } = await client.listTools();
    expect(tools).toHaveLength(TOOLS.length);
    for (const tool of tools) {
      const result = await client.callTool({ name: tool.name, arguments: argumentsFor(tool.name) });
      expect({ tool: tool.name, refused: result.isError ? result.content : null }).toEqual({
        tool: tool.name,
        refused: null,
      });
      expect({ tool: tool.name, structured: result.structuredContent !== undefined }).toEqual({
        tool: tool.name,
        structured: true,
      });
    }
  });
});
