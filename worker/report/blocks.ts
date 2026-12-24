// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  CABLE_TYPE_LABELS,
  describeCableTest,
  DROP_STATUS_LABELS,
  TERMINATION_TYPE_LABELS,
} from '../../shared/cable.ts';
import { answerText, stepCounts } from '../../shared/checklists.ts';
import { COMPLETENESS_CHECK_LABELS, gapsOf } from '../../shared/completeness.ts';
import { describeConnection, describeLinkCable } from '../../shared/connections.ts';
import { addressText } from '../../shared/directions.ts';
import { ITEM_TYPE_DEFINITIONS } from '../../shared/item-types.ts';
import { midSentence } from '../../shared/mid-sentence.ts';
import {
  layoutNumbering,
  positionInRack,
  rackLayout,
  rackPositionLabel,
} from '../../shared/rack-layout.ts';
import { describeMounting, MOUNTING_LABEL } from '../../shared/radio.ts';
import { checklistProgress, doneByName } from '../../shared/schemas/checklist.ts';
import { ticketDisplayLabel } from '../../shared/schemas/common.ts';
import { describeExtraMacs, itemStatusTag } from '../../shared/schemas/item.ts';
import { noteAuthor, NOTE_LEVEL_LABELS, orderFlags } from '../../shared/schemas/note.ts';
import {
  PROPERTY_ACCESS_FIELDS,
  PROPERTY_ACCESS_LABELS,
  PROPERTY_KIND_LABELS,
} from '../../shared/schemas/property.ts';
import { rackDimensions } from '../../shared/schemas/rack.ts';
import { RECORD_KIND_LABELS } from '../../shared/schemas/record.ts';
import { reopenedByName, signoffLine } from '../../shared/schemas/signoff.ts';
import { shownName } from '../../shared/schemas/user.ts';
import {
  WORK_ORDER_LINE_KIND_LABELS,
  WORK_ORDER_STATE_LABELS,
  workOrderProgress,
} from '../../shared/schemas/work-order.ts';
import {
  formatCable,
  summarizeProperties,
  summarizeRooms,
  type TreeSummary,
  typeCounts,
} from '../../shared/summary.ts';
import { formatGeneratedAt, madeBy, madeWithLine } from './html.ts';
import type { CableDrop } from '../../shared/schemas/cable-drop.ts';
import type { Item } from '../../shared/schemas/item.ts';
import type { PropertyTree, RoomTree } from '../../shared/schemas/responses.ts';
import type { DocxBlock, HeadingLevel } from '../office/docx.ts';
import type { ReportInput } from './html.ts';

// The report as blocks for a Word document: the same facts the HTML page
// carries, from the same ReportInput, as headings, tables, and lists a person
// can edit on. What only makes sense as a picture — the photos, the drawn floor
// plans, the rack elevations, the wiring map — is counted or named rather than
// drawn, with a line saying where to find it. The audience rule is the page's:
// a client's copy carries no notes, access facts, files, checklists, work
// orders, records, or inventory.

const ROOM_LEVEL: HeadingLevel = 3;

function heading(level: HeadingLevel, text: string): DocxBlock {
  return { kind: 'heading', level, text };
}

function paragraph(text: string, muted = false): DocxBlock {
  return { kind: 'paragraph', text, muted };
}

function withIdentifier(name: string, identifier: string): string {
  return identifier === '' ? name : `${name} (${identifier})`;
}

function glance(summary: TreeSummary, title: string): DocxBlock[] {
  const rows: string[][] = [
    ['Rooms', String(summary.rooms)],
    ['Racks', String(summary.racks)],
    ['Devices', String(summary.items)],
    ['Cable runs', String(summary.drops)],
    ['Cable used', formatCable(summary)],
  ];
  if (summary.rackUnits > 0) {
    rows.push(['Rack space', `${String(summary.rackUnitsUsed)} of ${String(summary.rackUnits)}U`]);
  }
  for (const entry of typeCounts(summary)) {
    rows.push([entry.label, String(entry.count)]);
  }
  return [{ kind: 'table', header: [title, ''], rows }];
}

