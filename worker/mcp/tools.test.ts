// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import * as z from 'zod/mini';
import { MCP_PAGE_SIZE_MAX, MCP_RESULT_MAX_BYTES } from '../../shared/constants.ts';
import { ATTENTION_GAPS, attentionSchema } from '../../shared/schemas/attention.ts';
import { BLANK_LINK_DETAILS, type Connection } from '../../shared/schemas/connection.ts';
import {
  dropFixture,
  FIXTURE_AT,
  itemFixture,
  propertyFixture,
  rackFixture,
  roomFixture,
} from '../../shared/test-fixtures.ts';
import { jsonBytes, type JsonObject, ToolFailure } from './paging.ts';
import {
  findTool,
  type ReadApi,
  runPrepared,
  serverInstructions,
  type Tool,
  type ToolContext,
  TOOLS,
} from './tools.ts';
import type { Article } from '../../shared/schemas/article.ts';
import type { ChecklistSummary } from '../../shared/schemas/checklist.ts';
import type { Client } from '../../shared/schemas/client.ts';
import type { PathEntry } from '../../shared/schemas/common.ts';
import type { ExpiringRecord } from '../../shared/schemas/record.ts';
import type { ClientListEntry, ClientTree } from '../../shared/schemas/responses.ts';
import type { Vlan } from '../../shared/schemas/vlan.ts';
import type { WorkOrderSummary } from '../../shared/schemas/work-order.ts';

// The MCP tools against a stand-in for the REST API: what each asks the API
// for, what it makes of the replies, how it pages and refuses, and that every
// answer holds to the output schema tools/list publishes. test/mcp.test.ts runs
// the same tools against the real Worker and D1.

const TODAY = '2026-11-13';

const id = {
  client: crypto.randomUUID(),
  otherClient: crypto.randomUUID(),
  property: crypto.randomUUID(),
  room: crypto.randomUUID(),
  office: crypto.randomUUID(),
  rack: crypto.randomUUID(),
  core: crypto.randomUUID(),
  panel: crypto.randomUUID(),
  shelf: crypto.randomUUID(),
  modem: crypto.randomUUID(),
  ap: crypto.randomUUID(),
  run: crypto.randomUUID(),
  vlan: crypto.randomUUID(),
  article: crypto.randomUUID(),
  longArticle: crypto.randomUUID(),
  checklist: crypto.randomUUID(),
  workOrder: crypto.randomUUID(),
  missing: crypto.randomUUID(),
  orphan: crypto.randomUUID(),
};

const client: Client = {
  id: id.client,
  name: 'Harbor Co',
  identifier: 'HC',
  createdAt: FIXTURE_AT,
  updatedAt: FIXTURE_AT,
};
const property = { ...propertyFixture(id.property, 'HQ', []).property, clientId: id.client };
const room = { ...roomFixture(id.room).room, propertyId: id.property, name: 'Closet' };
const office = { ...roomFixture(id.office).room, propertyId: id.property, name: 'Office' };
const rack = { ...rackFixture(id.rack, id.room, 'Rack 1', []).rack, units: 42 };
const core = itemFixture(id.core, 'switch', {
  name: 'Core',
  rackId: id.rack,
  units: 1,
  details: { portCount: 8 },
});
const panel = itemFixture(id.panel, 'patch_panel', {
  name: 'Panel A',
  rackId: id.rack,
  units: 1,
  details: { portCount: 12 },
});
const shelf = itemFixture(id.shelf, 'shelf', { name: 'Shelf', rackId: id.rack, units: 2 });
const modem = itemFixture(id.modem, 'modem_ont', {
  name: 'Modem',
  rackId: id.rack,
  parentItemId: id.shelf,
});
const ap = itemFixture(id.ap, 'access_point', { name: 'AP', roomId: id.office });
const run = dropFixture(id.run, id.room, 'C-01', {
  label: 'D-01',
  fromNode: { type: 'item', id: id.panel, port: 1 },
  toNode: { type: 'item', id: id.ap, port: null },
});

