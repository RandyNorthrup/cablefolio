// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { articleExcerpt } from '../../shared/article-body.ts';
import { LABEL_CANDIDATE_LIMIT, SEARCH_RESULT_LIMIT } from '../../shared/constants.ts';
import { ITEM_TYPE_DEFINITIONS, type ItemType, itemTypeSchema } from '../../shared/item-types.ts';
import {
  type LabelCandidate,
  type LabelMatch,
  type LabelReading,
  matchLabel,
  readingProbes,
  readLabel,
  SKELETON_SEPARATORS,
  SKELETON_SUBSTITUTIONS,
} from '../../shared/label-match.ts';
import { LABEL_PATH_SEPARATOR } from '../../shared/labels.ts';
import { type RecordSection, sectionHref } from '../../shared/navigation.ts';
import { macHexDigits, macQueryDigits } from '../../shared/network.ts';
import { radioName } from '../../shared/radio.ts';
import { articleNodeTypeSchema } from '../../shared/schemas/article.ts';
import { contactNodeTypeSchema } from '../../shared/schemas/contact.ts';
import { noteNodeTypeSchema } from '../../shared/schemas/note.ts';
import { RECORD_KIND_LABELS, recordKindSchema } from '../../shared/schemas/record.ts';
import { describeWlan } from '../../shared/schemas/wlan.ts';
import { draftParams, readableArticle } from './articles.ts';
import { getDrop } from './cable-drops.ts';
import { archivedIds } from './clients.ts';
import { pathFor } from './paths.ts';
import { type EstateScope, type Prepare, scopedPrepare } from './scope.ts';
import { selectAll } from './sql.ts';
import type { Actor } from '../../shared/roles.ts';
import type { NodeType, PathEntry } from '../../shared/schemas/common.ts';
import type { SearchResponse, SearchResult } from '../../shared/schemas/search.ts';

// Search across every node of every client: a case-insensitive "contains"
// over the columns people remember (names, addresses, makes and models,
// serials, addresses on the network, port labels, drop labels). Each table
// is asked once whether a column holds the words (instr, since D1 refuses a
// LIKE pattern over fifty bytes); the field that matched is worked out
// afterwards so the list can say "IP 10.0.0.2" next to the name. Contacts
// are asked after the nodes' own columns: a contact that matches names the
// node it belongs to ("Contact Ana Ruiz · phone 555-0100"), and then the
// VLAN table names its property ("VLAN 20 · Cameras"). Then the notes
// log and the files: a note or a file that matches names the node it is
// on, with the note's opening line or the file's title as what matched,
// and the photo tags, which name the node a tagged photo hangs off.
// Checklists come last: a list name or a step that matches names the
// property the list is on.
//
// A run is found by its cable ID as well as its label, and a query shaped like
// a MAC is also compared with every stored MAC by its hex digits alone, so
// "AABBCCDDEEFF", "aabb.ccdd.eeff" and "aa-bb-cc-dd-ee-ff" all find a device
// stored as "aa:bb:cc:dd:ee:ff" — the way a label, an export, or a switch's
// table happens to print it. A device's other MACs are asked the same way,
// entry by entry.

interface Hit {
  readonly type: NodeType;
  readonly id: string;
  readonly name: string;
  readonly matched: string;
  /** The part of the node's page that shows what matched; the page itself when absent. */
  readonly href?: string;
}

type Row = Record<string, string | null> & { id: string; name: string };

interface Source {
  readonly type: NodeType;
  readonly table: string;
  readonly nameColumn: string;
  /** Column → label used in "matched"; in the order to try. */
  readonly columns: Readonly<Record<string, string>>;
  /** Columns holding a MAC, also compared by hex digits when the query is shaped like one. */
  readonly macColumns?: readonly string[];
  /**
   * JSON lists of { mac, label } (a device's extra MACs), asked entry by entry:
   * each MAC as text and by digits like the column above, each label as text,
   * and never the list's own punctuation or key names.
   */
  readonly macLists?: readonly string[];
}

const SOURCES: readonly Source[] = [
  {
    type: 'client',
    table: 'clients',
    nameColumn: 'name',
    columns: { identifier: 'Short ID', name: 'Name' },
  },
  {
    type: 'property',
    table: 'properties',
    nameColumn: 'name',
    columns: {
      identifier: 'Short ID',
      name: 'Name',
      address_line1: 'Address',
      address_line2: 'Address',
      city: 'City',
      region: 'Region',
      postal_code: 'Postal code',
    },
  },
  {
    type: 'room',
    table: 'rooms',
    nameColumn: 'name',
    columns: { identifier: 'Short ID', name: 'Name', floor: 'Floor' },
  },
  {
    type: 'rack',
    table: 'racks',
    nameColumn: 'name',
    columns: { identifier: 'Short ID', name: 'Name', depth: 'Depth', mount_type: 'Mount' },
  },
  {
    type: 'item',
    table: 'items',
    nameColumn: 'name',
    columns: {
      identifier: 'Short ID',
      name: 'Name',
      make: 'Make',
      model: 'Model',
      serial: 'Serial',
      ip_address: 'IP',
      mac_address: 'MAC',
      extra_macs: 'MAC',
      firmware: 'Firmware',
      location_note: 'Location',
      supplier: 'Supplier',
      order_ref: 'Order',
      po_number: 'PO',
      details: 'Details',
      extras: 'Extra',
    },
    macColumns: ['mac_address'],
    macLists: ['extra_macs'],
  },
  {
    type: 'drop',
    table: 'cable_drops',
    nameColumn: 'label',
    columns: {
      identifier: 'Short ID',
      cable_id: 'Cable ID',
      label: 'Label',
      from_location_text: 'From',
    },
  },
];

/** The MAC separators a stored value may carry, dropped in SQL before comparing digits. */
const MAC_SEPARATORS = [':', '-', '.', ' '];

/** A column's text with the MAC separators taken out, lower-cased: its hex digits for a MAC. */
function hexDigitsSql(column: string): string {
  let sql = `lower(${column})`;
  for (const separator of MAC_SEPARATORS) {
    sql = `replace(${sql}, '${separator}', '')`;
  }
  return sql;
}

/** Whether any entry of a MAC list holds the query: its MAC as text or digits, or its label. */
function macListSql(column: string): string {
  const mac = "json_extract(entry.value, '$.mac')";
  const label = "json_extract(entry.value, '$.label')";
  return `EXISTS (SELECT 1 FROM json_each(${column}) AS entry
    WHERE instr(lower(${mac}), ?1) > 0 OR instr(lower(${label}), ?1) > 0
      OR instr(${hexDigitsSql(mac)}, ?3) > 0)`;
}

