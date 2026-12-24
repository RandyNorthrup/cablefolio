// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { BEARER_SCHEME, HTTP_STATUS, SESSION_COOKIE_NAME } from '../shared/constants.ts';
import { call } from './helpers.ts';
import { createPanelSite, DEVICE, linkPorts } from './site.ts';
import type { ApiTokenCreated } from '../shared/schemas/api-token.ts';
import type { Article } from '../shared/schemas/article.ts';
import type { CableDrop } from '../shared/schemas/cable-drop.ts';
import type { Checklist } from '../shared/schemas/checklist.ts';
import type { ExpiringRecord } from '../shared/schemas/record.ts';
import type { Vlan } from '../shared/schemas/vlan.ts';
import type { WorkOrder } from '../shared/schemas/work-order.ts';
import type { ApiClient } from './helpers.ts';
import type { Site } from './site.ts';

// The estate the MCP tests read, built through the real API: a client with a
// rack (a switch linked to a patch panel), a run from the panel to an access
// point in another room with a passing test, a VLAN, an article, an expiring
// record, a checklist, a work order — and every kind of secret the app keeps (a
// device login, a property's access codes, a vault entry), each with a made-up
// value no tool result may ever carry.

export const MODERN = '2026-07-28';
export const LEGACY = '2025-11-25';
/** What a Streamable HTTP client must accept (both media types). */
export const ACCEPT = 'application/json, text/event-stream';

/** Made-up secrets: each must never appear in any MCP reply. */
export const SECRETS = {
  device: 'Dev1ce-L0gin-mcp-never-shown',
  ssh: 'Ssh-Pa55-mcp-never-shown',
  alarm: '731905',
  gate: 'Gate-C0de-mcp-never',
  vault: 'Vault-Pa55-mcp-never-shown',
  totp: 'JBSWY3DPEHPK3PXP',
} as const;

export interface McpEstate {
  readonly site: Site;
  readonly panel: string;
  readonly office: string;
  readonly ap: string;
  readonly run: string;
  readonly vlan: string;
  readonly article: string;
  readonly record: string;
  readonly checklist: string;
  readonly workOrder: string;
}

/** Today plus `days`, as 'YYYY-MM-DD'. */
export function dayFromToday(days: number): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 'YYYY-MM-DD'.length);
}

export async function buildEstate(api: ApiClient, clientName: string): Promise<McpEstate> {
  const { site, panel, office, ap } = await createPanelSite(api, {
    client: clientName,
    property: `${clientName} HQ`,
    room: 'Comms closet',
    rack: 'Rack 1',
    item: `${clientName} core`,
  });
  await api(`/api/items/${site.item}`, {
    method: 'PATCH',
    json: {
      ...DEVICE,
      type: 'switch',
      name: `${clientName} core`,
      serial: `SN-${clientName.replaceAll(' ', '')}`,
      ipAddress: '10.0.10.2',
      details: { portCount: 8 },
    },
  });
  await linkPorts(api, site.client, { itemId: site.item, port: 1 }, { itemId: panel.id, port: 1 });
  const { drop } = await api<{ drop: CableDrop }>(
    `/api/rooms/${site.room}/drops`,
    {
      method: 'POST',
      json: {
        label: 'D-01',
        lengthValue: 45,
        lengthUnit: 'ft',
        cableType: 'cat6',
        terminationType: 'rj45_keystone',
        fromLocationText: '',
        fromNode: { type: 'item', id: panel.id, port: 1 },
        toNode: { type: 'item', id: ap.id, port: null },
      },
    },
    HTTP_STATUS.CREATED,
  );
  await api(
    `/api/drops/${drop.id}/readings`,
    { method: 'POST', json: { testedOn: dayFromToday(-1), result: 'pass', tester: 'Fluke' } },
    HTTP_STATUS.CREATED,
  );
  const { vlan } = await api<{ vlan: Vlan }>(
    `/api/properties/${site.property}/vlans`,
    {
      method: 'POST',
      json: {
        tag: 10,
        name: 'Staff',
        subnet: '10.0.10.0/24',
        gateway: '10.0.10.1',
        purpose: 'Staff devices',
        notes: '',
        subnet6: '',
        gateway6: '',
        dhcpStart: '10.0.10.100',
        dhcpEnd: '10.0.10.199',
      },
    },
    HTTP_STATUS.CREATED,
  );
  const { article } = await api<{ article: Article }>(
    `/api/clients/${site.client}/articles`,
    {
      method: 'POST',
      json: {
        title: 'Rebooting the core',
        body: '# Rebooting\n\nHold the button for ten seconds.',
      },
    },
    HTTP_STATUS.CREATED,
  );
  const { record } = await api<{ record: ExpiringRecord }>(
    `/api/clients/${site.client}/records`,
    {
      method: 'POST',
      json: {
        kind: 'domain',
        name: `${clientName.toLowerCase().replaceAll(' ', '-')}.example`,
        identifier: '',
        expiresOn: dayFromToday(10),
        renewalNotes: 'Auto-renews',
      },
    },
    HTTP_STATUS.CREATED,
  );
  const { checklist } = await api<{ checklist: Checklist }>(
    `/api/properties/${site.property}/checklists`,
    { method: 'POST', json: { name: 'Commissioning', template: 'commissioning' } },
    HTTP_STATUS.CREATED,
  );
  const { workOrder } = await api<{ workOrder: WorkOrder }>(
    `/api/properties/${site.property}/work-orders`,
    { method: 'POST', json: { title: 'Install the access point' } },
    HTTP_STATUS.CREATED,
  );
  await api(`/api/items/${site.item}/credentials`, {
    method: 'PUT',
    json: {
      username: 'admin',
      password: SECRETS.device,
      sshUsername: 'root',
      sshPort: '22',
      sshPassword: SECRETS.ssh,
      sshKey: '',
      notes: '',
    },
  });
  await api(`/api/properties/${site.property}/access`, {
    method: 'PUT',
    json: { alarmCode: SECRETS.alarm, gateCode: SECRETS.gate, lockboxCode: '', notes: '' },
  });
  await api(
    `/api/clients/${site.client}/vault`,
    {
      method: 'POST',
      json: {
        label: 'ISP portal',
        category: 'isp',
        username: 'ops',
        password: SECRETS.vault,
        totpSeed: SECRETS.totp,
        notes: '',
      },
    },
    HTTP_STATUS.CREATED,
  );
  return {
    site,
    panel: panel.id,
    office: office.id,
    ap: ap.id,
    run: drop.id,
    vlan: vlan.id,
    article: article.id,
    record: record.id,
    checklist: checklist.id,
    workOrder: workOrder.id,
  };
}