const clientStep: PathEntry = { type: 'client', id: id.client, name: 'Harbor Co' };
const propertyStep: PathEntry = { type: 'property', id: id.property, name: 'HQ' };
const roomStep: PathEntry = { type: 'room', id: id.room, name: 'Closet' };
const rackStep: PathEntry = { type: 'rack', id: id.rack, name: 'Rack 1' };

const tree: ClientTree = {
  client,
  properties: [
    {
      property,
      rooms: [
        roomFixture(id.room, {
          room,
          racks: [{ rack, items: [core, panel, shelf, modem] }],
          drops: [run],
        }),
        roomFixture(id.office, { room: office, items: [ap] }),
      ],
      floors: [],
    },
  ],
  portGroups: [],
  stacks: [],
};

function link(a: Connection['a'], b: Connection['b'], dropId: string | null): Connection {
  return {
    id: crypto.randomUUID(),
    clientId: id.client,
    a,
    b,
    medium: 'cable',
    fiberMode: null,
    termination: 'rj45',
    dropId,
    ...BLANK_LINK_DETAILS,
    notes: '',
    createdAt: FIXTURE_AT,
    updatedAt: FIXTURE_AT,
  };
}

const connections: Connection[] = [
  link({ itemId: id.core, port: 1 }, { itemId: id.panel, port: 1 }, null),
  link({ itemId: id.panel, port: 1 }, { itemId: id.ap, port: null }, id.run),
];

const checklistSummary = (done: boolean): ChecklistSummary => ({
  id: done ? crypto.randomUUID() : id.checklist,
  propertyId: id.property,
  name: done ? 'Survey' : 'Commissioning',
  template: 'commissioning',
  templateName: 'Commissioning',
  userId: null,
  username: 'tester',
  displayName: '',
  createdAt: FIXTURE_AT,
  updatedAt: FIXTURE_AT,
  completedAt: done ? FIXTURE_AT : null,
  dueOn: null,
  done: done ? 4 : 1,
  na: 0,
  total: 4,
  signedOffAt: null,
});

const workOrderSummary = (state: WorkOrderSummary['state']): WorkOrderSummary => ({
  id: state === 'planned' ? id.workOrder : crypto.randomUUID(),
  propertyId: id.property,
  title: `Order ${state}`,
  state,
  scheduledOn: null,
  assignee: '',
  notes: '',
  userId: null,
  username: 'tester',
  displayName: '',
  createdAt: FIXTURE_AT,
  updatedAt: FIXTURE_AT,
  completedAt: null,
  closeReason: '',
  ticketRef: '',
  ticketUrl: '',
  done: 0,
  total: 2,
  signedOffAt: null,
});

const vlan: Vlan = {
  id: id.vlan,
  clientId: id.client,
  propertyId: id.property,
  tag: 10,
  name: 'Staff',
  subnet: '10.0.10.0/24',
  gateway: '10.0.10.1',
  purpose: '',
  notes: '',
  subnet6: '',
  gateway6: '',
  dhcpStart: '',
  dhcpEnd: '',
  sortOrder: 0,
  createdAt: FIXTURE_AT,
  updatedAt: FIXTURE_AT,
};

const articleSummary = {
  id: id.article,
  clientId: id.client,
  propertyId: null,
  title: 'Rebooting',
  template: '',
  userId: null,
  username: 'tester',
  displayName: '',
  createdAt: FIXTURE_AT,
  updatedAt: FIXTURE_AT,
  folder: '',
  reviewBy: null,
  draft: false,
  reviewedAt: null,
  reviewedBy: '',
};
const article: Article = { ...articleSummary, body: 'Hold the button.' };
/** Long enough to come in parts, with an emoji whose parts must stay together. */
const longBody = `${'Paragraph of the runbook. '.repeat(3000)}👩‍💻 the end`;