/** "MAC aa:bb:cc:dd:ee:02 (NIC 2)": the first entry of a stored MAC list that holds the query. */
function matchedMacEntry(json: string, needle: string, digits: string | null): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed)) {
    return null;
  }
  for (const entry of parsed) {
    if (!isRecord(entry)) {
      continue;
    }
    const mac = textOf(entry['mac']);
    const label = textOf(entry['label']);
    const hit =
      mac.toLowerCase().includes(needle) ||
      label.toLowerCase().includes(needle) ||
      (digits !== null && macHexDigits(mac).includes(digits));
    if (hit) {
      return label === '' ? `MAC ${mac}` : `MAC ${mac} (${label})`;
    }
  }
  return null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** Scalar JSON details are searchable, including typed custom boolean values. */
function textOf(value: unknown): string {
  if (typeof value === 'string') {
    return value;
  }
  return typeof value === 'number' || typeof value === 'boolean' ? String(value) : '';
}

/** Detail lists whose rows are records: what to call a row, and each cell with text by the word for it. */
const ROW_LISTS: Readonly<
  Record<
    string,
    {
      name: (row: Record<string, unknown>, index: number) => string;
      cells: Readonly<Record<string, string>>;
    }
  >
> = {
  ports: {
    name: (row) => `Port ${textOf(row['number']) || '?'}`,
    // The module in the port's cage is a record of its own inside the row; a
    // dotted cell reads into it.
    cells: {
      label: 'label',
      vlan: 'VLAN',
      connectedTo: 'connected to',
      'module.standard': 'module standard',
      'module.partNumber': 'module part number',
      'module.serial': 'module serial',
      'module.vendor': 'module vendor',
    },
  },
  wans: {
    name: (row, index) => textOf(row['label']) || `WAN ${String(index + 1)}`,
    cells: {
      isp: 'ISP',
      ipAddress: 'IP',
      gateway: 'gateway',
      vlan: 'VLAN',
      interfaceName: 'interface',
      accountNumber: 'account number',
      supportPhone: 'support phone',
    },
  },
  radios: {
    name: (_row, index) => radioName(index),
    cells: { band: 'band', channel: 'channel', width: 'width', txPower: 'TX power' },
  },
};

/** A device's detail by the name its form gives it: `ssids` is "SSIDs". */
const DETAIL_LABELS: ReadonlyMap<string, string> = new Map(
  Object.values(ITEM_TYPE_DEFINITIONS).flatMap(({ fields }) =>
    fields.map(({ key, label }) => [key, label] as const),
  ),
);

/** A row's cell as text; `module.serial` reads the serial of the record under `module`. */
function cellText(row: Record<string, unknown>, cell: string): string {
  const [head = '', field] = cell.split('.');
  const value = row[head];
  if (field === undefined) {
    return textOf(value);
  }
  return isRecord(value) ? textOf(value[field]) : '';
}

/** "Port 3 label Uplink": the first cell of a row list that contains the query. */
function matchedRow(key: string, rows: readonly unknown[], needle: string): string | null {
  const list = ROW_LISTS[key];
  if (list === undefined) {
    return null;
  }
  for (const [index, row] of rows.entries()) {
    if (!isRecord(row)) {
      continue;
    }
    for (const [cell, word] of Object.entries(list.cells)) {
      const text = cellText(row, cell);
      if (text.toLowerCase().includes(needle)) {
        return `${list.name(row, index)} ${word} ${text}`;
      }
    }
  }
  return null;
}

/** What matched on a node, and the part of its page that shows it when its overview does not. */
interface Match {
  readonly matched: string;
  readonly part?: 'connections';
}

/** "Port 3 label Uplink" or "SSIDs ClinicWiFi": the first detail that contains the query. */
function matchedDetail(json: string, needle: string): Match | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return null;
  }
  if (Array.isArray(parsed)) {
    for (const extra of parsed) {
      if (isRecord(extra)) {
        const key = textOf(extra['key']);
        const value = textOf(extra['value']);
        if (`${key} ${value}`.toLowerCase().includes(needle)) {
          return { matched: `${key} ${value}` };
        }
      }
    }
    return null;
  }
  if (!isRecord(parsed)) {
    return null;
  }
  for (const [key, value] of Object.entries(parsed)) {
    const label = DETAIL_LABELS.get(key) ?? key;
    if (key === 'custom' && isRecord(value)) {
      for (const [customKey, customValue] of Object.entries(value)) {
        const text = `${customKey} ${textOf(customValue)}`;
        if (text.toLowerCase().includes(needle)) return { matched: text };
      }
    }
    if (key in ROW_LISTS && Array.isArray(value)) {
      const hit = matchedRow(key, value, needle);
      if (hit !== null) {
        return key === 'ports' ? { matched: hit, part: 'connections' } : { matched: hit };
      }
    } else if (typeof value === 'string' && value.toLowerCase().includes(needle)) {
      return { matched: `${label} ${value}` };
    } else if (Array.isArray(value)) {
      const words = value.filter((entry) => typeof entry === 'string');
      const hit = words.find((entry) => entry.toLowerCase().includes(needle));
      if (hit !== undefined) {
        return { matched: `${label} ${hit}` };
      }
    }
  }
  return null;
}

function describeMatch(source: Source, row: Row, needle: string, digits: string | null): Match {
  for (const [column, label] of Object.entries(source.columns)) {
    const value = row[column] ?? '';
    if (value === '') {
      continue;
    }
    const macByDigits =
      digits !== null &&
      source.macColumns?.includes(column) === true &&
      macHexDigits(value).includes(digits);
    if (macByDigits) {
      return { matched: `${label} ${value}` };
    }
    if (source.macLists?.includes(column) === true) {
      const entry = matchedMacEntry(value, needle, digits);
      if (entry !== null) {
        return { matched: entry };
      }
      continue;
    }
    if (column === 'details' || column === 'extras') {
      const detail = matchedDetail(value, needle);
      if (detail !== null) {
        return detail;
      }
      continue;
    }
    if (value.toLowerCase().includes(needle)) {
      return { matched: `${label} ${value}` };
    }
  }
  return { matched: `Name ${row.name}` };
}

