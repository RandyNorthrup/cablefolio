// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import {
  COMPLETENESS_CHECK_LABELS,
  completenessEnvelopeSchema,
} from '../../shared/completeness.ts';
import {
  describeConnection,
  describeLinkCable,
  describePhysicalPath,
  indexClient,
  portCapacity,
  tracePath,
  viewConnection,
} from '../../shared/connections.ts';
import {
  MCP_PAGE_SIZE,
  MCP_PAGE_SIZE_MAX,
  MCP_RESULT_MAX_BYTES,
  MILLISECONDS_PER_SECOND,
  SEARCH_RESULT_LIMIT,
  SECONDS_PER_DAY,
} from '../../shared/constants.ts';
import { plural } from '../../shared/plural.ts';
import { rackLayout, rackPositionLabel, layoutNumbering } from '../../shared/rack-layout.ts';
import { articleEnvelopeSchema, articleListSchema } from '../../shared/schemas/article.ts';
import { ATTENTION_GAPS, attentionSchema } from '../../shared/schemas/attention.ts';
import { checklistListSchema } from '../../shared/schemas/checklist.ts';
import { idSchema } from '../../shared/schemas/common.ts';
import { connectionListSchema } from '../../shared/schemas/connection.ts';
import { subnetUsageResponseSchema } from '../../shared/schemas/ip.ts';
import { recordListSchema } from '../../shared/schemas/record.ts';
import {
  buildResourceQuery,
  RESOURCE_TYPES,
  type ResourceScope,
  resourceColumns,
  resourcePageSchema,
  resourceTypeSchema,
} from '../../shared/schemas/resources.ts';
import {
  cascadeCountsSchema,
  clientListSchema,
  clientTreeSchema,
  itemDetailSchema,
  propertyDetailSchema,
  rackDetailSchema,
} from '../../shared/schemas/responses.ts';
import { searchQuerySchema, searchResponseSchema } from '../../shared/schemas/search.ts';
import { vlanEnvelopeSchema, vlanListSchema } from '../../shared/schemas/vlan.ts';
import { workOrderListSchema, WORK_ORDER_STATES } from '../../shared/schemas/work-order.ts';
import {
  encodeCursor,
  fitPage,
  fitRecord,
  isJsonObject,
  jsonBytes,
  type JsonObject,
  pageRequest,
  ToolFailure,
} from './paging.ts';
import type { Item } from '../../shared/schemas/item.ts';
import type { ToolOutcome } from './protocol.ts';

// The MCP server's tools: every one reads, none writes. Each tool is a few GETs
// of the token-reachable REST API made as the caller (the route passes a
// ReadApi that sends them through the Worker's own app with the caller's
// bearer), so a tool sees exactly what the same token sees over REST: a
// client-scoped token only its client, nothing a token is refused (credentials,
// access codes, the vault, share and one-time links), and every read is checked
// and logged by the same middleware. A tool adds only what an AI needs on top:
// paging within MCP_RESULT_MAX_BYTES, the rack drawn as an elevation, a
// device's links named, a port traced, a property summed up.
//
// No tool returns a secret's value. Where a secret exists the REST reply says
// so and no more (`credentials.stored` on a device, `access.stored` on a
// property), and the vault, device credentials, and access codes have no
// token-reachable read at all.

/** How a tool reads the API: a GET of a token-reachable route, as the caller. */
export interface ReadApi {
  /** The route's JSON; a refusal the model can act on (404, 403, 429) throws a ToolFailure. */
  get(path: string): Promise<unknown>;
}

/** What a tool call runs with besides its arguments. */
export interface ToolContext {
  readonly api: ReadApi;
  /** Today in UTC, 'YYYY-MM-DD', for days left until an expiry. */
  readonly today: string;
}

/** What a call is about, for its audit row: the record it names, if any, and a few words. */
export interface ToolTarget {
  readonly id: string | null;
  readonly label: string;
}

/** A call whose arguments parsed, ready to run; or why they did not. */
export type PreparedCall =
  | {
      readonly ok: true;
      readonly target: ToolTarget;
      readonly run: (context: ToolContext) => Promise<JsonObject>;
    }
  | { readonly ok: false; readonly message: string };

/** One tool as the protocol lists it, with its schemas already JSON Schema. */
export interface Tool {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly inputSchema: JsonObject;
  readonly outputSchema: JsonObject;
  /** The output schema itself, so a test can hold every answer to it. */
  readonly output: z.ZodMiniType;
  readonly prepare: (args: unknown) => PreparedCall;
}

interface ToolSpec<Input> {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly input: z.ZodMiniType<Input>;
  readonly output: z.ZodMiniType;
  readonly target: (input: Input) => ToolTarget;
  readonly run: (input: Input, context: ToolContext) => Promise<JsonObject>;
}

/**
 * A JSON Schema without what says nothing to a model but costs it tokens on
 * every turn: the regular expression beside `format: "uuid"`, and the
 * safe-integer bounds Zod writes on every integer.
 */
function compact(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((entry) => compact(entry));
  }
  if (!isJsonObject(value)) {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value)
      .filter(
        ([key, entry]) =>
          !(key === 'pattern' && value['format'] === 'uuid') &&
          !(key === 'minimum' && entry === Number.MIN_SAFE_INTEGER) &&
          !(key === 'maximum' && entry === Number.MAX_SAFE_INTEGER),
      )
      .map(([key, entry]) => [key, compact(entry)]),
  );
}