function record(name: string, expiresOn: string): ExpiringRecord {
  return {
    id: crypto.randomUUID(),
    clientId: id.client,
    propertyId: null,
    kind: 'domain',
    name,
    identifier: '',
    expiresOn,
    renewalNotes: '',
    createdAt: FIXTURE_AT,
    updatedAt: FIXTURE_AT,
  };
}

const attention = z.parse(
  attentionSchema,
  Object.fromEntries(
    ATTENTION_GAPS.map((gap) => [
      gap,
      gap === 'recordsExpiringSoon'
        ? {
            rows: [
              {
                type: 'client',
                id: id.client,
                name: 'harbor.example',
                detail: 'Domain',
                path: [],
              },
            ],
            total: 1,
          }
        : { rows: [], total: 0 },
    ]),
  ),
);

const clients: ClientListEntry[] = [
  { ...client, summary: { properties: 1, residential: 0, rooms: 2, items: 5, drops: 1 } },
  {
    ...client,
    id: id.otherClient,
    name: 'Inland Co',
    summary: { properties: 0, residential: 0, rooms: 0, items: 0, drops: 0 },
  },
];

/** Rows of the devices table: 150 in all, so a page past 100 reads the second server page. */
function deviceRows(page: number): JsonObject {
  const first = page * MCP_PAGE_SIZE_MAX;
  const count = Math.max(0, Math.min(MCP_PAGE_SIZE_MAX, 150 - first));
  return {
    rows: Array.from({ length: count }, (_, index) => ({
      id: crypto.randomUUID(),
      cells: { name: `Device ${String(first + index)}` },
      links: {},
      bands: { units: 'ok' },
    })),
    total: 150,
    page,
    pageSize: MCP_PAGE_SIZE_MAX,
  };
}