async function hitsFrom(
  prepare: Prepare,
  source: Source,
  needle: string,
  limit: number,
): Promise<Hit[]> {
  const columns = Object.keys(source.columns);
  const macColumns = source.macColumns ?? [];
  const macLists = source.macLists ?? [];
  // ?3 is the query's MAC digits, or null when it is not shaped like a MAC,
  // which makes every digits comparison NULL and so no match. A source with
  // no MAC column binds no ?3, since SQLite refuses a value it has no place for.
  const digits = macQueryDigits(needle);
  const where = [
    ...columns
      .filter((column) => !macLists.includes(column))
      .map((column) => `instr(lower(${column}), ?1) > 0`),
    ...macColumns.map((column) => `instr(${hexDigitsSql(column)}, ?3) > 0`),
    ...macLists.map((column) => macListSql(column)),
  ].join(' OR ');
  const selected = [
    'id',
    ...(columns.includes(source.nameColumn) ? [] : [source.nameColumn]),
    ...columns,
  ];
  const bindings: (string | number | null)[] = [needle, limit];
  if (macColumns.length > 0 || macLists.length > 0) {
    bindings.push(digits);
  }
  const rows = await selectAll<Row>(
    prepare(
      `SELECT ${selected.join(', ')} FROM ${source.table} WHERE ${where} ORDER BY lower(${source.nameColumn}) LIMIT ?2`,
    ).bind(...bindings),
  );
  return rows.map((row) => {
    const name = row[source.nameColumn] ?? '';
    const { matched, part } = describeMatch(source, { ...row, name }, needle, digits);
    return {
      type: source.type,
      id: row.id,
      name,
      matched,
      // Only a device's ports are shown on a part of their own.
      ...(part === undefined ? {} : { href: sectionHref('item', row.id, part) }),
    };
  });
}

/**
 * A table of rows about nodes (notes, files) searched after the nodes'
 * own columns: the query names the node, the text that matched, and the
 * newest match first, taking the words as ?1 and the row limit as
 * ?2.
 */
interface Annotation {
  readonly sql: string;
  /** What the list calls a match: "Note", "File", "Photo tag". */
  readonly label: string;
  /**
   * What the list shows out of the row's text, when the column is not the
   * text itself: photo tags are a JSON array, so the tag that actually
   * matched has to be picked out of it. Null means the row is no hit after
   * all. Left out, the text's first line is shown.
   */
  readonly refine?: (text: string, needle: string) => string | null;
  /** The part of the node's page that lists these; its overview when left out. */
  readonly part?: 'files';
}

// SQLite fills the bare columns (`body`, `text`) from the row that holds max(created_at).
const NOTES: Annotation = {
  sql: `SELECT node_type, node_id,
      CASE
        WHEN ticket_ref != '' AND instr(lower(ticket_ref), ?1) > 0 AND instr(lower(body), ?1) = 0
        THEN ticket_ref || ' — ' || body
        ELSE body
      END AS text,
      max(created_at) AS latest
    FROM notes
    WHERE instr(lower(body), ?1) > 0 OR instr(lower(ticket_ref), ?1) > 0
    GROUP BY node_type, node_id ORDER BY latest DESC, node_id LIMIT ?2`,
  label: 'Note',
};

/** Current files by title or name; the matched one of the two is what the list shows. */
const ATTACHMENTS: Annotation = {
  sql: `SELECT node_type, node_id,
      CASE WHEN instr(lower(title), ?1) > 0 THEN title ELSE filename END AS text,
      max(created_at) AS latest
    FROM attachments
    WHERE archived_at IS NULL AND (instr(lower(title), ?1) > 0 OR instr(lower(filename), ?1) > 0)
    GROUP BY node_type, node_id ORDER BY latest DESC, node_id LIMIT ?2`,
  label: 'File',
  part: 'files',
};

const NODE_TAGS: Annotation = {
  sql: `SELECT n.node_type, n.node_id, t.name AS text, max(n.created_at) AS latest
    FROM node_tags n JOIN tags t ON t.id = n.tag_id WHERE instr(lower(t.name), ?1) > 0
    GROUP BY n.node_type, n.node_id ORDER BY latest DESC, n.node_id LIMIT ?2`,
  label: 'Tag',
};

const RESPONSIBLE: Annotation = {
  sql: `SELECT r.node_type, r.node_id, coalesce(c.name, nullif(u.display_name, ''), u.username) AS text,
    max(r.updated_at) AS latest FROM responsibilities r LEFT JOIN contacts c ON c.id = r.contact_id
    LEFT JOIN users u ON u.id = r.user_id
    WHERE instr(lower(coalesce(c.name, nullif(u.display_name, ''), u.username)), ?1) > 0
    GROUP BY r.node_type, r.node_id ORDER BY latest DESC, r.node_id LIMIT ?2`,
  label: 'Responsible',
};

/** The first tag of a stored JSON array that contains the query, or null for none. */
function matchedTag(json: string, needle: string): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed)) {
    return null;
  }
  const words = parsed.filter((tag) => typeof tag === 'string');
  return words.find((tag) => tag.toLowerCase().includes(needle)) ?? null;
}

/**
 * Current photos by their tags. Tags are stored as a JSON array, so the
 * query narrows the rows and the tag that actually matched is picked out
 * afterwards: a query that only matched the array's punctuation names no
 * tag and is therefore no hit.
 */
const PHOTO_TAGS: Annotation = {
  sql: `SELECT node_type, node_id, tags AS text, max(created_at) AS latest FROM photos
    WHERE archived_at IS NULL AND instr(lower(tags), ?1) > 0
    GROUP BY node_type, node_id ORDER BY latest DESC, node_id LIMIT ?2`,
  label: 'Photo tag',
  refine: matchedTag,
  part: 'files',
};

/**
 * Nodes one of whose notes or files contains the query, one hit per node
 * with its newest match ("Note Gate code is 1234", "File Switch manual"),
 * most recent first. A node already found is left out so the list never
 * names it twice; the query fetches that many extra rows so the leftovers
 * still fill the limit.
 */