function contacts(nodeId: string, input: ReportInput): DocxBlock[] {
  const list = input.contacts.get(nodeId) ?? [];
  return list.length === 0
    ? []
    : [
        {
          kind: 'table',
          header: ['Contact', 'Role', 'Phone', 'Email'],
          rows: list.map((contact) => [
            contact.preferred ? `${contact.name} (preferred)` : contact.name,
            contact.role,
            contact.phone,
            contact.email,
          ]),
        },
      ];
}

function internal(input: ReportInput): boolean {
  return input.audience === 'internal';
}

function ticketTag(ticketRef: string, ticketUrl: string): string {
  const label = ticketDisplayLabel(ticketRef, ticketUrl);
  return label === '' ? '' : ` [Ticket ${label}]`;
}

function notes(nodeId: string, input: ReportInput): DocxBlock[] {
  const list = internal(input) ? (input.notes.get(nodeId) ?? []) : [];
  return list.length === 0
    ? []
    : [
        {
          kind: 'list',
          items: list.map(
            (note) =>
              `${noteAuthor(note)}${ticketTag(note.ticketRef, note.ticketUrl)}: ${note.body}`,
          ),
        },
      ];
}

/**
 * The flags pinned on the node, first under its heading and led by their level
 * in words, as the HTML report prints them.
 */
function flags(nodeId: string, input: ReportInput, subject = ''): DocxBlock[] {
  const list = internal(input)
    ? orderFlags((input.notes.get(nodeId) ?? []).filter((note) => note.pinned))
    : [];
  return list.map((note) =>
    paragraph(
      `${subject === '' ? '' : `${subject} — `}${NOTE_LEVEL_LABELS[note.level]} flag (${noteAuthor(note)}${ticketTag(note.ticketRef, note.ticketUrl)}): ${note.body}`,
    ),
  );
}

function files(nodeId: string, input: ReportInput): DocxBlock[] {
  const list = internal(input) ? (input.files.get(nodeId) ?? []) : [];
  return list.length === 0
    ? []
    : [paragraph(`Files: ${list.map((file) => file.title || file.filename).join(', ')}`, true)];
}

function annotations(nodeId: string, input: ReportInput): DocxBlock[] {
  const lines = internal(input) ? (input.annotations?.get(nodeId) ?? []) : [];
  return lines.length === 0 ? [] : [paragraph(lines.join(' · '), true)];
}

/** Photos are pictures; the document says how many and where they are. */
function photoCount(nodeIds: readonly string[], input: ReportInput): number {
  return nodeIds.reduce((sum, nodeId) => sum + (input.photos.get(nodeId)?.length ?? 0), 0);
}

function nodeIdsUnder(rooms: readonly RoomTree[]): string[] {
  return rooms.flatMap((tree) => [
    tree.room.id,
    ...tree.items.map((item) => item.id),
    ...tree.racks.flatMap((rack) => [rack.rack.id, ...rack.items.map((item) => item.id)]),
    ...tree.drops.map((drop) => drop.id),
    ...nodeIdsUnder(tree.rooms),
  ]);
}

function itemRow(item: Item, input: ReportInput, position: string): string[] {
  return [
    withIdentifier(item.name, item.identifier),
    ITEM_TYPE_DEFINITIONS[item.type].label,
    [item.make, item.model].filter((part) => part !== '').join(' '),
    item.serial,
    item.ipAddress,
    // The main MAC, then the device's others, in the one column.
    [item.macAddress, describeExtraMacs(item.extraMacs)].filter((part) => part !== '').join(', '),
    item.firmware,
    itemStatusTag(item),
    position,
    input.power.get(item.id)?.fedBy ?? '',
  ];
}

const ITEM_HEADER = [
  'Device',
  'Type',
  'Make and model',
  'Serial',
  'IP address',
  'MAC address',
  'Firmware',
  'Status',
  'Position',
  'Power',
];