/** A Zod schema as the JSON Schema a tool definition carries (2020-12, the default dialect, unnamed). */
function jsonSchemaOf(schema: z.ZodMiniType): JsonObject {
  const { $schema: _dialect, ...json } = z.toJSONSchema(schema, {
    io: 'input',
    unrepresentable: 'any',
  });
  return Object.fromEntries(Object.entries(json).map(([key, entry]) => [key, compact(entry)]));
}

/** "client_id: Invalid UUID; limit: Too big": a refused argument list, field by field. */
function describeIssues(error: z.core.$ZodError): string {
  const issues = error.issues.map(
    (issue) => `${issue.path.length === 0 ? 'arguments' : issue.path.join('.')}: ${issue.message}`,
  );
  return `These arguments were not accepted — ${issues.join('; ')}.`;
}

function defineTool<Input>(spec: ToolSpec<Input>): Tool {
  return {
    name: spec.name,
    title: spec.title,
    description: spec.description,
    inputSchema: jsonSchemaOf(spec.input),
    outputSchema: jsonSchemaOf(spec.output),
    output: spec.output,
    prepare(args) {
      const parsed = z.safeParse(spec.input, args);
      if (!parsed.success) {
        return { ok: false, message: describeIssues(parsed.error) };
      }
      const input = parsed.data;
      return {
        ok: true,
        target: spec.target(input),
        run: async (context) => fitRecord(await spec.run(input, context)),
      };
    },
  };
}

// --- Reading the API -------------------------------------------------------

/** `/api/<segments…>`, each segment escaped (the ids are UUIDs already; this is belt and braces). */
function apiPath(...segments: readonly string[]): string {
  return `/api/${segments.map((segment) => encodeURIComponent(segment)).join('/')}`;
}

/** A route's reply parsed with the shared schema it is built from. */
async function read<T>(api: ReadApi, path: string, schema: z.ZodMiniType<T>): Promise<T> {
  return z.parse(schema, await api.get(path));
}

/** A route's reply passed on as it is: a JSON object, or a fault in the API. */
async function readObject(api: ReadApi, path: string): Promise<JsonObject> {
  const value = await api.get(path);
  if (!isJsonObject(value)) {
    throw new TypeError(`GET ${path} answered something other than a JSON object`);
  }
  return value;
}

// --- Argument and result vocabulary ---------------------------------------

const idOf = (what: string) =>
  idSchema.check(z.describe(`The ${what}'s id (a UUID from an earlier result).`));

const pageFields = {
  cursor: z.optional(
    z
      .string()
      .check(
        z.describe(
          'The `nextCursor` of the previous page, to continue the list; leave out for the first page.',
        ),
      ),
  ),
  limit: z.optional(
    z
      .int()
      .check(
        z.minimum(1),
        z.maximum(MCP_PAGE_SIZE_MAX),
        z.describe(
          `How many rows at most (default ${String(MCP_PAGE_SIZE)}). A page may hold fewer to stay within the size limit; follow \`nextCursor\` for the rest.`,
        ),
      ),
  ),
};

const scopeFields = {
  client_id: z.optional(idOf('client')),
  property_id: z.optional(idOf('property')),
};

/** A record of the API's own shape, described in words; its fields are the API reference's. */
const record = (description: string) => z.looseObject({}).check(z.describe(description));
const records = (description: string) => z.array(z.looseObject({})).check(z.describe(description));
const pathOutput = records(
  'Where it sits: each step from the client down, with type, id, and name.',
);
const pagedOutput = {
  total: z.int().check(z.describe('How many rows the whole list holds.')),
  nextCursor: z.optional(
    z
      .string()
      .check(z.describe('Pass back as `cursor` for the next page; absent on the last page.')),
  ),
};
const truncatedOutput = {
  truncatedLists: z.optional(
    record(
      'Present only when a list was cut short to fit the size limit: each list named, with how many of how many it kept.',
    ),
  ),
};

/** The one scope a call names: a client or a property, never both, never neither. */
function oneScope(input: {
  readonly client_id?: string | undefined;
  readonly property_id?: string | undefined;
}): ResourceScope {
  if (input.client_id !== undefined && input.property_id !== undefined) {
    throw new ToolFailure('Give client_id or property_id, not both.');
  }
  if (input.client_id !== undefined) {
    return { type: 'client', id: input.client_id };
  }
  if (input.property_id !== undefined) {
    return { type: 'property', id: input.property_id };
  }
  throw new ToolFailure('Give client_id or property_id: the client or the property to list.');
}

/** The REST group a scope's routes sit under. */
const SCOPE_GROUP = { client: 'clients', property: 'properties' } as const;

function scopeTarget(input: {
  readonly client_id?: string | undefined;
  readonly property_id?: string | undefined;
}): ToolTarget {
  const id = input.client_id ?? input.property_id ?? null;
  return { id, label: input.client_id === undefined ? 'of a property' : 'of a client' };
}

const byId = (id: string, label: string): ToolTarget => ({ id, label });

/** A device as a line of an elevation or a shelf: enough to name it and open it. */
function deviceBrief(item: Item): JsonObject {
  return {
    id: item.id,
    name: item.name,
    type: item.type,
    make: item.make,
    model: item.model,
    ipAddress: item.ipAddress,
    status: item.status,
  };
}

const MILLISECONDS_PER_DAY = SECONDS_PER_DAY * MILLISECONDS_PER_SECOND;