async function annotationHits(
  prepare: Prepare,
  db: D1Database,
  source: Annotation,
  needle: string,
  found: ReadonlySet<string>,
  limit: number,
): Promise<Hit[]> {
  const rows = await selectAll<{ node_type: string; node_id: string; text: string }>(
    prepare(source.sql).bind(needle, limit + found.size),
  );
  const hits: Hit[] = [];
  for (const row of rows) {
    const type = z.parse(noteNodeTypeSchema, row.node_type);
    if (found.has(`${type}:${row.node_id}`) || hits.length >= limit) {
      continue;
    }
    const path = await pathFor(db, type, row.node_id);
    const name = path?.at(-1)?.name;
    if (name === undefined) {
      // The cascade removes notes with their node and archives its files;
      // a row that outlived its node has no page to open, so it cannot be
      // a hit.
      continue;
    }
    const first = row.text.split('\n', 1)[0] ?? '';
    const text = source.refine === undefined ? first : source.refine(row.text, needle);
    if (text === null) {
      continue;
    }
    hits.push({
      type,
      id: row.node_id,
      name,
      matched: `${source.label} ${text}`,
      ...(source.part === undefined ? {} : { href: sectionHref(type, row.node_id, source.part) }),
    });
  }
  return hits;
}

async function propertyHits(
  db: D1Database,
  rows: readonly { property_id: string; matched: string }[],
  prefix: string,
  part: RecordSection<'property'>,
  found: ReadonlySet<string>,
  limit: number,
): Promise<Hit[]> {
  const hits: Hit[] = [];
  for (const row of rows) {
    if (found.has(`property:${row.property_id}`) || hits.length >= limit) {
      continue;
    }
    const path = await pathFor(db, 'property', row.property_id);
    const name = path?.at(-1)?.name;
    if (name === undefined) {
      // Child rows go with their property by foreign key; one without a path has no page to open.
      continue;
    }
    hits.push({
      type: 'property',
      id: row.property_id,
      name,
      matched: `${prefix} ${row.matched}`,
      href: sectionHref('property', row.property_id, part),
    });
  }
  return hits;
}

/**
 * Properties with a checklist whose name or step contains the query, one
 * hit per property ("Checklist Commissioning", or "Checklist Commissioning:
 * Label every run at both ends" for a step), the most recently made list
 * first. A property already found is left out, as with notes.
 */
async function checklistHits(
  prepare: Prepare,
  db: D1Database,
  needle: string,
  found: ReadonlySet<string>,
  limit: number,
): Promise<Hit[]> {
  const rows = await selectAll<{ property_id: string; matched: string }>(
    prepare(
      `SELECT property_id, min(matched) AS matched, max(created_at) AS latest FROM (
           SELECT property_id, name AS matched, created_at FROM checklists
           WHERE instr(lower(name), ?1) > 0
           UNION ALL
           SELECT c.property_id, c.name || ': ' || i.text, c.created_at
           FROM checklist_items i JOIN checklists c ON c.id = i.checklist_id
           WHERE instr(lower(i.text), ?1) > 0
         ) GROUP BY property_id ORDER BY latest DESC, property_id LIMIT ?2`,
    ).bind(needle, limit + found.size),
  );
  return await propertyHits(db, rows, 'Checklist', 'work', found, limit);
}

/**
 * Properties with a work order whose title, ticket reference, assignee, or
 * notes contain the query, one hit per property, newest first.
 */
async function workOrderHits(
  prepare: Prepare,
  db: D1Database,
  needle: string,
  found: ReadonlySet<string>,
  limit: number,
): Promise<Hit[]> {
  const rows = await selectAll<{ property_id: string; matched: string }>(
    prepare(
      `SELECT property_id,
           CASE
             WHEN ticket_ref != '' AND instr(lower(ticket_ref), ?1) > 0 THEN title || ' · Ticket ' || ticket_ref
             ELSE title
           END AS matched,
           max(created_at) AS latest
         FROM work_orders
         WHERE instr(lower(title), ?1) > 0
            OR instr(lower(ticket_ref), ?1) > 0
            OR instr(lower(assignee), ?1) > 0
            OR instr(lower(notes), ?1) > 0
         GROUP BY property_id ORDER BY latest DESC, property_id LIMIT ?2`,
    ).bind(needle, limit + found.size),
  );
  return await propertyHits(db, rows, 'Work order', 'work', found, limit);
}

/**
 * Properties with a Dante audio route matching TX/RX device or channel,
 * multicast flow, or notes.
 */
async function danteHits(
  prepare: Prepare,
  db: D1Database,
  needle: string,
  found: ReadonlySet<string>,
  limit: number,
): Promise<Hit[]> {
  const rows = await selectAll<{ property_id: string; matched: string }>(
    prepare(
      `SELECT property_id,
           tx_device || ' / ' || tx_channel || ' → ' || rx_device || ' / ' || rx_channel AS matched,
           max(created_at) AS latest
         FROM dante_routes
         WHERE instr(lower(tx_device), ?1) > 0
            OR instr(lower(tx_channel), ?1) > 0
            OR instr(lower(rx_device), ?1) > 0
            OR instr(lower(rx_channel), ?1) > 0
            OR instr(lower(multicast_flow), ?1) > 0
            OR instr(lower(notes), ?1) > 0
         GROUP BY property_id ORDER BY latest DESC, property_id LIMIT ?2`,
    ).bind(needle, limit + found.size),
  );
  return await propertyHits(db, rows, 'Dante', 'network', found, limit);
}

interface ContactHitRow {
  node_type: string;
  node_id: string;
  name: string;
  phone: string;
  email: string;
}

/** Which of a contact's details holds the query, for "Contact Ana Ruiz · phone 555-0100". */
const CONTACT_CELLS: readonly (keyof Pick<ContactHitRow, 'phone' | 'email'>)[] = ['phone', 'email'];

function describeContactHit(row: ContactHitRow, needle: string): string {
  const cell = CONTACT_CELLS.find((key) => row[key].toLowerCase().includes(needle));
  return cell === undefined ? `Contact ${row.name}` : `Contact ${row.name} · ${cell} ${row[cell]}`;
}

/**
 * Nodes with a contact whose name, phone, or email contains the query, one
 * hit per node (its first matching contact, the preferred one leading), the
 * node named as usual. A node already found by its own columns is left out
 * so the list never names it twice.
 */