/**
 * How an access point hangs as its own line. It is not a column, because only a
 * wireless device has one and a blank column on every other device would be
 * noise; a device with nothing recorded gets no line.
 */
function mounting(item: Item): DocxBlock[] {
  const line = describeMounting(item.details);
  return line === '' ? [] : [paragraph(`${item.name} ${midSentence(MOUNTING_LABEL)}: ${line}`)];
}

/** The devices as a table, then each device's mounting, links, notes, and files as lines. */
function itemsBlocks(
  items: readonly Item[],
  input: ReportInput,
  positionOf: (item: Item) => string,
): DocxBlock[] {
  if (items.length === 0) {
    return [];
  }
  const blocks: DocxBlock[] = [
    {
      kind: 'table',
      header: ITEM_HEADER,
      rows: items.map((item) => itemRow(item, input, positionOf(item))),
    },
  ];
  for (const item of items) {
    blocks.push(...flags(item.id, input), ...mounting(item));
    const links = (input.links.get(item.id) ?? []).map((view) => {
      const cable = describeLinkCable(view);
      return `${item.name}: ${describeConnection(view)}${cable === '' ? '' : ` — ${cable}`}`;
    });
    if (links.length > 0) {
      blocks.push({ kind: 'list', items: links });
    }
    blocks.push(...annotations(item.id, input), ...notes(item.id, input), ...files(item.id, input));
  }
  return blocks;
}

function dropLength(drop: CableDrop): string {
  return drop.lengthValue === null ? '' : `${String(drop.lengthValue)} ${drop.lengthUnit}`;
}

function endName(drop: CableDrop, input: ReportInput, which: 'fromNode' | 'toNode'): string {
  const node = drop[which];
  const name = node === null ? '' : (input.nodeNames.get(node.id) ?? '');
  const port = node?.port ?? null;
  const named = port === null ? name : `${name} port ${String(port)}`;
  return which === 'fromNode'
    ? [drop.fromLocationText, named].filter((part) => part !== '').join(' — ')
    : named;
}

function dropsBlocks(drops: readonly CableDrop[], input: ReportInput): DocxBlock[] {
  if (drops.length === 0) {
    return [];
  }
  return [
    {
      kind: 'table',
      header: [
        'Cable ID',
        'Label',
        'Length',
        'Cable',
        'Termination',
        'Status',
        'From',
        'To',
        'Test',
      ],
      rows: drops.map((drop) => [
        drop.cableId,
        withIdentifier(drop.label, drop.identifier),
        dropLength(drop),
        CABLE_TYPE_LABELS[drop.cableType],
        TERMINATION_TYPE_LABELS[drop.terminationType],
        DROP_STATUS_LABELS[drop.status],
        endName(drop, input, 'fromNode'),
        endName(drop, input, 'toNode'),
        describeCableTest(drop),
      ]),
    },
    // A run is a table row, so its flags follow the table, each naming its run.
    ...drops.flatMap((drop) => flags(drop.id, input, drop.label)),
  ];
}

function roomBlocks(tree: RoomTree, input: ReportInput): DocxBlock[] {
  const facts = [
    tree.room.spaceType === 'external' ? 'external location' : '',
    tree.room.floor === '' ? '' : `floor ${tree.room.floor}`,
  ]
    .filter((part) => part !== '')
    .join(', ');
  const blocks: DocxBlock[] = [
    heading(ROOM_LEVEL, withIdentifier(tree.room.name, tree.room.identifier)),
    ...flags(tree.room.id, input),
    ...(facts === '' ? [] : [paragraph(facts, true)]),
    ...annotations(tree.room.id, input),
    ...notes(tree.room.id, input),
    ...files(tree.room.id, input),
    ...itemsBlocks(tree.items, input, () => ''),
  ];
  for (const rack of tree.racks) {
    const layout = rackLayout(rack.rack.units, rack.items);
    const size = rackDimensions(rack.rack);
    blocks.push(
      heading(
        ROOM_LEVEL,
        `Rack: ${withIdentifier(rack.rack.name, rack.rack.identifier)}${size === '' ? '' : ` (${size})`}`,
      ),
      ...flags(rack.rack.id, input),
      ...annotations(rack.rack.id, input),
      ...notes(rack.rack.id, input),
      ...files(rack.rack.id, input),
      ...(rack.items.length === 0
        ? [paragraph('Nothing mounted.', true)]
        : itemsBlocks(rack.items, input, (item) => {
            const position = positionInRack(layout, item.id);
            return position === null
              ? ''
              : rackPositionLabel(position, layoutNumbering(layout, rack.rack.numbering));
          })),
    );
  }
  blocks.push(...dropsBlocks(tree.drops, input));
  for (const room of tree.rooms) {
    blocks.push(...roomBlocks(room, input));
  }
  if (
    tree.items.length === 0 &&
    tree.racks.length === 0 &&
    tree.drops.length === 0 &&
    tree.rooms.length === 0
  ) {
    blocks.push(paragraph('Nothing recorded in this room.', true));
  }
  return blocks;
}