/** The REST replies the tools read, by path; a path not listed is a fault in the test. */
function routes(): Record<string, unknown> {
  const deviceDetail = (item: typeof core, path: PathEntry[]) => ({
    item,
    path,
    credentials: {
      stored: item.id === id.core,
      updatedAt: item.id === id.core ? FIXTURE_AT : null,
    },
  });
  return {
    '/api/search?q=SN-1': {
      results: [
        { type: 'item', id: id.core, name: 'Core', matched: 'Serial SN-1', path: [clientStep] },
      ],
      truncated: false,
    },
    '/api/clients': { clients },
    [`/api/clients/${id.client}`]: { client, properties: [property], path: [clientStep] },
    [`/api/properties/${id.property}`]: {
      property,
      rooms: [room, office],
      path: [clientStep],
      access: { stored: true, updatedAt: FIXTURE_AT },
    },
    [`/api/properties/${id.property}/counts`]: {
      properties: 0,
      rooms: 2,
      racks: 1,
      items: 5,
      drops: 1,
      photos: 3,
      checklists: 2,
    },
    [`/api/properties/${id.property}/completeness`]: {
      completeness: {
        percent: 60,
        checks: [{ key: 'contacts', done: 0, total: 1, missing: [] }],
      },
    },
    [`/api/properties/${id.property}/checklists`]: {
      checklists: [checklistSummary(false), checklistSummary(true)],
    },
    [`/api/properties/${id.property}/work-orders`]: {
      workOrders: [workOrderSummary('planned'), workOrderSummary('done')],
    },
    [`/api/rooms/${id.room}`]: {
      room,
      rooms: [],
      racks: [rack],
      items: Array.from({ length: 400 }, (_, index) =>
        itemFixture(crypto.randomUUID(), 'camera', {
          name: `Camera ${String(index)}`,
          roomId: id.room,
        }),
      ),
      drops: [run],
      path: [clientStep, propertyStep],
    },
    [`/api/racks/${id.rack}`]: {
      rack,
      items: [core, panel, shelf, modem],
      reservations: [],
      path: [clientStep, propertyStep, roomStep],
    },
    [`/api/items/${id.core}`]: deviceDetail(core, [clientStep, propertyStep, roomStep, rackStep]),
    [`/api/items/${id.ap}`]: deviceDetail(ap, [clientStep, propertyStep]),
    [`/api/items/${id.orphan}`]: deviceDetail(itemFixture(id.orphan, 'camera'), [propertyStep]),
    [`/api/clients/${id.client}/tree`]: tree,
    [`/api/clients/${id.client}/connections`]: { connections },
    [`/api/drops/${id.run}`]: {
      drop: run,
      fromNodeName: 'Panel A',
      toNodeName: 'AP',
      path: [clientStep, propertyStep, roomStep],
      readings: [],
      pathways: [],
    },
    '/api/resources/devices?size=100': deviceRows(0),
    [`/api/resources/devices?scope=property%3A${id.property}&sort=name&dir=desc&filters=%7B%22name%22%3A%22Device%22%7D&archived=1&size=100`]:
      deviceRows(0),
    '/api/resources/devices?page=1&size=100': deviceRows(1),
    [`/api/clients/${id.client}/vlans`]: { vlans: [vlan] },
    [`/api/properties/${id.property}/vlans`]: {
      vlans: [vlan, { ...vlan, id: crypto.randomUUID(), tag: 20 }],
    },
    [`/api/vlans/${id.vlan}`]: { vlan },
    [`/api/vlans/${id.vlan}/addresses`]: {
      usage: {
        spaces: [
          {
            family: 'ipv4',
            subnet: '10.0.10.0/24',
            usable: '254',
            used: 1,
            dhcpRange: '0',
            addresses: [
              {
                address: '10.0.10.2',
                kind: 'device',
                name: 'Core',
                itemId: id.core,
                inDhcpRange: false,
                clashesWith: '',
              },
            ],
          },
        ],
        outOfSubnet: [],
      },
      reservations: [],
    },
    [`/api/clients/${id.client}/articles`]: { articles: [articleSummary] },
    [`/api/articles/${id.article}`]: { article },
    [`/api/articles/${id.longArticle}`]: {
      article: { ...article, id: id.longArticle, body: longBody },
    },
    [`/api/clients/${id.client}/records`]: {
      records: [
        record('later.example', '2027-01-01'),
        record('soon.example', '2026-11-23'),
        record('lapsed.example', '2026-11-01'),
        record('undated.example', ''),
      ],
    },
    '/api/attention': attention,
    [`/api/checklists/${id.checklist}`]: {
      checklist: checklistSummary(false),
      items: [],
      signoffs: [],
      path: [clientStep, propertyStep],
    },
    [`/api/work-orders/${id.workOrder}`]: {
      workOrder: workOrderSummary('planned'),
      lines: [],
      materials: [],
      signoffs: [],
      path: [clientStep, propertyStep],
    },
    '/api/broken': ['not', 'an', 'object'],
  };
}

/** The stand-in API, which also records every path it was asked for. */
function fakeApi(asked: string[] = []): ReadApi {
  const replies = routes();
  return {
    get: async (path) => {
      asked.push(path);
      if (path.includes(id.missing)) {
        throw new ToolFailure('Node not found');
      }
      if (!(path in replies)) {
        throw new Error(`The test API has no reply for ${path}`);
      }
      return await Promise.resolve(replies[path]);
    },
  };
}

function tool(name: string): Tool {
  const found = findTool(name);
  if (found === undefined) {
    throw new Error(`no tool ${name}`);
  }
  return found;
}

/** Run a tool against the stand-in; its answer, held to its output schema. */
async function answer(name: string, args: unknown, asked: string[] = []): Promise<JsonObject> {
  const prepared = tool(name).prepare(args);
  if (!prepared.ok) {
    throw new Error(prepared.message);
  }
  const context: ToolContext = { api: fakeApi(asked), today: TODAY };
  const outcome = await runPrepared(prepared.run, context);
  if (!outcome.ok) {
    throw new Error(outcome.message);
  }
  z.parse(tool(name).output, outcome.structured);
  expect(jsonBytes(outcome.structured)).toBeLessThanOrEqual(MCP_RESULT_MAX_BYTES);
  return outcome.structured;
}