async function contactHits(
  prepare: Prepare,
  db: D1Database,
  needle: string,
  found: ReadonlySet<string>,
  limit: number,
): Promise<Hit[]> {
  const rows = await selectAll<ContactHitRow>(
    prepare(
      `SELECT node_type, node_id, name, phone, email FROM contacts
         WHERE instr(lower(name), ?1) > 0 OR instr(lower(phone), ?1) > 0 OR instr(lower(email), ?1) > 0
         ORDER BY preferred DESC, sort_order, created_at, id LIMIT ?2`,
    ).bind(needle, limit + found.size),
  );
  const hits: Hit[] = [];
  const named = new Set(found);
  for (const row of rows) {
    const type = z.parse(contactNodeTypeSchema, row.node_type);
    const key = `${type}:${row.node_id}`;
    if (named.has(key) || hits.length >= limit) {
      continue;
    }
    const path = await pathFor(db, type, row.node_id);
    const name = path?.at(-1)?.name;
    if (name === undefined) {
      // The cascade removes contacts with their node; a row that outlived
      // its node has no page to open, so it cannot be a hit.
      continue;
    }
    named.add(key);
    hits.push({ type, id: row.node_id, name, matched: describeContactHit(row, needle) });
  }
  return hits;
}

interface VlanHitRow {
  client_id: string;
  property_id: string | null;
  tag: number;
  name: string;
  subnet: string;
  subnet6: string;
  purpose: string;
  notes: string;
}

/** Which of a VLAN's cells holds the query, after the tag and the name. */
const VLAN_CELLS: readonly (keyof Pick<VlanHitRow, 'notes' | 'purpose' | 'subnet' | 'subnet6'>)[] =
  ['subnet', 'subnet6', 'purpose', 'notes'];

/** The tag a query names outright: "20", "vlan 20", "VLAN20"; null when it names none. */
function queryTag(needle: string): number | null {
  const digits = /^(?:vlan\s*)?(\d{1,4})$/u.exec(needle)?.[1];
  return digits === undefined ? null : Number(digits);
}

function describeVlanHit(row: VlanHitRow, needle: string): string {
  const named = `VLAN ${String(row.tag)} · ${row.name}`;
  const cell = VLAN_CELLS.find((key) => row[key].toLowerCase().includes(needle));
  return cell === undefined ? named : `${named} · ${cell} ${row[cell]}`;
}

/**
 * Nodes whose VLAN table holds the query in a name, a subnet of either family,
 * a purpose, or the notes, or whose tag the query names ("20", "VLAN 20"), one
 * hit per node (its lowest matching tag). A client-wide VLAN is a hit on the
 * client; a property's own is a hit on the property. A node already found by
 * its own columns is left out, as with contacts.
 */
async function vlanHits(
  prepare: Prepare,
  db: D1Database,
  needle: string,
  found: ReadonlySet<string>,
  limit: number,
): Promise<Hit[]> {
  const rows = await selectAll<VlanHitRow>(
    prepare(
      `SELECT client_id, property_id, tag, name, subnet, subnet6, purpose, notes FROM vlans
         WHERE instr(lower(name), ?1) > 0 OR instr(lower(subnet), ?1) > 0
            OR instr(lower(subnet6), ?1) > 0 OR instr(lower(purpose), ?1) > 0
            OR instr(lower(notes), ?1) > 0 OR tag = ?2
         ORDER BY (property_id IS NOT NULL), property_id, tag LIMIT ?3`,
    ).bind(needle, queryTag(needle), limit + found.size),
  );
  const hits: Hit[] = [];
  const named = new Set(found);
  for (const row of rows) {
    const type = row.property_id === null ? 'client' : 'property';
    const nodeId = row.property_id ?? row.client_id;
    const key = `${type}:${nodeId}`;
    const path = named.has(key) ? null : await pathFor(db, type, nodeId);
    const name = path?.at(-1)?.name;
    // A row whose node is gone (the cascade takes them) has no page to open.
    if (name === undefined || hits.length >= limit) {
      continue;
    }
    named.add(key);
    hits.push({
      type,
      id: nodeId,
      name,
      matched: describeVlanHit(row, needle),
      href: sectionHref(type, nodeId, 'network'),
    });
  }
  return hits;
}

interface WlanHitRow {
  client_id: string;
  ssid: string;
  band: string;
  security: string;
  notes: string;
}

async function clientHits<RowType extends { readonly client_id: string }>(
  db: D1Database,
  rows: readonly RowType[],
  describe: (row: RowType) => string,
  found: ReadonlySet<string>,
  limit: number,
): Promise<Hit[]> {
  const hits: Hit[] = [];
  const named = new Set(found);
  for (const row of rows) {
    const key = `client:${row.client_id}`;
    const path = named.has(key) ? null : await pathFor(db, 'client', row.client_id);
    const name = path?.at(-1)?.name;
    // A row whose client is gone (the cascade takes them) has no page to open.
    if (name === undefined || hits.length >= limit) {
      continue;
    }
    named.add(key);
    hits.push({
      type: 'client',
      id: row.client_id,
      name,
      matched: describe(row),
      // Both kinds of row a client is found by here, a WLAN and a circuit, are its network's.
      href: sectionHref('client', row.client_id, 'network'),
    });
  }
  return hits;
}

/**
 * Clients with a WLAN whose SSID, band, security, or notes hold the query, one
 * hit per client (its first matching SSID). A client already found by its own
 * columns is left out, as with contacts.
 */
async function wlanHits(
  prepare: Prepare,
  db: D1Database,
  needle: string,
  found: ReadonlySet<string>,
  limit: number,
): Promise<Hit[]> {
  const rows = await selectAll<WlanHitRow>(
    prepare(
      `SELECT client_id, ssid, band, security, notes FROM wlans
         WHERE instr(lower(ssid), ?1) > 0 OR instr(lower(band), ?1) > 0
            OR instr(lower(security), ?1) > 0 OR instr(lower(notes), ?1) > 0
         ORDER BY client_id, ssid COLLATE NOCASE LIMIT ?2`,
    ).bind(needle, limit + found.size),
  );
  return await clientHits(db, rows, (row) => `WLAN ${describeWlan(row)}`, found, limit);
}

interface CircuitHitRow {
  client_id: string;
  provider: string;
  reference: string;
  account_number: string;
  a_end: string;
  z_end: string;
  support_phone: string;
  notes: string;
}

const CIRCUIT_CELLS: readonly (readonly [
  keyof Omit<CircuitHitRow, 'client_id' | 'provider'>,
  string,
])[] = [
  ['reference', 'ID'],
  ['account_number', 'account'],
  ['a_end', 'A-end'],
  ['z_end', 'Z-end'],
  ['support_phone', 'phone'],
  ['notes', 'notes'],
];