function accessFacts(tree: PropertyTree, input: ReportInput): DocxBlock[] {
  if (!internal(input)) {
    return [];
  }
  const rows = PROPERTY_ACCESS_FIELDS.filter((key) => tree.property[key] !== '').map((key) => [
    PROPERTY_ACCESS_LABELS[key],
    tree.property[key],
  ]);
  return rows.length === 0 ? [] : [{ kind: 'table', header: ['Getting in', ''], rows }];
}

function vlans(propertyId: string, input: ReportInput): DocxBlock[] {
  const list = input.vlans.get(propertyId) ?? [];
  return list.length === 0
    ? []
    : [
        {
          kind: 'table',
          header: ['VLAN', 'Name', 'Subnet', 'Gateway', 'Purpose'],
          rows: list.map((vlan) => [
            String(vlan.tag),
            vlan.name,
            vlan.subnet,
            vlan.gateway,
            vlan.purpose,
          ]),
        },
      ];
}

/**
 * The customer sign-off of a checklist or work order as a line of text: the
 * signature itself is drawn on the page and in the PDF.
 */
function signoffLines(recordId: string, input: ReportInput): DocxBlock[] {
  return (input.signoffs?.get(recordId) ?? []).map(({ signoff }) =>
    paragraph(
      signoff.reopenedAt === null
        ? `Customer sign-off — ${signoffLine(signoff)}, ${formatGeneratedAt(signoff.signedAt)}`
        : `Earlier sign-off — ${signoffLine(signoff)}, ${formatGeneratedAt(signoff.signedAt)}; re-opened by ${reopenedByName(signoff)}: ${signoff.reopenReason}`,
      signoff.reopenedAt !== null,
    ),
  );
}

function checklists(propertyId: string, input: ReportInput): DocxBlock[] {
  const lists = internal(input) ? (input.checklists.get(propertyId) ?? []) : [];
  if (lists.length === 0) {
    return [];
  }
  const blocks: DocxBlock[] = [heading(ROOM_LEVEL, 'Checklists')];
  for (const { checklist, items } of lists) {
    blocks.push(
      paragraph(
        `${checklist.name} — ${checklistProgress(stepCounts(items))}, made by ${shownName(checklist)}`,
      ),
      {
        kind: 'table',
        // The step's photo is printed on the page and in the PDF; the Word
        // copy says one is attached, as it does for every other drawing.
        header: ['Done', 'Step', 'Answer', 'Photo', 'By', 'Note'],
        rows: items.map((item) => [
          item.na ? 'N/A' : item.done ? '✓' : '',
          item.text,
          answerText(item),
          item.photoId === null ? '' : 'Attached',
          item.done ? doneByName(item) : '',
          item.note,
        ]),
      },
      ...signoffLines(checklist.id, input),
    );
  }
  return blocks;
}