/** Run a tool and give the refusal the model would read. */
async function refusal(name: string, args: unknown): Promise<string> {
  const prepared = tool(name).prepare(args);
  if (!prepared.ok) {
    return prepared.message;
  }
  const outcome = await runPrepared(prepared.run, { api: fakeApi(), today: TODAY });
  if (outcome.ok) {
    throw new Error(`${name} answered: ${JSON.stringify(outcome.structured)}`);
  }
  return outcome.message;
}

function list(value: unknown): readonly unknown[] {
  return z.parse(z.array(z.unknown()), value);
}

describe('the tool list', () => {
  it('names every tool once, each with a title, a description, and strict object arguments', () => {
    const names = TOOLS.map((entry) => entry.name);
    expect(new Set(names).size).toBe(names.length);
    for (const entry of TOOLS) {
      expect(entry.name).toMatch(/^[a-z_]+$/u);
      expect({ name: entry.name, titled: entry.title.length > 0 }).toEqual({
        name: entry.name,
        titled: true,
      });
      expect(entry.inputSchema).toMatchObject({ type: 'object', additionalProperties: false });
      expect({ name: entry.name, type: entry.outputSchema['type'] }).toEqual({
        name: entry.name,
        type: 'object',
      });
      expect(JSON.stringify(entry.inputSchema)).not.toContain('$schema');
    }
  });

  it('carries no uuid pattern and no safe-integer bounds, which only cost a model tokens', () => {
    const schemas = JSON.stringify(TOOLS.map((entry) => entry.inputSchema));
    expect(schemas).toContain('"format":"uuid"');
    expect(schemas).not.toContain('"pattern"');
    expect(schemas).not.toContain(String(Number.MAX_SAFE_INTEGER));
  });

  it('finds a tool by name, and no other', () => {
    expect(findTool('search')?.name).toBe('search');
    expect(findTool('drop_tables')).toBeUndefined();
  });

  it('says what the server is in the instructions, naming the deployment', () => {
    const text = serverInstructions('Test Map');
    expect(text).toContain('Read-only access to Test Map');
    expect(text).toContain('`credentials.stored`');
  });
});

describe('arguments', () => {
  it('refuses unknown, missing, and malformed arguments field by field', async () => {
    expect(await refusal('get_client', {})).toContain('client_id');
    expect(await refusal('get_client', { client_id: 'nope' })).toContain('client_id');
    expect(await refusal('list_clients', { extra: 1 })).toMatch(
      /^These arguments were not accepted/u,
    );
    expect(await refusal('list_clients', 'a string')).toContain('arguments:');
  });

  it('passes a refusal of the API on to the model, and a fault on to the server', async () => {
    expect(await refusal('get_device', { device_id: id.missing })).toBe('Node not found');
    const prepared = tool('list_clients').prepare({});
    if (!prepared.ok) {
      throw new Error(prepared.message);
    }
    const broken: ReadApi = { get: async () => await Promise.reject(new Error('down')) };
    await expect(runPrepared(prepared.run, { api: broken, today: TODAY })).rejects.toThrow('down');
  });
});