function describeCircuitHit(row: CircuitHitRow, needle: string): string {
  const head = `Circuit ${row.provider}`;
  const match = CIRCUIT_CELLS.find(([key]) => row[key].toLowerCase().includes(needle));
  if (match === undefined) {
    return row.reference === '' ? head : `${head} · ${row.reference}`;
  }
  const [key, label] = match;
  return `${head} · ${label} ${row[key]}`;
}

/**
 * Clients with an ISP circuit whose provider, circuit ID (`reference`), account
 * number, endpoints, support phone, or notes hold the query.
 */
async function circuitHits(
  prepare: Prepare,
  db: D1Database,
  needle: string,
  found: ReadonlySet<string>,
  limit: number,
): Promise<Hit[]> {
  const rows = await selectAll<CircuitHitRow>(
    prepare(
      `SELECT client_id, provider, reference, account_number, a_end, z_end, support_phone, notes
         FROM circuits
         WHERE instr(lower(provider), ?1) > 0
            OR instr(lower(reference), ?1) > 0
            OR instr(lower(account_number), ?1) > 0
            OR instr(lower(a_end), ?1) > 0
            OR instr(lower(z_end), ?1) > 0
            OR instr(lower(support_phone), ?1) > 0
            OR instr(lower(notes), ?1) > 0
         ORDER BY client_id, provider COLLATE NOCASE, reference LIMIT ?2`,
    ).bind(needle, limit + found.size),
  );
  return await clientHits(db, rows, (row) => describeCircuitHit(row, needle), found, limit);
}

interface ArticleHitRow {
  client_id: string;
  property_id: string | null;
  title: string;
  body: string;
}

/**
 * Nodes with an article whose title or body contains the query, one hit per
 * node ("Article Reboot order", or the title with an excerpt when the body is what
 * matched), the most recently edited first. An article belongs to a client, or
 * to one of its properties; the hit names whichever it hangs off. A node
 * already found by its own columns is left out. Another account's draft is not
 * searched unless the reader is a manager: its words would otherwise reach the
 * person it is kept from, through the excerpt.
 */
async function articleHits(
  prepare: Prepare,
  db: D1Database,
  needle: string,
  found: ReadonlySet<string>,
  limit: number,
  reader: Actor,
): Promise<Hit[]> {
  const rows = await selectAll<ArticleHitRow>(
    prepare(
      `SELECT client_id, property_id, title, body FROM articles
         WHERE (instr(lower(title), ?1) > 0 OR instr(lower(body), ?1) > 0)
           AND ${readableArticle('?3', '?4')}
         ORDER BY updated_at DESC, id LIMIT ?2`,
    ).bind(needle, limit + found.size, ...draftParams(reader)),
  );
  const hits: Hit[] = [];
  const named = new Set(found);
  for (const row of rows) {
    const type = z.parse(articleNodeTypeSchema, row.property_id === null ? 'client' : 'property');
    const nodeId = row.property_id ?? row.client_id;
    const key = `${type}:${nodeId}`;
    if (named.has(key) || hits.length >= limit) {
      continue;
    }
    const path = await pathFor(db, type, nodeId);
    const name = path?.at(-1)?.name;
    if (name === undefined) {
      // The cascade removes articles with their client or property; a row that
      // outlived its node has no page to open, so it cannot be a hit.
      continue;
    }
    named.add(key);
    const matched = row.title.toLowerCase().includes(needle)
      ? `Article ${row.title}`
      : `Article ${row.title} · ${articleExcerpt(row.body)}`;
    hits.push({ type, id: nodeId, name, matched, href: sectionHref(type, nodeId, 'files') });
  }
  return hits;
}

interface RecordHitRow {
  client_id: string;
  property_id: string | null;
  kind: string;
  name: string;
  identifier: string;
  renewal_notes: string;
}

/**
 * Clients with an expiring record whose name, identifier, or renewal note
 * contains the query, one hit per client ("Record acme.example.com · Domain"),
 * the soonest to expire first. A client already found is left out.
 */
async function recordHits(
  prepare: Prepare,
  db: D1Database,
  needle: string,
  found: ReadonlySet<string>,
  limit: number,
): Promise<Hit[]> {
  const rows = await selectAll<RecordHitRow>(
    prepare(
      `SELECT client_id, property_id, kind, name, identifier, renewal_notes FROM records
         WHERE instr(lower(name), ?1) > 0 OR instr(lower(identifier), ?1) > 0
            OR instr(lower(renewal_notes), ?1) > 0 OR instr(lower(custom_values), ?1) > 0
         ORDER BY expires_on, lower(name), id LIMIT ?2`,
    ).bind(needle, limit + found.size),
  );
  const hits: Hit[] = [];
  const named = new Set(found);
  for (const row of rows) {
    const type = row.property_id === null ? 'client' : 'property';
    const id = row.property_id ?? row.client_id;
    const key = `${type}:${id}`;
    if (named.has(key) || hits.length >= limit) {
      continue;
    }
    const path = await pathFor(db, type, id);
    const name = path?.at(-1)?.name;
    if (name === undefined) {
      continue;
    }
    named.add(key);
    hits.push({
      type,
      id,
      name,
      matched: `Record ${row.name} · ${RECORD_KIND_LABELS[z.parse(recordKindSchema, row.kind)]}`,
      href: sectionHref(type, id, 'files'),
    });
  }
  return hits;
}

/**
 * The type of each device among the hits, by id, asked once for the lot: a
 * device can be a hit by its own columns, a note, a file, or a tag, and the
 * list draws a switch as a switch and a camera as a camera whichever it was.
 */
async function itemTypesOf(db: D1Database, hits: readonly Hit[]): Promise<Map<string, ItemType>> {
  const ids = hits.filter((hit) => hit.type === 'item').map((hit) => hit.id);
  if (ids.length === 0) {
    return new Map();
  }
  const rows = await selectAll<{ id: string; type: string }>(
    db
      .prepare('SELECT id, type FROM items WHERE id IN (SELECT value FROM json_each(?1))')
      .bind(JSON.stringify(ids)),
  );
  return new Map(rows.map((row) => [row.id, z.parse(itemTypeSchema, row.type)]));
}

/** The path from the client down to the node's container (the node itself left off). */
async function containerPath(db: D1Database, hit: Hit): Promise<PathEntry[]> {
  const path = await pathFor(db, hit.type, hit.id);
  return path?.slice(0, -1) ?? [];
}

/**
 * Everything that contains the text, for `reader`: one client's records alone
 * for an account limited to it, and nobody else's draft articles.
 */