function workOrders(propertyId: string, input: ReportInput): DocxBlock[] {
  const orders = internal(input) ? (input.workOrders?.get(propertyId) ?? []) : [];
  if (orders.length === 0) {
    return [];
  }
  const blocks: DocxBlock[] = [heading(ROOM_LEVEL, 'Work orders')];
  for (const { workOrder, lines } of orders) {
    const done = lines.filter((line) => line.done).length;
    blocks.push(
      paragraph(
        [
          workOrder.title,
          WORK_ORDER_STATE_LABELS[workOrder.state],
          ticketDisplayLabel(workOrder.ticketRef, workOrder.ticketUrl) === ''
            ? ''
            : `Ticket ${ticketDisplayLabel(workOrder.ticketRef, workOrder.ticketUrl)}`,
          workOrder.scheduledOn ?? '',
          workOrder.assignee,
          workOrderProgress({ done, total: lines.length }),
        ]
          .filter((part) => part !== '')
          .join(' — '),
      ),
    );
    if (lines.length > 0) {
      blocks.push({
        kind: 'table',
        header: ['Done', 'Kind', 'What', 'Note'],
        rows: lines.map((line) => [
          line.done ? '✓' : '',
          WORK_ORDER_LINE_KIND_LABELS[line.kind],
          line.subject.name,
          line.note,
        ]),
      });
    }
    blocks.push(...signoffLines(workOrder.id, input));
  }
  return blocks;
}

function danteBlocks(propertyId: string, input: ReportInput): DocxBlock[] {
  const routes = input.danteRoutes?.get(propertyId);
  if (routes === undefined || routes.length === 0) {
    return [];
  }
  return [
    heading(ROOM_LEVEL, 'Dante audio routing'),
    {
      kind: 'table',
      header: [
        'TX device',
        'TX channel',
        'RX device',
        'RX channel',
        'Format',
        internal(input) ? 'Notes' : 'Flow',
      ],
      rows: routes.map((route) => [
        route.txDevice,
        route.txChannel,
        route.rxDevice,
        route.rxChannel,
        [route.sampleRate, route.encoding].filter((part) => part !== '').join(' · '),
        internal(input)
          ? [route.multicastFlow === '' ? '' : `Flow: ${route.multicastFlow}`, route.notes]
              .filter((part) => part !== '')
              .join(' — ')
          : route.multicastFlow,
      ]),
    },
  ];
}

function records(propertyId: string | null, input: ReportInput): DocxBlock[] {
  const list = internal(input)
    ? (input.records ?? []).filter((record) => (record.propertyId ?? null) === propertyId)
    : [];
  return list.length === 0
    ? []
    : [
        heading(ROOM_LEVEL, 'Records'),
        {
          kind: 'table',
          header: ['Kind', 'Name', 'Identifier', 'Expires', 'Renewal notes'],
          rows: list.map((record) => [
            RECORD_KIND_LABELS[record.kind],
            record.name,
            record.identifier,
            record.expiresOn,
            record.renewalNotes,
          ]),
        },
      ];
}

function inventory(propertyId: string, input: ReportInput): DocxBlock[] {
  const items = internal(input) ? (input.inventory?.get(propertyId) ?? []) : [];
  return items.length === 0
    ? []
    : [heading(ROOM_LEVEL, 'Unplaced devices'), ...itemsBlocks(items, input, () => '')];
}

function propertyBlocks(tree: PropertyTree, input: ReportInput): DocxBlock[] {
  const kind = PROPERTY_KIND_LABELS[tree.property.kind];
  const address = addressText(tree.property);
  const photos = photoCount([tree.property.id, ...nodeIdsUnder(tree.rooms)], input);
  return [
    heading(2, withIdentifier(tree.property.name, tree.property.identifier)),
    ...flags(tree.property.id, input),
    paragraph([kind, address].filter((part) => part !== '').join(' · '), true),
    ...contacts(tree.property.id, input),
    ...accessFacts(tree, input),
    ...vlans(tree.property.id, input),
    ...annotations(tree.property.id, input),
    ...notes(tree.property.id, input),
    ...files(tree.property.id, input),
    ...(photos === 0
      ? []
      : [
          paragraph(
            `${String(photos)} ${photos === 1 ? 'photo' : 'photos'} recorded under this property; the page and the PDF carry the pictures.`,
            true,
          ),
        ]),
    ...glance(
      summarizeRooms(tree.rooms, input.inventory?.get(tree.property.id) ?? []),
      'This property at a glance',
    ),
    ...tree.rooms.flatMap((room) => roomBlocks(room, input)),
    ...inventory(tree.property.id, input),
    ...checklists(tree.property.id, input),
    ...workOrders(tree.property.id, input),
    ...danteBlocks(tree.property.id, input),
    ...records(tree.property.id, input),
  ];
}