describe('each tool', () => {
  it('search asks the API with the query and passes the hits on', async () => {
    const asked: string[] = [];
    const found = await answer('search', { query: 'SN-1' }, asked);
    expect(asked).toEqual(['/api/search?q=SN-1']);
    expect(found).toMatchObject({ query: 'SN-1', truncated: false, results: [{ id: id.core }] });
  });

  it('list_clients pages the clients', async () => {
    const first = await answer('list_clients', { limit: 1 });
    expect(first).toMatchObject({ clients: [{ name: 'Harbor Co' }], total: 2 });
    const second = await answer('list_clients', { cursor: first['nextCursor'] });
    expect(second).toMatchObject({ clients: [{ name: 'Inland Co' }], total: 2 });
    expect(second['nextCursor']).toBeUndefined();
  });

  it('get_client, get_property, get_run, get_checklist, get_work_order pass the record on', async () => {
    expect(await answer('get_client', { client_id: id.client })).toMatchObject({
      client: { name: 'Harbor Co' },
    });
    expect(await answer('get_property', { property_id: id.property })).toMatchObject({
      access: { stored: true },
    });
    expect(await answer('get_run', { run_id: id.run })).toMatchObject({ toNodeName: 'AP' });
    expect(await answer('get_checklist', { checklist_id: id.checklist })).toMatchObject({
      checklist: { name: 'Commissioning' },
    });
    expect(await answer('get_work_order', { work_order_id: id.workOrder })).toMatchObject({
      workOrder: { state: 'planned' },
    });
  });

  it('get_room cuts its longest list to fit and says so', async () => {
    const roomResult = await answer('get_room', { room_id: id.room });
    const kept = list(roomResult['items']).length;
    expect(kept).toBeLessThan(400);
    expect(roomResult['truncatedLists']).toEqual({ items: { shown: kept, total: 400 } });
    expect(list(roomResult['drops'])).toHaveLength(1);
  });

  it('get_property_summary sums up counts, completeness, checklists, and work orders', async () => {
    const summary = await answer('get_property_summary', { property_id: id.property });
    expect(summary).toMatchObject({
      accessCodesStored: true,
      holds: { rooms: 2, racks: 1, devices: 5, runs: 1, photos: 3, checklists: 2 },
      completeness: { percent: 60, checks: [{ key: 'contacts', done: 0, total: 1 }] },
      checklists: { total: 2, complete: 1, open: [{ id: id.checklist, stepsDone: 1, steps: 4 }] },
      workOrders: {
        total: 2,
        byState: { planned: 1, in_progress: 0, done: 1, cancelled: 0 },
        open: [{ id: id.workOrder, state: 'planned' }],
      },
    });
  });

  it('get_rack draws the elevation top down, with what the shelf holds', async () => {
    const rackResult = await answer('get_rack', { rack_id: id.rack });
    expect(rackResult['elevation']).toMatchObject({
      rows: 42,
      usedUnits: 4,
      freeUnits: 38,
      unitsPastTop: 0,
      devicesWithoutHeight: 0,
      numberedFrom: 'bottom',
    });
    expect(rackResult['slots']).toMatchObject([
      { position: 'U42', device: { id: id.core }, holds: [] },
      { position: 'U41', device: { id: id.panel } },
      {
        position: 'U40–39',
        units: 2,
        device: { id: id.shelf },
        holds: [{ id: id.modem, name: 'Modem' }],
      },
    ]);
  });

  it('get_device names the device at the far end of each link, and its port count', async () => {
    const device = await answer('get_device', { device_id: id.core });
    expect(device).toMatchObject({
      credentials: { stored: true },
      ports: { count: 8 },
      links: [{ port: 1, to: { deviceId: id.panel, name: 'Panel A', port: 1 }, run: null }],
    });
    const apResult = await answer('get_device', { device_id: id.ap });
    expect(apResult).toMatchObject({ ports: { count: null }, links: [{ run: 'D-01' }] });
  });

  it('refuses a device whose path names no client as a fault', async () => {
    const prepared = tool('get_device').prepare({ device_id: id.orphan });
    if (!prepared.ok) {
      throw new Error(prepared.message);
    }
    await expect(runPrepared(prepared.run, { api: fakeApi(), today: TODAY })).rejects.toThrow(
      'names no client',
    );
  });

  it('trace_port follows the port to the far end, and refuses a port the device lacks', async () => {
    const trace = await answer('trace_port', { device_id: id.core, port: 1 });
    expect(trace['linked']).toBe(true);
    expect(trace['path']).toContain('Core port 1');
    expect(trace['path']).toContain('via D-01');
    const free = await answer('trace_port', { device_id: id.core, port: 2 });
    expect([free['linked'], free['path']]).toEqual([false, '']);
    expect(await refusal('trace_port', { device_id: id.core, port: 9 })).toBe(
      'Core has 8 ports; port 9 does not exist.',
    );
    const apTrace = await answer('trace_port', { device_id: id.ap, port: 3 });
    expect(apTrace['linked']).toBe(false);
  });

  it('list_table reads the server page the cursor falls in, drops color bands, and pages on', async () => {
    const asked: string[] = [];
    const first = await answer('list_table', { table: 'devices', limit: 60 }, asked);
    expect(asked).toEqual(['/api/resources/devices?size=100']);
    expect(list(first['rows'])).toHaveLength(60);
    expect(JSON.stringify(first['rows'])).not.toContain('bands');
    expect(first['columns']).toEqual(
      expect.arrayContaining([expect.objectContaining({ key: 'name' })]),
    );
    const second = await answer(
      'list_table',
      { table: 'devices', cursor: first['nextCursor'] },
      asked,
    );
    expect(list(second['rows'])).toHaveLength(40);
    const third = await answer(
      'list_table',
      { table: 'devices', cursor: second['nextCursor'] },
      asked,
    );
    expect(asked.at(-1)).toBe('/api/resources/devices?page=1&size=100');
    expect(list(third['rows'])).toHaveLength(50);
    expect(third['nextCursor']).toBeUndefined();
  });

  it('list_table passes scope, filters, sort, and archived on, and refuses a column the table lacks', async () => {
    const asked: string[] = [];
    await answer(
      'list_table',
      {
        table: 'devices',
        property_id: id.property,
        filters: { name: 'Device' },
        sort: 'name',
        descending: true,
        include_archived: true,
      },
      asked,
    );
    expect(asked[0]).toContain(`scope=property%3A${id.property}`);
    expect(await refusal('list_table', { table: 'devices', sort: 'color' })).toContain(
      'has no column color. Its columns are: name',
    );
  });

  it('list_vlans and get_vlan, by client or by property', async () => {
    const byClient = await answer('list_vlans', { client_id: id.client });
    expect(list(byClient['vlans'])).toHaveLength(1);
    const byProperty = await answer('list_vlans', { property_id: id.property });
    expect(list(byProperty['vlans'])).toHaveLength(2);
    expect(await refusal('list_vlans', {})).toContain('Give client_id or property_id');
    expect(await refusal('list_vlans', { client_id: id.client, property_id: id.property })).toBe(
      'Give client_id or property_id, not both.',
    );
    const vlanResult = await answer('get_vlan', { vlan_id: id.vlan });
    expect(vlanResult).toMatchObject({
      subnets: [{ family: 'ipv4', used: 1 }],
      addresses: [{ family: 'ipv4', address: '10.0.10.2', name: 'Core' }],
    });
    expect(JSON.stringify(vlanResult['subnets'])).not.toContain('addresses');
  });

  it('list_articles and get_article, a long body in parts that never split a character', async () => {
    expect(await answer('list_articles', { client_id: id.client })).toMatchObject({
      articles: [{ title: 'Rebooting' }],
    });
    expect(await answer('get_article', { article_id: id.article })).toMatchObject({
      article: { body: 'Hold the button.' },
      part: { from: 0, to: 16, of: 16 },
    });
    let body = '';
    let cursor: unknown;
    let parts = 0;
    do {
      const part = await answer('get_article', {
        article_id: id.longArticle,
        ...(cursor === undefined ? {} : { cursor }),
      });
      body += z.parse(z.object({ body: z.string() }), part['article']).body;
      cursor = part['nextCursor'];
      parts += 1;
    } while (cursor !== undefined);
    expect(parts).toBeGreaterThan(1);
    expect(body).toBe(longBody);
    const firstPart = await answer('get_article', { article_id: id.longArticle });
    const past = await refusal('get_article', {
      article_id: id.article,
      cursor: firstPart['nextCursor'],
    });
    expect(past).toContain('past the end');
  });

  it('list_expiring_records counts days left, soonest first, and keeps a window', async () => {
    const all = await answer('list_expiring_records', { client_id: id.client });
    expect(all).toMatchObject({
      records: [
        { name: 'lapsed.example', daysLeft: -12 },
        { name: 'soon.example', daysLeft: 10 },
        { name: 'later.example', daysLeft: 49 },
      ],
      withoutExpiry: 1,
      total: 3,
    });
    const soon = await answer('list_expiring_records', { client_id: id.client, within_days: 30 });
    expect(list(soon['records'])).toHaveLength(2);
  });

  it('get_attention counts each gap, or lists one', async () => {
    const counts = await answer('get_attention', {});
    expect(list(counts['gaps'])).toHaveLength(ATTENTION_GAPS.length);
    expect(counts['gaps']).toEqual(
      expect.arrayContaining([{ gap: 'recordsExpiringSoon', total: 1 }]),
    );
    const listed = await answer('get_attention', { gap: 'recordsExpiringSoon' });
    expect(listed).toMatchObject({
      gap: 'recordsExpiringSoon',
      gapTotal: 1,
      total: 1,
      rows: [{ name: 'harbor.example' }],
    });
  });

  it('list_checklists and list_work_orders page a property’s lists', async () => {
    const lists = await answer('list_checklists', { property_id: id.property, limit: 1 });
    expect(lists).toMatchObject({ checklists: [{ id: id.checklist }], total: 2 });
    expect(lists['nextCursor']).toBeDefined();
    const orders = await answer('list_work_orders', { property_id: id.property });
    expect(orders).toMatchObject({ total: 2 });
  });

  it('refuses a reply that is not an object as a fault', async () => {
    const prepared = tool('get_client').prepare({ client_id: id.client });
    if (!prepared.ok) {
      throw new Error(prepared.message);
    }
    const odd: ReadApi = { get: async () => await Promise.resolve([1, 2]) };
    await expect(runPrepared(prepared.run, { api: odd, today: TODAY })).rejects.toThrow(
      'something other than a JSON object',
    );
  });
});