export async function search(
  db: D1Database,
  query: string,
  scope: EstateScope,
  reader: Actor,
): Promise<SearchResponse> {
  const prepare = scopedPrepare(db, scope);
  const needle = query.trim().toLowerCase();
  const hits: Hit[] = [];
  for (const source of SOURCES) {
    if (hits.length > SEARCH_RESULT_LIMIT) {
      break;
    }
    hits.push(...(await hitsFrom(prepare, source, needle, SEARCH_RESULT_LIMIT + 1 - hits.length)));
  }
  if (hits.length <= SEARCH_RESULT_LIMIT) {
    const found = new Set(hits.map((hit) => `${hit.type}:${hit.id}`));
    hits.push(
      ...(await contactHits(prepare, db, needle, found, SEARCH_RESULT_LIMIT + 1 - hits.length)),
    );
  }
  if (hits.length <= SEARCH_RESULT_LIMIT) {
    const found = new Set(hits.map((hit) => `${hit.type}:${hit.id}`));
    hits.push(
      ...(await vlanHits(prepare, db, needle, found, SEARCH_RESULT_LIMIT + 1 - hits.length)),
    );
  }
  if (hits.length <= SEARCH_RESULT_LIMIT) {
    const found = new Set(hits.map((hit) => `${hit.type}:${hit.id}`));
    hits.push(
      ...(await wlanHits(prepare, db, needle, found, SEARCH_RESULT_LIMIT + 1 - hits.length)),
    );
  }
  if (hits.length <= SEARCH_RESULT_LIMIT) {
    const found = new Set(hits.map((hit) => `${hit.type}:${hit.id}`));
    hits.push(
      ...(await circuitHits(prepare, db, needle, found, SEARCH_RESULT_LIMIT + 1 - hits.length)),
    );
  }
  if (hits.length <= SEARCH_RESULT_LIMIT) {
    const found = new Set(hits.map((hit) => `${hit.type}:${hit.id}`));
    hits.push(
      ...(await articleHits(
        prepare,
        db,
        needle,
        found,
        SEARCH_RESULT_LIMIT + 1 - hits.length,
        reader,
      )),
    );
  }
  if (hits.length <= SEARCH_RESULT_LIMIT) {
    const found = new Set(hits.map((hit) => `${hit.type}:${hit.id}`));
    hits.push(
      ...(await recordHits(prepare, db, needle, found, SEARCH_RESULT_LIMIT + 1 - hits.length)),
    );
  }
  for (const source of [NOTES, ATTACHMENTS, PHOTO_TAGS, NODE_TAGS, RESPONSIBLE]) {
    if (hits.length > SEARCH_RESULT_LIMIT) {
      break;
    }
    const found = new Set(hits.map((hit) => `${hit.type}:${hit.id}`));
    hits.push(
      ...(await annotationHits(
        prepare,
        db,
        source,
        needle,
        found,
        SEARCH_RESULT_LIMIT + 1 - hits.length,
      )),
    );
  }
  if (hits.length <= SEARCH_RESULT_LIMIT) {
    const found = new Set(hits.map((hit) => `${hit.type}:${hit.id}`));
    hits.push(
      ...(await checklistHits(prepare, db, needle, found, SEARCH_RESULT_LIMIT + 1 - hits.length)),
    );
  }
  if (hits.length <= SEARCH_RESULT_LIMIT) {
    const found = new Set(hits.map((hit) => `${hit.type}:${hit.id}`));
    hits.push(
      ...(await workOrderHits(prepare, db, needle, found, SEARCH_RESULT_LIMIT + 1 - hits.length)),
    );
  }
  if (hits.length <= SEARCH_RESULT_LIMIT) {
    const found = new Set(hits.map((hit) => `${hit.type}:${hit.id}`));
    hits.push(
      ...(await danteHits(prepare, db, needle, found, SEARCH_RESULT_LIMIT + 1 - hits.length)),
    );
  }
  const truncated = hits.length > SEARCH_RESULT_LIMIT;
  const kept = hits.slice(0, SEARCH_RESULT_LIMIT);
  // Search keeps finding archived records, and marks each hit that is one or
  // under one.
  const archived = await archivedIds(db);
  const itemTypes = await itemTypesOf(db, kept);
  const results: SearchResult[] = [];
  for (const hit of kept) {
    const path = await containerPath(db, hit);
    const itemType = hit.type === 'item' ? itemTypes.get(hit.id) : undefined;
    results.push({
      ...hit,
      path,
      archived: archived.has(hit.id) || path.some((entry) => archived.has(entry.id)),
      ...(itemType === undefined ? {} : { itemType }),
    });
  }
  return { results, truncated };
}

// Reading a label. The phone reads a sticker's text with OCR; the Worker finds
// the records the text could name and judges them with the same rules the phone
// uses on its kept offline copy (shared/label-match.ts). The database is asked
// by the values the reading carries, each compared the way the rules compare it
// — a token's skeleton against each serial's and short ID's skeleton, a MAC's
// digits against every MAC, a cable ID as typed or generated — plus every
// device of the property the technician is standing in, so a serial one
// character off can still be found there.

/** A column's skeleton in SQL: upper case, separators gone, confusables classed, as `skeleton()`. */
function skeletonSql(column: string): string {
  let sql = `upper(${column})`;
  for (const separator of SKELETON_SEPARATORS) {
    sql = `replace(${sql}, '${separator}', '')`;
  }
  for (const [from, to] of SKELETON_SUBSTITUTIONS) {
    sql = `replace(${sql}, '${from}', '${to}')`;
  }
  return sql;
}

/** A JSON list bound as a parameter, readable as a set in SQL. */
function inList(parameter: string): string {
  return `(SELECT value FROM json_each(${parameter}))`;
}

interface LabelItemRow {
  id: string;
  name: string;
  identifier: string;
  serial: string;
  mac_address: string;
  extra_macs: string;
  property_id: string;
  client_id: string;
}

interface LabelDropRow {
  id: string;
  label: string;
  identifier: string;
  cable_id: string;
  property_id: string;
  client_id: string;
}

interface LabelPlaceRow {
  id: string;
  name: string;
  identifier: string;
  property_id: string;
  client_id: string;
}

const EXTRA_MAC_DIGITS = hexDigitsSql("json_extract(entry.value, '$.mac')");