/** Every run in the scope with the flag each end should wear, as the page's cabling index. */
function cabling(input: ReportInput): DocxBlock[] {
  const drops = input.properties.flatMap((property) => allDrops(property.rooms));
  if (drops.length === 0) {
    return [];
  }
  return [
    heading(2, 'Cable IDs and labels'),
    {
      kind: 'table',
      header: ['Cable ID', 'Label', 'Cable', 'Near-end label', 'Far-end label'],
      rows: drops.map((drop) => {
        const near = endName(drop, input, 'fromNode');
        const far = endName(drop, input, 'toNode');
        return [
          drop.cableId,
          withIdentifier(drop.label, drop.identifier),
          CABLE_TYPE_LABELS[drop.cableType],
          `${drop.cableId} → ${far === '' ? drop.label : far}`,
          `${drop.cableId} → ${near === '' ? drop.label : near}`,
        ];
      }),
    },
  ];
}

function allDrops(rooms: readonly RoomTree[]): CableDrop[] {
  return rooms.flatMap((room) => [...room.drops, ...allDrops(room.rooms)]);
}

/** Each property's documentation score and its gaps, as the cover lines say them. */
function completeness(input: ReportInput): DocxBlock[] {
  return input.properties.flatMap((tree) => {
    const score = input.completeness?.get(tree.property.id);
    if (score === undefined) {
      return [];
    }
    const gaps = gapsOf(score).map(
      (gap) => `${COMPLETENESS_CHECK_LABELS[gap.key]}: ${String(gap.total - gap.done)}`,
    );
    return [
      paragraph(
        `${tree.property.name}: ${String(score.percent)}% documented${gaps.length === 0 ? '' : ` — ${gaps.join('; ')}`}`,
      ),
    ];
  });
}

/** The whole report as document blocks. */
export function reportBlocks(input: ReportInput): DocxBlock[] {
  const drawn = [
    input.topology === '' ? '' : 'the topology map',
    input.wiring === '' ? '' : 'the wiring map',
    input.floorPlans.size === 0 ? '' : 'the drawn floor plans',
    input.panelSchedule.length === 0 ? '' : 'the patch schedule',
  ].filter((part) => part !== '');
  return [
    ...(input.branding.company === '' ? [] : [paragraph(input.branding.company)]),
    heading(1, input.title),
    paragraph(`Generated ${formatGeneratedAt(input.generatedAt)} by ${madeBy(input)}.`, true),
    ...(input.branding.cover === '' ? [] : [paragraph(input.branding.cover)]),
    ...(input.banner === '' ? [] : [paragraph(input.banner, true)]),
    ...flags(input.client.id, input),
    ...completeness(input),
    ...(drawn.length === 0
      ? []
      : [
          paragraph(
            `Drawn on the page and in the PDF, not here: ${drawn.join(', ')}. The tables below carry every fact those drawings are made from.`,
            true,
          ),
        ]),
    ...contacts(input.client.id, input),
    ...annotations(input.client.id, input),
    ...notes(input.client.id, input),
    ...files(input.client.id, input),
    ...glance(summarizeProperties(input.properties), 'At a glance'),
    ...records(null, input),
    ...input.properties.flatMap((property) => propertyBlocks(property, input)),
    ...(input.sections.cabling ? cabling(input) : []),
    ...(input.branding.footer === '' ? [] : [paragraph(input.branding.footer, true)]),
    ...(input.madeWith === true ? [paragraph(madeWithLine(input.appName), true)] : []),
  ];
}