/** Mint a token of a scope for the account behind `api`; returns the secret. */
export async function mintToken(
  api: ApiClient,
  name: string,
  scope: 'read' | 'write',
): Promise<string> {
  const { secret } = await api<ApiTokenCreated>(
    '/api/users/me/tokens',
    { method: 'POST', json: { name, scope } },
    HTTP_STATUS.CREATED,
  );
  return secret;
}

export interface Exchange {
  readonly status: number;
  readonly headers: Headers;
  readonly text: string;
  /** The parsed JSON body, or undefined when there was none. */
  readonly body: unknown;
}

/** POST one raw body to the MCP endpoint, as a Streamable HTTP client does. */
export async function postMcp(
  token: string | null,
  body: string,
  headers: Record<string, string> = {},
  cookie?: string,
): Promise<Exchange> {
  const sent = new Headers({ 'Content-Type': 'application/json', Accept: ACCEPT, ...headers });
  if (token !== null) {
    sent.set('Authorization', `${BEARER_SCHEME} ${token}`);
  }
  if (cookie !== undefined) {
    sent.set('Cookie', `${SESSION_COOKIE_NAME}=${cookie}`);
  }
  const response = await call('/api/mcp', { method: 'POST', headers: sent, body });
  const text = await response.text();
  return {
    status: response.status,
    headers: response.headers,
    text,
    body: text === '' ? undefined : JSON.parse(text),
  };
}

let nextId = 1;

/** A request of the stateless revision: `_meta` and its mirrored headers, as the spec asks. */
export async function modernRequest(
  token: string,
  method: string,
  params: Record<string, unknown> = {},
): Promise<Exchange> {
  const id = nextId++;
  const name = typeof params['name'] === 'string' ? { 'Mcp-Name': params['name'] } : {};
  return await postMcp(
    token,
    JSON.stringify({
      jsonrpc: '2.0',
      id,
      method,
      params: {
        ...params,
        _meta: {
          'io.modelcontextprotocol/protocolVersion': MODERN,
          'io.modelcontextprotocol/clientCapabilities': {},
          'io.modelcontextprotocol/clientInfo': { name: 'mcp-test', version: '1.0.0' },
        },
      },
    }),
    { 'MCP-Protocol-Version': MODERN, 'Mcp-Method': method, ...name },
  );
}

/** A request of the handshake era at `version` (no header for 2025-03-26's headerless form). */
export async function legacyRequest(
  token: string,
  method: string,
  params: Record<string, unknown> = {},
  version: string | null = LEGACY,
): Promise<Exchange> {
  return await postMcp(
    token,
    JSON.stringify({ jsonrpc: '2.0', id: nextId++, method, params }),
    version === null ? {} : { 'MCP-Protocol-Version': version },
  );
}

const toolCallResultSchema = z.object({
  content: z.array(z.object({ type: z.string(), text: z.string() })),
  structuredContent: z.optional(z.record(z.string(), z.unknown())),
  isError: z.boolean(),
  resultType: z.optional(z.string()),
});
export type ToolCallResult = z.infer<typeof toolCallResultSchema>;

const toolCallReplySchema = z.object({
  result: z.optional(toolCallResultSchema),
  error: z.optional(z.unknown()),
});

/** A modern tools/call's result (asserting the HTTP and JSON-RPC layers succeeded). */
export async function callTool(
  token: string,
  name: string,
  args: Record<string, unknown> = {},
): Promise<ToolCallResult & { readonly raw: string }> {
  const exchange = await modernRequest(token, 'tools/call', { name, arguments: args });
  if (exchange.status !== HTTP_STATUS.OK) {
    throw new Error(`tools/call ${name} answered ${String(exchange.status)}: ${exchange.text}`);
  }
  const { result, error } = z.parse(toolCallReplySchema, exchange.body);
  if (result === undefined) {
    throw new Error(`tools/call ${name} failed: ${JSON.stringify(error)}`);
  }
  return { ...result, raw: exchange.text };
}