/** A device whose serial or short ID has a token's skeleton, or any of whose MACs has its digits. */
const ITEM_PROBE_MATCH = `${skeletonSql('i.serial')} IN ${inList('?1')}
  OR ${skeletonSql('i.identifier')} IN ${inList('?1')}
  OR ${hexDigitsSql('i.mac_address')} IN ${inList('?2')}
  OR EXISTS (SELECT 1 FROM json_each(i.extra_macs) AS entry WHERE ${EXTRA_MAC_DIGITS} IN ${inList('?2')})`;

const LABEL_ITEMS = `SELECT i.id, i.name, i.identifier, i.serial, i.mac_address, i.extra_macs,
    i.property_id, p.client_id
  FROM items i JOIN properties p ON p.id = i.property_id`;

const LABEL_DROPS = `SELECT d.id, d.label, d.identifier, d.cable_id, d.property_id, p.client_id
  FROM cable_drops d JOIN properties p ON p.id = d.property_id`;

/** The MACs a stored extra-MAC list holds. */
function extraMacsOf(json: string): string[] {
  const parsed: unknown = JSON.parse(json);
  return Array.isArray(parsed)
    ? parsed.flatMap((entry: unknown) =>
        isRecord(entry) && typeof entry['mac'] === 'string' ? [entry['mac']] : [],
      )
    : [];
}

/** A candidate with nothing to be found by yet; each kind fills in what it has. */
function blankCandidate(
  type: LabelCandidate['type'],
  row: { id: string; property_id: string; client_id: string; identifier: string },
  name: string,
): LabelCandidate {
  return {
    type,
    id: row.id,
    name,
    path: '',
    propertyId: row.property_id,
    clientId: row.client_id,
    identifier: row.identifier,
    serial: '',
    macs: [],
    cableId: '',
    detail: '',
  };
}

/** Every record the reading's values could name, and every device in the property it was read in. */
async function labelCandidates(
  prepare: Prepare,
  reading: LabelReading,
  propertyId: string | null,
): Promise<LabelCandidate[]> {
  const probes = readingProbes(reading);
  const skeletons = JSON.stringify(probes.skeletons);
  const macs = JSON.stringify(probes.macDigits);
  const cableIds = JSON.stringify(probes.cableIds);
  const items = await selectAll<LabelItemRow>(
    prepare(`${LABEL_ITEMS} WHERE i.property_id = ?3 OR ${ITEM_PROBE_MATCH} LIMIT ?4`).bind(
      skeletons,
      macs,
      propertyId,
      LABEL_CANDIDATE_LIMIT,
    ),
  );
  const drops = await selectAll<LabelDropRow>(
    prepare(
      `${LABEL_DROPS} WHERE d.cable_id IN ${inList('?2')} OR ${skeletonSql('d.cable_id')} IN ${inList('?1')}
         OR ${skeletonSql('d.identifier')} IN ${inList('?1')} LIMIT ?3`,
    ).bind(skeletons, cableIds, LABEL_CANDIDATE_LIMIT),
  );
  const rooms = await selectAll<LabelPlaceRow>(
    prepare(
      `SELECT r.id, r.name, r.identifier, r.property_id, p.client_id
       FROM rooms r JOIN properties p ON p.id = r.property_id
       WHERE ${skeletonSql('r.identifier')} IN ${inList('?1')} LIMIT ?2`,
    ).bind(skeletons, LABEL_CANDIDATE_LIMIT),
  );
  const racks = await selectAll<LabelPlaceRow>(
    prepare(
      `SELECT k.id, k.name, k.identifier, r.property_id, p.client_id
       FROM racks k JOIN rooms r ON r.id = k.room_id JOIN properties p ON p.id = r.property_id
       WHERE ${skeletonSql('k.identifier')} IN ${inList('?1')} LIMIT ?2`,
    ).bind(skeletons, LABEL_CANDIDATE_LIMIT),
  );
  return [
    ...items.map((row) => ({
      ...blankCandidate('item', row, row.name),
      serial: row.serial,
      macs: [row.mac_address, ...extraMacsOf(row.extra_macs)].filter((mac) => mac !== ''),
    })),
    ...drops.map((row) => ({ ...blankCandidate('drop', row, row.label), cableId: row.cable_id })),
    ...rooms.map((row) => blankCandidate('room', row, row.name)),
    ...racks.map((row) => blankCandidate('rack', row, row.name)),
  ];
}

/** "Clinic › Closet › Rack A": where a matched record is, for the pick list. */
async function placeOf(db: D1Database, candidate: LabelCandidate): Promise<string> {
  const path = await pathFor(db, candidate.type, candidate.id);
  return (path ?? [])
    .slice(0, -1)
    .map((entry) => entry.name)
    .join(LABEL_PATH_SEPARATOR);
}

/** "→ AP Lobby": where a matched run goes, so its far end can be checked against the label. */
async function runDetail(db: D1Database, dropId: string): Promise<string> {
  const drop = await getDrop(db, dropId);
  const end = drop?.toNode ?? null;
  if (end === null) {
    return '';
  }
  const far = await pathFor(db, end.type, end.id);
  const name = far?.at(-1)?.name;
  return name === undefined
    ? ''
    : `→ ${name}${end.port === null ? '' : ` port ${String(end.port)}`}`;
}

/**
 * The records a label's text names, judged as the phone judges them: one match,
 * a pick list, or none. `at` is the page the reader was opened on: its property
 * is asked first, then its client; a limited account sees only its own client's
 * records.
 */
export async function labelMatches(
  db: D1Database,
  text: string,
  at: { readonly type: NodeType; readonly id: string } | null,
  confidence: number,
  scope: EstateScope,
): Promise<LabelMatch[]> {
  const prepare = scopedPrepare(db, scope);
  const reading = readLabel(text);
  const here = at === null ? null : await pathFor(db, at.type, at.id);
  const propertyId = here?.find((entry) => entry.type === 'property')?.id ?? null;
  const candidates = await labelCandidates(prepare, reading, propertyId);
  const verdict = matchLabel(
    reading,
    candidates,
    { propertyId, clientId: here?.[0]?.id ?? null },
    confidence,
  );
  const matches =
    verdict.kind === 'one' ? [verdict.match] : verdict.kind === 'several' ? verdict.matches : [];
  const placed: LabelMatch[] = [];
  for (const match of matches) {
    const { candidate } = match;
    placed.push({
      ...match,
      candidate: {
        ...candidate,
        path: await placeOf(db, candidate),
        detail: candidate.type === 'drop' ? await runDetail(db, candidate.id) : '',
      },
    });
  }
  return placed;
}
