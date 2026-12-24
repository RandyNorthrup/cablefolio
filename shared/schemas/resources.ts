// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { SHOW_ARCHIVED_PARAM, SHOW_ARCHIVED_VALUE } from '../constants.ts';
import { formatDay } from '../date-format.ts';
import { idSchema } from './common.ts';
import { tagSchema } from './tag.ts';

// The estate-wide "Resources" view: one flat, filterable table per record
// type across every client (worker/db/resources.ts builds the rows,
// worker/routes/resources.ts filters, sorts, and pages them, and
// src/pages/ResourcesPage.tsx draws them). A row is deliberately generic —
// a bag of string cells keyed by column, plus the hrefs of the cells that
// are links — so one table component serves every type and the columns are
// declared once, here, for both sides of the wire. The Worker turns each
// node into these cells (a device's type into its label, a run's length into
// "75 ft"); the client only renders and toggles them.

/** The record types the Resources page lists, one tab each. */
export const RESOURCE_TYPES = [
  'clients',
  'properties',
  'rooms',
  'racks',
  'devices',
  'ports',
  'runs',
  'links',
  'contacts',
  'vlans',
  'wlans',
  'checklists',
  'files',
] as const;
export type ResourceType = (typeof RESOURCE_TYPES)[number];
export const resourceTypeSchema = z.enum(RESOURCE_TYPES);

/** One column of a resource table: its cell key, its heading, and whether it sorts as a number. */
export interface ResourceColumn {
  readonly key: string;
  readonly label: string;
  /** Right-aligned and sorted numerically; a blank cell sorts below any number. */
  readonly numeric?: boolean;
}

interface ResourceTab {
  /** The tab's label and the heading of its own quick page. */
  readonly label: string;
  /** A one-line description for the tab, shown above the table. */
  readonly lead: string;
  readonly columns: readonly ResourceColumn[];
}

const t = (key: string, label: string): ResourceColumn => ({ key, label });
const n = (key: string, label: string): ResourceColumn => ({ key, label, numeric: true });

/**
 * Every tab's columns. The scope columns (client, property, room, rack) are
 * ordinary columns so each can be filtered, sorted, hidden, and — where the
 * Worker sets a link for it — clicked through to the node it names.
 */