/** Whole days from `from` to `to`, both 'YYYY-MM-DD'; negative once `to` has passed. */
function daysBetween(from: string, to: string): number {
  return Math.round(
    (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / MILLISECONDS_PER_DAY,
  );
}

/** The client a device's path starts at; every node's path begins with its client. */
function clientOfPath(path: readonly { readonly type: string; readonly id: string }[]): string {
  const client = path.find((step) => step.type === 'client');
  if (client === undefined) {
    throw new TypeError('A device path that names no client');
  }
  return client.id;
}

/** A client's tree indexed for the link rules, and its links. */
async function clientLinks(api: ReadApi, clientId: string) {
  const [tree, list] = await Promise.all([
    read(api, apiPath('clients', clientId, 'tree'), clientTreeSchema),
    read(api, apiPath('clients', clientId, 'connections'), connectionListSchema),
  ]);
  return { index: indexClient(tree), connections: list.connections };
}

// --- The tools ---------------------------------------------------------------

const search = defineTool({
  name: 'search',
  title: 'Search everything',
  description: `Find clients, properties, rooms, racks, devices, and cable runs by any text they carry: names, short IDs, addresses, serial numbers, IP addresses, MAC addresses (any separator), cable IDs, port labels, details, and notes. Answers up to ${String(SEARCH_RESULT_LIMIT)} hits, each with its type and id, what matched, and the path from the client down to it; \`truncated\` is true when more matched, so narrow the query. Use this first whenever the user names or describes something.`,
  input: z.strictObject({
    query: searchQuerySchema.check(z.describe('The text to find, 2 to 80 characters.')),
  }),
  output: z.object({
    query: z.string(),
    results: records('The hits: type, id, name, what matched, and the path down to it.'),
    truncated: z.boolean().check(z.describe('True when more matched than were returned.')),
  }),
  target: (input) => ({ id: null, label: `for "${input.query}"` }),
  run: async (input, { api }) => {
    const reply = await read(
      api,
      `${apiPath('search')}?${new URLSearchParams({ q: input.query }).toString()}`,
      searchResponseSchema,
    );
    return { query: input.query, results: reply.results, truncated: reply.truncated };
  },
});

const listClients = defineTool({
  name: 'list_clients',
  title: 'List clients',
  description:
    'List the clients: the companies or households whose sites are documented, each with how many properties, rooms, devices, and cable runs it holds. A token limited to one client sees only that one. Paged.',
  input: z.strictObject({ ...pageFields }),
  output: z.object({
    clients: records('One client each, with a `summary` of what it holds.'),
    ...pagedOutput,
  }),
  target: () => ({ id: null, label: '' }),
  run: async (input, { api }) => {
    const page = pageRequest(input.cursor, input.limit);
    const { clients } = await read(api, apiPath('clients'), clientListSchema);
    return fitPage(clients.slice(page.offset), clients.length, page, (shown) => ({
      clients: shown,
    }));
  },
});

const getClient = defineTool({
  name: 'get_client',
  title: 'Get a client',
  description:
    'Get one client: its details and its properties (sites) with their addresses. Then get_property opens a site; list_table with this client_id lists every device, run, rack, or port under it; list_vlans, list_articles, and list_expiring_records take it too.',
  input: z.strictObject({ client_id: idOf('client') }),
  output: z.object({
    client: record('The client: name, short ID, notes, and dates.'),
    properties: records('Its properties, each with its address.'),
    path: pathOutput,
    ...truncatedOutput,
  }),
  target: (input) => byId(input.client_id, ''),
  run: async (input, { api }) => await readObject(api, apiPath('clients', input.client_id)),
});

const getProperty = defineTool({
  name: 'get_property',
  title: 'Get a property',
  description:
    'Get one property (a site: a building, an office, a home): its address, kind, and access facts, and its top-level rooms. `access.stored` says whether sealed access codes exist for it; the codes themselves are never returned. Then get_room opens a room, get_property_summary sums the site up, and list_checklists and list_work_orders take this property_id.',
  input: z.strictObject({ property_id: idOf('property') }),
  output: z.object({
    property: record('The property: name, short ID, address, kind, access facts, and notes.'),
    rooms: records('Its top-level rooms.'),
    path: pathOutput,
    access: record(
      'Whether sealed access codes are stored (`stored`) and when they changed; never the codes.',
    ),
    ...truncatedOutput,
  }),
  target: (input) => byId(input.property_id, ''),
  run: async (input, { api }) => await readObject(api, apiPath('properties', input.property_id)),
});

const getPropertySummary = defineTool({
  name: 'get_property_summary',
  title: 'Summarize a property',
  description:
    'Sum one property up the way its report opens: how many rooms, racks, devices, cable runs, photos, and checklists it holds; how complete its documentation is, check by check (contacts, access codes, photos, IPs and MACs, runs tested, rooms on a floor plan) with the first records missing each; and its checklists and work orders with their progress. Use it for "give me an overview of this site".',
  input: z.strictObject({ property_id: idOf('property') }),
  output: z.object({
    property: record('The property: name, short ID, address, and kind.'),
    path: pathOutput,
    accessCodesStored: z
      .boolean()
      .check(z.describe('Whether sealed access codes exist; never the codes.')),
    holds: record('How many rooms, racks, devices, runs, photos, and checklists it holds.'),
    completeness: record(
      '`percent` documented, and each check with done, total, and the first missing records.',
    ),
    checklists: record(
      'How many there are and how many are complete, and the open ones with their progress.',
    ),
    workOrders: record('How many there are in each state, and the ones not done or canceled.'),
    ...truncatedOutput,
  }),
  target: (input) => byId(input.property_id, ''),
  run: async (input, { api }) => {
    const id = input.property_id;
    const detail = await read(api, apiPath('properties', id), propertyDetailSchema);
    const [counts, { completeness }, { checklists }, { workOrders }] = await Promise.all([
      read(api, apiPath('properties', id, 'counts'), cascadeCountsSchema),
      read(api, apiPath('properties', id, 'completeness'), completenessEnvelopeSchema),
      read(api, apiPath('properties', id, 'checklists'), checklistListSchema),
      read(api, apiPath('properties', id, 'work-orders'), workOrderListSchema),
    ]);
    const openChecklists = checklists.filter((checklist) => checklist.completedAt === null);
    const openOrders = workOrders.filter(
      (order) => order.state === 'planned' || order.state === 'in_progress',
    );
    return {
      property: detail.property,
      path: detail.path,
      accessCodesStored: detail.access.stored,
      holds: {
        rooms: counts.rooms,
        racks: counts.racks,
        devices: counts.items,
        runs: counts.drops,
        photos: counts.photos,
        checklists: counts.checklists,
      },
      completeness: {
        percent: completeness.percent,
        checks: completeness.checks.map((check) => ({
          key: check.key,
          label: COMPLETENESS_CHECK_LABELS[check.key],
          done: check.done,
          total: check.total,
          missing: check.missing,
        })),
      },
      checklists: {
        total: checklists.length,
        complete: checklists.length - openChecklists.length,
        open: openChecklists.map((checklist) => ({
          id: checklist.id,
          name: checklist.name,
          stepsDone: checklist.done,
          steps: checklist.total,
        })),
      },
      workOrders: {
        total: workOrders.length,
        byState: Object.fromEntries(
          WORK_ORDER_STATES.map((state) => [
            state,
            workOrders.filter((order) => order.state === state).length,
          ]),
        ),
        open: openOrders.map((order) => ({
          id: order.id,
          title: order.title,
          state: order.state,
          scheduledOn: order.scheduledOn,
          assignee: order.assignee,
          linesDone: order.done,
          lines: order.total,
        })),
      },
    };
  },
});

const getRoom = defineTool({
  name: 'get_room',
  title: 'Get a room',
  description:
    'Get one room (a closet, an office, a floor, nested as deep as the building is) with what it holds: its sub-rooms, its racks, the devices outside racks, and the cable runs that start or end in it. Long lists are cut short to fit and say so in `truncatedLists`; list_table with the property_id lists every row.',
  input: z.strictObject({ room_id: idOf('room') }),
  output: z.object({
    room: record('The room: name, short ID, kind, and notes.'),
    rooms: records('Its sub-rooms.'),
    racks: records('Its racks.'),
    items: records('The devices placed in the room itself (not in a rack).'),
    drops: records('The cable runs that start or end here.'),
    path: pathOutput,
    ...truncatedOutput,
  }),
  target: (input) => byId(input.room_id, ''),
  run: async (input, { api }) => await readObject(api, apiPath('rooms', input.room_id)),
});

const getRack = defineTool({
  name: 'get_rack',
  title: 'Get a rack and its elevation',
  description:
    'Get one rack with its elevation: every mounted device from the top down with the rack units it takes (numbered as the rack is labeled), its face (front or back) and whether it is full depth, what each shelf or drawer holds, units used and free, and the reserved unit ranges. Then get_device opens a device.',
  input: z.strictObject({ rack_id: idOf('rack') }),
  output: z.object({
    rack: record('The rack: name, short ID, height in units, and which end its units count from.'),
    path: pathOutput,
    elevation: record(
      'Rows drawn, units used and free, units past the top, and devices with no height set.',
    ),
    slots: records(
      'Each mounted device from the top: position ("U42–41"), units, face, full depth, the device, and what it holds.',
    ),
    reservations: records('Unit ranges held for something not yet installed.'),
    ...truncatedOutput,
  }),
  target: (input) => byId(input.rack_id, ''),
  run: async (input, { api }) => {
    const detail = await read(api, apiPath('racks', input.rack_id), rackDetailSchema);
    const layout = rackLayout(detail.rack.units, detail.items);
    const numbering = layoutNumbering(layout, detail.rack.numbering);
    return {
      rack: detail.rack,
      path: detail.path,
      elevation: {
        rows: layout.rows,
        usedUnits: layout.used,
        freeUnits: layout.free,
        unitsPastTop: layout.overflow,
        devicesWithoutHeight: layout.unsized,
        numberedFrom: detail.rack.numbering,
      },
      slots: layout.slots.map((slot) => ({
        position: rackPositionLabel(slot.position, numbering),
        units: slot.units,
        face: slot.item.face,
        fullDepth: slot.item.fullDepth,
        device: deviceBrief(slot.item),
        holds: slot.contents.map((item) => deviceBrief(item)),
      })),
      reservations: detail.reservations,
    };
  },
});

const getDevice = defineTool({
  name: 'get_device',
  title: 'Get a device with its ports and links',
  description:
    'Get one device (a switch, router, firewall, patch panel, access point, camera, server, …): make, model, serial, IP and MAC addresses, firmware, status, warranty and support dates, its ports and their settings (in `item.details`), and every link from its ports with the device and port at the other end. `credentials.stored` says whether a login is kept for it; the login itself is never returned. trace_port follows one port through the patch panels to the far end.',
  input: z.strictObject({ device_id: idOf('device') }),
  output: z.object({
    item: record('The device and its details, ports included.'),
    path: pathOutput,
    credentials: record(
      'Whether a login is stored (`stored`) and when it changed; never the login.',
    ),
    ports: record(
      '`count`: how many ports it has, or null when the type has none or none is recorded.',
    ),
    links: records(
      'Each link: its port here, the device and port at the other end, a one-line summary, the cable, and its status.',
    ),
    ...truncatedOutput,
  }),
  target: (input) => byId(input.device_id, ''),
  run: async (input, { api }) => {
    const id = input.device_id;
    const detail = await read(api, apiPath('items', id), itemDetailSchema);
    const { index, connections } = await clientLinks(api, clientOfPath(detail.path));
    const links = connections
      .filter((link) => link.a.itemId === id || link.b.itemId === id)
      .map((link) => {
        const view = viewConnection(index, link, id);
        return {
          id: view.id,
          port: view.localPort,
          to: {
            deviceId: view.otherId,
            name: view.otherName,
            port: view.otherPort,
            place: view.otherPlace,
          },
          summary: describeConnection(view),
          cable: describeLinkCable(view),
          status: view.status,
          run: view.dropLabel,
        };
      });
    return {
      item: detail.item,
      path: detail.path,
      credentials: detail.credentials,
      ports: { count: portCapacity(detail.item) },
      links,
    };
  },
});

const tracePort = defineTool({
  name: 'trace_port',
  title: 'Trace a port end to end',
  description:
    'Follow one port of a device through every patch panel, cable run, and media converter to whatever is at the far end, as a technician traces a cable: "Core port 3 → Panel A port 12 → via D-01 → Panel B port 12 → Reception AP". Give the device id and the port number.',
  input: z.strictObject({
    device_id: idOf('device'),
    port: z.int().check(z.minimum(1), z.describe('The port number on that device, from 1.')),
  }),
  output: z.object({
    device: record('The device traced from: id and name.'),
    port: z.int(),
    linked: z.boolean().check(z.describe('False when nothing is linked on the port.')),
    path: z.string().check(z.describe('The whole path as one line; empty when nothing is linked.')),
    hops: records('Each hop in order: device, side, port, run, and room.'),
  }),
  target: (input) => byId(input.device_id, `port ${String(input.port)}`),
  run: async (input, { api }) => {
    const id = input.device_id;
    const detail = await read(api, apiPath('items', id), itemDetailSchema);
    const capacity = portCapacity(detail.item);
    if (capacity !== null && input.port > capacity) {
      throw new ToolFailure(
        `${detail.item.name} has ${plural(capacity, 'port', 'ports')}; port ${String(input.port)} does not exist.`,
      );
    }
    const { index, connections } = await clientLinks(api, clientOfPath(detail.path));
    const hops = tracePath(index, connections, id, input.port);
    return {
      device: { id, name: detail.item.name },
      port: input.port,
      linked: hops.length > 1,
      path: describePhysicalPath(hops),
      hops,
    };
  },
});

const getRun = defineTool({
  name: 'get_run',
  title: 'Get a cable run with its tests',
  description:
    'Get one cable run: its label and cable ID, cable type, color, and length, both ends (the rooms, devices, and ports it lands on), its tester readings newest first with pass or fail and the measured values, and the pathways it threads.',
  input: z.strictObject({ run_id: idOf('cable run') }),
  output: z.object({
    drop: record('The run: label, cable ID, cable type, length, and both ends.'),
    fromNodeName: z.nullable(z.string()),
    toNodeName: z.nullable(z.string()),
    path: pathOutput,
    readings: records('Tester readings, newest first: result, tester, date, and measurements.'),
    pathways: records('The conduits, trays, and sleeves it runs through.'),
    ...truncatedOutput,
  }),
  target: (input) => byId(input.run_id, ''),
  run: async (input, { api }) => await readObject(api, apiPath('drops', input.run_id)),
});

/** Every table's column keys, for the list_table description. */
const TABLE_COLUMNS = RESOURCE_TYPES.map(
  (type) =>
    `${type}: ${resourceColumns(type)
      .map((column) => column.key)
      .join(', ')}`,
).join('; ');

/** The keys a table takes, as a sentence for a refusal. */
function columnKeys(table: (typeof RESOURCE_TYPES)[number]): string {
  return resourceColumns(table)
    .map((column) => column.key)
    .join(', ');
}

const listTable = defineTool({
  name: 'list_table',
  title: 'List records as a table',
  description: `List any kind of record across the estate as table rows, as the app's Resources page does: ${RESOURCE_TYPES.join(', ')}. Narrow with client_id or property_id, and with \`filters\` (column key → text the cell must contain, any case); sort by a column. Each row has \`id\` (the record's id for the get_ tools; a port row's \`nodeId\` is its device), \`cells\` keyed by column, and \`links\` to related records. Columns by table — ${TABLE_COLUMNS}. Paged.`,
  input: z.strictObject({
    table: resourceTypeSchema.check(z.describe('Which kind of record to list.')),
    ...scopeFields,
    filters: z.optional(
      z
        .record(z.string(), z.string())
        .check(z.describe('Column key → text the cell must contain (case-insensitive).')),
    ),
    sort: z.optional(z.string().check(z.describe('A column key to sort by.'))),
    descending: z.optional(z.boolean().check(z.describe('Sort high to low (Z to A).'))),
    include_archived: z.optional(
      z
        .boolean()
        .check(z.describe('Also list archived clients and properties and what is under them.')),
    ),
    ...pageFields,
  }),
  output: z.object({
    table: z.string(),
    columns: records('The columns: key and heading.'),
    rows: records('The rows: id, cells by column key, and links to related records.'),
    ...pagedOutput,
  }),
  target: (input) => ({
    id: input.client_id ?? input.property_id ?? null,
    label: input.table,
  }),
  run: async (input, { api }) => {
    const known = new Set(resourceColumns(input.table).map((column) => column.key));
    const unknown = [
      ...Object.keys(input.filters ?? {}),
      ...(input.sort === undefined ? [] : [input.sort]),
    ].filter((key) => !known.has(key));
    if (unknown.length > 0) {
      throw new ToolFailure(
        `The ${input.table} table has no column ${unknown.join(', ')}. Its columns are: ${columnKeys(input.table)}.`,
      );
    }
    const scope =
      input.client_id === undefined && input.property_id === undefined ? null : oneScope(input);
    const page = pageRequest(input.cursor, input.limit);
    const serverPage = Math.floor(page.offset / MCP_PAGE_SIZE_MAX);
    const query = buildResourceQuery({
      scope,
      sort: input.sort ?? null,
      dir: input.descending === true ? 'desc' : 'asc',
      filters: input.filters ?? {},
      archived: input.include_archived === true,
      page: serverPage,
      pageSize: MCP_PAGE_SIZE_MAX,
    });
    const reply = await read(
      api,
      `${apiPath('resources', input.table)}?${query}`,
      resourcePageSchema,
    );
    const rows = reply.rows
      .slice(page.offset - serverPage * MCP_PAGE_SIZE_MAX)
      .map(({ bands: _bands, ...row }) => row);
    return fitPage(rows, reply.total, page, (shown) => ({
      table: input.table,
      columns: resourceColumns(input.table).map((column) => ({
        key: column.key,
        label: column.label,
      })),
      rows: shown,
    }));
  },
});

const listVlans = defineTool({
  name: 'list_vlans',
  title: 'List VLANs and subnets',
  description:
    "List the VLANs of a client or of a property: tag, name, IPv4 and IPv6 subnet and gateway, DHCP range, purpose, and notes. A property's list holds its own VLANs and the ones its client shares. Give client_id or property_id. get_vlan shows how a VLAN's addresses are used. Paged.",
  input: z.strictObject({ ...scopeFields, ...pageFields }),
  output: z.object({ vlans: records('One VLAN each.'), ...pagedOutput }),
  target: scopeTarget,
  run: async (input, { api }) => {
    const scope = oneScope(input);
    const page = pageRequest(input.cursor, input.limit);
    const { vlans } = await read(
      api,
      apiPath(SCOPE_GROUP[scope.type], scope.id, 'vlans'),
      vlanListSchema,
    );
    return fitPage(vlans.slice(page.offset), vlans.length, page, (shown) => ({ vlans: shown }));
  },
});

const getVlan = defineTool({
  name: 'get_vlan',
  title: 'Get a VLAN and its address use',
  description:
    'Get one VLAN with its subnets and how their addresses are used: each address held by a device, the gateway, or a reservation, whether it falls in the DHCP range, clashes, devices recorded on this VLAN with an address outside its subnets, and the IP reservations.',
  input: z.strictObject({ vlan_id: idOf('VLAN') }),
  output: z.object({
    vlan: record('The VLAN: tag, name, subnets, gateways, DHCP range, purpose.'),
    subnets: records('Each address family: subnet, usable and used counts, DHCP range size.'),
    addresses: records(
      'Each address in use: family, address, what holds it, in the DHCP range or not, clashes.',
    ),
    outOfSubnet: records('Addresses recorded on this VLAN that none of its subnets holds.'),
    reservations: records('The IP reservations.'),
    ...truncatedOutput,
  }),
  target: (input) => byId(input.vlan_id, ''),
  run: async (input, { api }) => {
    const { vlan } = await read(api, apiPath('vlans', input.vlan_id), vlanEnvelopeSchema);
    const { usage, reservations } = await read(
      api,
      apiPath('vlans', input.vlan_id, 'addresses'),
      subnetUsageResponseSchema,
    );
    return {
      vlan,
      subnets: usage.spaces.map(({ addresses: _addresses, ...space }) => space),
      addresses: usage.spaces.flatMap((space) =>
        space.addresses.map((address) => ({ family: space.family, ...address })),
      ),
      outOfSubnet: usage.outOfSubnet,
      reservations,
    };
  },
});

const listArticles = defineTool({
  name: 'list_articles',
  title: 'List knowledge-base articles',
  description:
    'List the knowledge-base articles (runbooks, how-tos, site notes) filed under a client or a property: title, folder, template, review-by date, and whether it is a draft. Bodies are not included; get_article reads one. Give client_id or property_id. Paged.',
  input: z.strictObject({ ...scopeFields, ...pageFields }),
  output: z.object({ articles: records('One article each, without its body.'), ...pagedOutput }),
  target: scopeTarget,
  run: async (input, { api }) => {
    const scope = oneScope(input);
    const page = pageRequest(input.cursor, input.limit);
    const { articles } = await read(
      api,
      apiPath(SCOPE_GROUP[scope.type], scope.id, 'articles'),
      articleListSchema,
    );
    return fitPage(articles.slice(page.offset), articles.length, page, (shown) => ({
      articles: shown,
    }));
  },
});

const GRAPHEMES = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

const ARTICLE_TOO_LARGE =
  "This article's details alone are larger than a tool result may be; open it in the app.";

const getArticle = defineTool({
  name: 'get_article',
  title: 'Read an article',
  description:
    'Read one knowledge-base article: its title, folder, review-by date, and Markdown body. A long article comes in parts: `part` says which characters this is of how many, and `nextCursor`, passed back as `cursor`, reads the next part.',
  input: z.strictObject({ article_id: idOf('article'), cursor: pageFields.cursor }),
  output: z.object({
    article: record('The article, with `body` holding this part of its Markdown.'),
    part: record(
      '`from` and `to` (characters of the body this part holds) and `of` (the whole length).',
    ),
    nextCursor: pagedOutput.nextCursor,
  }),
  target: (input) => byId(input.article_id, ''),
  run: async (input, { api }) => {
    const { article } = await read(
      api,
      apiPath('articles', input.article_id),
      articleEnvelopeSchema,
    );
    // Counted in characters as a reader sees them (grapheme clusters), so a
    // part never ends inside a letter, an accent, or an emoji.
    const characters = [...GRAPHEMES.segment(article.body)].map((piece) => piece.segment);
    const { offset } = pageRequest(input.cursor);
    if (offset > characters.length) {
      throw new ToolFailure(
        'That cursor points past the end of this article (it may have been edited). Read it again without `cursor`.',
      );
    }
    let length = characters.length - offset;
    for (;;) {
      const end = offset + length;
      const result: JsonObject = {
        article: { ...article, body: characters.slice(offset, end).join('') },
        part: { from: offset, to: end, of: characters.length },
        ...(end < characters.length
          ? { nextCursor: encodeCursor({ offset: end, limit: MCP_PAGE_SIZE }) }
          : {}),
      };
      if (jsonBytes(result) <= MCP_RESULT_MAX_BYTES) {
        return result;
      }
      if (length <= 1) {
        throw new ToolFailure(ARTICLE_TOO_LARGE);
      }
      length = Math.ceil(length / 2);
    }
  },
});

const listExpiringRecords = defineTool({
  name: 'list_expiring_records',
  title: 'List expiring records',
  description:
    'List the records a client keeps that expire — SSL certificates, domains, software licenses, support contracts, warranties, DNS zones — soonest first, each with `daysLeft` (negative once expired). `within_days` keeps those expiring within that many days, already expired ones included. Give client_id or property_id. Paged.',
  input: z.strictObject({
    ...scopeFields,
    within_days: z.optional(
      z
        .int()
        .check(
          z.minimum(0),
          z.describe(
            'Keep only records expiring within this many days from today, expired ones included.',
          ),
        ),
    ),
    ...pageFields,
  }),
  output: z.object({
    records: records(
      'One record each: kind, name, identifier, expiry date, days left, and renewal notes.',
    ),
    withoutExpiry: z.int().check(z.describe('Records with no expiry date recorded, not listed.')),
    ...pagedOutput,
  }),
  target: scopeTarget,
  run: async (input, { api, today }) => {
    const scope = oneScope(input);
    const page = pageRequest(input.cursor, input.limit);
    const { records: all } = await read(
      api,
      apiPath(SCOPE_GROUP[scope.type], scope.id, 'records'),
      recordListSchema,
    );
    const dated = all
      .filter((entry) => entry.expiresOn !== '')
      .map((entry) => ({ ...entry, daysLeft: daysBetween(today, entry.expiresOn) }));
    const kept = dated
      .filter((entry) => input.within_days === undefined || entry.daysLeft <= input.within_days)
      .toSorted((first, second) => first.daysLeft - second.daysLeft);
    return fitPage(kept.slice(page.offset), kept.length, page, (shown) => ({
      records: shown,
      withoutExpiry: all.length - dated.length,
    }));
  },
});

const getAttention = defineTool({
  name: 'get_attention',
  title: 'What needs attention',
  description: `The dashboard's "Needs attention" list across every client the token reaches. Without \`gap\` it answers how many records each gap holds; with \`gap\` it lists them, each with the path to where it sits (the first 100 by name of each gap). The gaps: devicesWithoutIp, warrantyEndingSoon (ending or ended), pastSupportEnd, dropsWithoutFarEnd, dropsWithoutLength, propertiesWithoutAddress, propertiesUnplaced, dropsNeverTested, dropsFailedTest, dropsMarginalTest, duplicateIps, devicesOutOfSubnet, portsOnUnknownVlans, recordsExpiringSoon, recordsExpired, portsFree, portsLandedNotLinked, portsNeverUsed, runsOverLength, pathwaysOverCapacity, openDeficiencies, dangerFlags, devicesNotVerified, powerOverCapacity, articlesReviewOverdue. Paged.`,
  input: z.strictObject({
    gap: z.optional(
      z.enum(ATTENTION_GAPS).check(z.describe('Which gap to list; leave out for the counts.')),
    ),
    ...pageFields,
  }),
  output: z.object({
    gaps: z.optional(records('Without `gap`: each gap and how many records it holds.')),
    gap: z.optional(z.string()),
    gapTotal: z.optional(z.int().check(z.describe('How many records the gap holds in all.'))),
    rows: z.optional(records('With `gap`: type, id, name, what it is, and the path to it.')),
    total: z.optional(
      z.int().check(z.describe('How many of the gap are listed (at most the first 100).')),
    ),
    nextCursor: pagedOutput.nextCursor,
  }),
  target: (input) => ({ id: null, label: input.gap ?? '' }),
  run: async (input, { api }) => {
    const attention = await read(api, apiPath('attention'), attentionSchema);
    if (input.gap === undefined) {
      return { gaps: ATTENTION_GAPS.map((gap) => ({ gap, total: attention[gap].total })) };
    }
    const { gap } = input;
    const list = attention[gap];
    const page = pageRequest(input.cursor, input.limit);
    return fitPage(list.rows.slice(page.offset), list.rows.length, page, (shown) => ({
      gap,
      gapTotal: list.total,
      rows: shown,
    }));
  },
});

const listChecklists = defineTool({
  name: 'list_checklists',
  title: 'List checklists',
  description:
    "List a property's checklists (commissioning, site survey, handover, …), oldest first, each with how many steps are done of how many, when it was completed, and when the customer signed it off. get_checklist reads its steps. Paged.",
  input: z.strictObject({ property_id: idOf('property'), ...pageFields }),
  output: z.object({
    checklists: records('One checklist each, with its progress.'),
    ...pagedOutput,
  }),
  target: (input) => byId(input.property_id, 'of a property'),
  run: async (input, { api }) => {
    const page = pageRequest(input.cursor, input.limit);
    const { checklists } = await read(
      api,
      apiPath('properties', input.property_id, 'checklists'),
      checklistListSchema,
    );
    return fitPage(checklists.slice(page.offset), checklists.length, page, (shown) => ({
      checklists: shown,
    }));
  },
});

const getChecklist = defineTool({
  name: 'get_checklist',
  title: 'Get a checklist',
  description:
    'Get one checklist with its steps in order (done, not applicable, who did each and when, notes, answers) and its customer sign-offs.',
  input: z.strictObject({ checklist_id: idOf('checklist') }),
  output: z.object({
    checklist: record(
      'The checklist: name, the template it came from, who made it, when it was completed.',
    ),
    items: records('Its steps in order.'),
    signoffs: records('Its customer sign-offs, the standing one first.'),
    path: pathOutput,
    ...truncatedOutput,
  }),
  target: (input) => byId(input.checklist_id, ''),
  run: async (input, { api }) => await readObject(api, apiPath('checklists', input.checklist_id)),
});

const listWorkOrders = defineTool({
  name: 'list_work_orders',
  title: 'List work orders',
  description:
    "List a property's work orders: title, state (planned, in progress, done, canceled), scheduled date, assignee, and how many lines are done. get_work_order reads one. Paged.",
  input: z.strictObject({ property_id: idOf('property'), ...pageFields }),
  output: z.object({
    workOrders: records('One work order each, with its progress.'),
    ...pagedOutput,
  }),
  target: (input) => byId(input.property_id, 'of a property'),
  run: async (input, { api }) => {
    const page = pageRequest(input.cursor, input.limit);
    const { workOrders } = await read(
      api,
      apiPath('properties', input.property_id, 'work-orders'),
      workOrderListSchema,
    );
    return fitPage(workOrders.slice(page.offset), workOrders.length, page, (shown) => ({
      workOrders: shown,
    }));
  },
});

const getWorkOrder = defineTool({
  name: 'get_work_order',
  title: 'Get a work order',
  description:
    'Get one work order with its tasks (the devices, runs, and checklists it covers, each done or not), the materials it lists, and its sign-offs.',
  input: z.strictObject({ work_order_id: idOf('work order') }),
  output: z.object({
    workOrder: record('The work order: title, state, scheduled date, assignee, and notes.'),
    lines: records('Its tasks: what each covers and whether it is done.'),
    materials: records('The materials its tasks call for.'),
    signoffs: records('Its sign-offs.'),
    path: pathOutput,
    ...truncatedOutput,
  }),
  target: (input) => byId(input.work_order_id, ''),
  run: async (input, { api }) => await readObject(api, apiPath('work-orders', input.work_order_id)),
});

/**
 * Every tool, in the order tools/list gives them (a fixed order, as the
 * 2026-07-28 revision asks, so a client's cache and an AI's prompt cache hold).
 */
export const TOOLS: readonly Tool[] = [
  search,
  listClients,
  getClient,
  getProperty,
  getPropertySummary,
  getRoom,
  getRack,
  getDevice,
  tracePort,
  getRun,
  listTable,
  listVlans,
  getVlan,
  listArticles,
  getArticle,
  listExpiringRecords,
  getAttention,
  listChecklists,
  getChecklist,
  listWorkOrders,
  getWorkOrder,
];

/** A tool by name, or undefined for a name this server does not have. */
export function findTool(name: string): Tool | undefined {
  return TOOLS.find((tool) => tool.name === name);
}

/** Run a prepared call; a ToolFailure becomes an outcome the model reads, anything else is a fault. */
export async function runPrepared(
  run: (context: ToolContext) => Promise<JsonObject>,
  context: ToolContext,
): Promise<ToolOutcome> {
  try {
    return { ok: true, structured: await run(context) };
  } catch (error) {
    if (error instanceof ToolFailure) {
      return { ok: false, message: error.message };
    }
    throw error;
  }
}

/**
 * What the server tells an AI about itself (`instructions`, sent with
 * `initialize` and `server/discover`): what the records are, where to start,
 * how lists page, and that secrets are never in a result.
 */
export function serverInstructions(appName: string): string {
  return [
    `Read-only access to ${appName}: the documentation of the network and low-voltage installations a team builds and looks after.`,
    'The records form a tree: clients (companies or households) → properties (sites) → rooms (nested) → racks → devices, with cable runs between rooms and devices, port-to-port links, VLANs and subnets, knowledge-base articles, expiring records (certificates, domains, licenses), checklists, and work orders.',
    'Start with `search` when the user names anything (a device, an IP or MAC address, a serial, a cable ID, a room) or with `list_clients`; the other tools take the ids earlier results gave.',
    'Lists come in pages: pass `nextCursor` back as `cursor` for the next one.',
    'Nothing here changes any record. No result ever carries a password, a device login, an access code, or a vault entry: `credentials.stored` on a device and `access.stored` on a property say whether one exists, and its value stays in the app.',
  ].join(' ');
}