/** What a call with these arguments would be audited as. */
function target(name: string, args: unknown) {
  const prepared = tool(name).prepare(args);
  if (!prepared.ok) {
    throw new Error(prepared.message);
  }
  return prepared.target;
}

describe('what each call is about, for the audit row', () => {
  it('names the record a call is about, or none', () => {
    expect(target('search', { query: 'core' })).toEqual({ id: null, label: 'for "core"' });
    expect(target('get_device', { device_id: id.core })).toEqual({ id: id.core, label: '' });
    expect(target('trace_port', { device_id: id.core, port: 3 })).toEqual({
      id: id.core,
      label: 'port 3',
    });
    expect(target('list_vlans', { property_id: id.property })).toEqual({
      id: id.property,
      label: 'of a property',
    });
    expect(target('list_articles', { client_id: id.client })).toEqual({
      id: id.client,
      label: 'of a client',
    });
    expect(target('list_vlans', {})).toEqual({ id: null, label: 'of a property' });
    expect(target('list_table', { table: 'runs' })).toEqual({ id: null, label: 'runs' });
    expect(target('get_attention', {})).toEqual({ id: null, label: '' });
    expect(target('get_attention', { gap: 'dangerFlags' })).toEqual({
      id: null,
      label: 'dangerFlags',
    });
    expect(target('list_clients', {})).toEqual({ id: null, label: '' });
  });
});