export const RESOURCE_TABS: Readonly<Record<ResourceType, ResourceTab>> = {
  clients: {
    label: 'Clients',
    lead: 'Every client you look after.',
    columns: [
      t('name', 'Client'),
      t('identifier', 'Short ID'),
      n('properties', 'Properties'),
      n('rooms', 'Rooms'),
      n('items', 'Devices'),
      n('drops', 'Cable runs'),
      t('updated', 'Updated'),
    ],
  },
  properties: {
    label: 'Properties',
    lead: 'Every property across every client.',
    columns: [
      t('name', 'Property'),
      t('identifier', 'Short ID'),
      t('client', 'Client'),
      t('kind', 'Kind'),
      t('address', 'Address'),
      t('city', 'City'),
      t('region', 'Region'),
      t('updated', 'Updated'),
    ],
  },
  rooms: {
    label: 'Rooms',
    lead: 'Every room and sub-room, wherever it sits.',
    columns: [
      t('name', 'Room'),
      t('identifier', 'Short ID'),
      t('floor', 'Floor'),
      t('property', 'Property'),
      t('client', 'Client'),
      t('updated', 'Updated'),
    ],
  },
  racks: {
    label: 'Racks',
    lead: 'Every rack across every client, with where it sits.',
    columns: [
      t('name', 'Rack'),
      t('identifier', 'Short ID'),
      t('kind', 'Type'),
      t('role', 'Role'),
      n('units', 'Height (U)'),
      // How full the rack is: the units its devices take, and the PoE watts
      // drawn against the budget its switches declare.
      t('used', 'In use'),
      t('poe', 'PoE'),
      t('depth', 'Depth'),
      t('mount', 'Mount'),
      t('room', 'Room'),
      t('property', 'Property'),
      t('client', 'Client'),
      t('created', 'Created'),
      t('updated', 'Updated'),
    ],
  },
  devices: {
    label: 'Devices',
    lead: 'Every device and rack part across every client.',
    columns: [
      t('name', 'Name'),
      t('identifier', 'Short ID'),
      t('type', 'Type'),
      t('make', 'Make'),
      t('model', 'Model'),
      t('serial', 'Serial'),
      t('ip', 'IP'),
      t('mac', 'MAC'),
      // A device's other MACs, one line.
      t('otherMacs', 'Other MACs'),
      t('status', 'Status'),
      // The support end the device goes by: its own, or its model's from the
      // preset of that make and model, marked "(model)".
      t('supportEnds', 'Support ends'),
      t('room', 'Room'),
      t('rack', 'Rack'),
      t('property', 'Property'),
      t('client', 'Client'),
      t('updated', 'Updated'),
    ],
  },
  ports: {
    label: 'Ports',
    lead: 'Every labeled switch and panel port.',
    columns: [
      t('device', 'Device'),
      t('deviceIdentifier', 'Device ID'),
      n('number', 'Port'),
      t('label', 'Label'),
      t('vlan', 'VLAN'),
      t('connectedTo', 'Connected to'),
      t('room', 'Room'),
      t('property', 'Property'),
      t('client', 'Client'),
    ],
  },
  runs: {
    label: 'Cable runs',
    lead: 'Every cable run across every client.',
    columns: [
      t('label', 'Label'),
      t('identifier', 'Short ID'),
      t('from', 'From'),
      t('to', 'To'),
      t('port', 'Port'),
      t('cableType', 'Cable'),
      t('termination', 'Termination'),
      t('length', 'Length'),
      t('status', 'Status'),
      t('room', 'Room'),
      t('property', 'Property'),
      t('client', 'Client'),
      t('updated', 'Updated'),
    ],
  },
  links: {
    label: 'Links',
    lead: 'Every link between two devices.',
    columns: [
      t('from', 'From'),
      t('fromPort', 'From port'),
      t('to', 'To'),
      t('toPort', 'To port'),
      t('medium', 'Medium'),
      t('status', 'Status'),
      t('client', 'Client'),
    ],
  },
  contacts: {
    label: 'Contacts',
    lead: 'Every contact on a client or a property.',
    columns: [
      t('name', 'Name'),
      t('role', 'Role'),
      t('phone', 'Phone'),
      t('email', 'Email'),
      t('on', 'On'),
      t('client', 'Client'),
    ],
  },
  vlans: {
    label: 'VLANs',
    lead: 'Every VLAN across every property.',
    columns: [
      n('tag', 'Tag'),
      t('name', 'Name'),
      t('scope', 'Scope'),
      t('subnet', 'Subnet'),
      t('subnet6', 'IPv6 subnet'),
      t('gateway', 'Gateway'),
      t('purpose', 'Purpose'),
      t('property', 'Property'),
      t('client', 'Client'),
    ],
  },
  wlans: {
    label: 'WLANs',
    lead: 'Every wireless network across every client.',
    columns: [
      t('ssid', 'SSID'),
      t('band', 'Band'),
      t('security', 'Security'),
      t('vlan', 'VLAN'),
      t('hidden', 'Hidden'),
      n('broadcasts', 'Access points'),
      t('client', 'Client'),
    ],
  },
  checklists: {
    label: 'Checklists',
    lead: 'Every checklist across every property.',
    columns: [
      t('name', 'Checklist'),
      t('progress', 'Progress'),
      t('template', 'Template'),
      t('property', 'Property'),
      t('client', 'Client'),
      t('created', 'Created'),
    ],
  },
  files: {
    label: 'Files',
    lead: 'Every file attached anywhere.',
    columns: [
      t('title', 'Title'),
      t('filename', 'File name'),
      t('kind', 'Kind'),
      t('type', 'Type'),
      n('size', 'Size (KB)'),
      t('on', 'On'),
      t('client', 'Client'),
      t('created', 'Created'),
    ],
  },
};

/** The columns of a type. */
export function resourceColumns(type: ResourceType): readonly ResourceColumn[] {
  return ['clients', 'properties', 'rooms', 'racks', 'devices', 'ports', 'runs'].includes(type)
    ? [
        ...RESOURCE_TABS[type].columns,
        t('tags', type === 'ports' ? 'Device tags' : 'Tags'),
        t('responsible', type === 'ports' ? 'Device responsible' : 'Responsible'),
      ]
    : RESOURCE_TABS[type].columns;
}

/** One row of a resource table: string cells by column, and hrefs for the cells that link. */
export const resourceRowSchema = z.object({
  /** Owning node for a derived row such as a port; ordinary node rows use their own id. */
  nodeId: z.optional(idSchema),
  /**
   * The client and the property the record belongs to, on the rows the bulk
   * edit acts on (devices, runs, links), so the sheet knows which people and
   * rooms every chosen row can take. A link belongs to a client only.
   */
  clientId: z.optional(idSchema),
  propertyId: z.optional(idSchema),
  tags: z.optional(z.array(tagSchema)),
  /** Unique within the result: a node id, or a composite for ports and links. */
  id: z.string(),
  cells: z.record(z.string(), z.string()),
  /** Column key → the page that cell's value links to; a cell absent here is plain text. */
  links: z.record(z.string(), z.string()),
  /**
   * Column key → the capacity band that cell reads at, from shared/capacity.ts.
   * A cell absent here is uncolored, which is what a figure nobody recorded
   * should be.
   */
  bands: z.optional(z.record(z.string(), z.string())),
});
export type ResourceRow = z.infer<typeof resourceRowSchema>;

/** The columns whose cells are days: carried as "2026-12-23", which sorts, and shown in words. */
const DAY_COLUMNS: ReadonlySet<string> = new Set(['created', 'updated', 'supportEnds']);
/** The day a cell opens with; a support end may go on to say it is the model's. */
const LEADING_DAY = /^\d{4}-\d{2}-\d{2}/u;

/**
 * A cell as the table shows it: a day reads "Dec 23, 2026", as it does
 * everywhere else in the app. The Worker's filter answers to these words too.
 */
export function resourceCellText(key: string, value: string): string {
  return DAY_COLUMNS.has(key) ? value.replace(LEADING_DAY, (day) => formatDay(day)) : value;
}

export const resourcePageSchema = z.object({
  rows: z.array(resourceRowSchema),
  /** How many rows match the filters in all, so the page can size its pager and its export. */
  total: z.int(),
  page: z.int(),
  pageSize: z.int(),
});
export type ResourcePage = z.infer<typeof resourcePageSchema>;

/** The two node kinds a scope filter narrows to. */
export const RESOURCE_SCOPE_TYPES = ['client', 'property'] as const;
export type ResourceScopeType = (typeof RESOURCE_SCOPE_TYPES)[number];
const resourceScopeTypeSchema = z.enum(RESOURCE_SCOPE_TYPES);
export interface ResourceScope {
  readonly type: ResourceScopeType;
  readonly id: string;
}

export type SortDirection = 'asc' | 'desc';

/** Everything a request for a resource page carries, before it becomes a query string. */
export interface ResourceQuery {
  readonly scope?: ResourceScope | null;
  /** A column key to sort by, or null to keep the source order. */
  readonly sort?: string | null;
  readonly dir?: SortDirection;
  /** Zero-based page index. */
  readonly page?: number;
  readonly pageSize?: number;
  /** Column key → a case-insensitive substring the cell must contain. */
  readonly filters?: Readonly<Record<string, string>>;
  /** Export every matching row, ignoring paging (the CSV route). */
  readonly all?: boolean;
  /** Archived clients and properties, and everything under them, too. */
  readonly archived?: boolean;
}

/** The query-string parameter names, shared so the client and the Worker never drift. */
export const RESOURCE_PARAM = {
  /** Archived clients and properties are left out unless this is SHOW_ARCHIVED_VALUE. */
  archived: SHOW_ARCHIVED_PARAM,
  scope: 'scope',
  sort: 'sort',
  dir: 'dir',
  page: 'page',
  pageSize: 'size',
  filters: 'filters',
  all: 'all',
} as const;

/** "client:<id>" / "property:<id>" as a scope travels on the wire; null when unset or malformed. */
export function parseScope(raw: string | null | undefined): ResourceScope | null {
  const value = typeof raw === 'string' ? raw : '';
  const separator = value.indexOf(':');
  if (separator === -1) {
    return null;
  }
  const type = z.safeParse(resourceScopeTypeSchema, value.slice(0, separator));
  const id = value.slice(separator + 1);
  if (!type.success || id === '') {
    return null;
  }
  return { type: type.data, id };
}

/** Only the filters that name a real column of the type and carry a non-blank needle. */
export function cleanFilters(
  type: ResourceType,
  filters: Readonly<Record<string, string>>,
): Record<string, string> {
  const known = new Set(resourceColumns(type).map((column) => column.key));
  const cleaned: Record<string, string> = {};
  for (const [key, value] of Object.entries(filters)) {
    if (known.has(key) && value.trim() !== '') {
      cleaned[key] = value;
    }
  }
  return cleaned;
}

/**
 * The query string (without the leading "?") for a resource request. The
 * client uses it for the fetch URL and for the CSV download link; the Worker
 * reads the same parameter names back.
 */
export function buildResourceQuery(query: ResourceQuery): string {
  const params = new URLSearchParams();
  if (query.scope !== null && query.scope !== undefined) {
    params.set(RESOURCE_PARAM.scope, `${query.scope.type}:${query.scope.id}`);
  }
  if (query.sort !== null && query.sort !== undefined && query.sort !== '') {
    params.set(RESOURCE_PARAM.sort, query.sort);
    params.set(RESOURCE_PARAM.dir, query.dir ?? 'asc');
  }
  if (query.filters !== undefined && Object.keys(query.filters).length > 0) {
    params.set(RESOURCE_PARAM.filters, JSON.stringify(query.filters));
  }
  if (query.archived === true) {
    params.set(RESOURCE_PARAM.archived, SHOW_ARCHIVED_VALUE);
  }
  if (query.all === true) {
    params.set(RESOURCE_PARAM.all, '1');
  } else {
    if (query.page !== undefined && query.page > 0) {
      params.set(RESOURCE_PARAM.page, String(query.page));
    }
    if (query.pageSize !== undefined) {
      params.set(RESOURCE_PARAM.pageSize, String(query.pageSize));
    }
  }
  return params.toString();
}
