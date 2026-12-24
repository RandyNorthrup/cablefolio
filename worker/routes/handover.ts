// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import {
  CABLE_TYPE_LABELS,
  TERMINATION_TYPE_LABELS,
  TEST_RESULT_LABELS,
} from '../../shared/cable.ts';
import { indexClient } from '../../shared/connections.ts';
import { FILES_ZIP_MAX_BYTES, FILES_ZIP_MAX_FILES } from '../../shared/constants.ts';
import { type CsvCell, csvFile } from '../../shared/csv.ts';
import { ITEM_TYPE_DEFINITIONS } from '../../shared/item-types.ts';
import { LABEL_PATH_SEPARATOR } from '../../shared/labels.ts';
import { plural } from '../../shared/plural.ts';
import {
  parseSections,
  SECTIONS_PARAM,
  UnknownSectionError,
} from '../../shared/report-settings.ts';
import { safeFileName, TABLE_HEADERS } from '../../shared/report.ts';
import { isPortalAccount } from '../../shared/roles.ts';
import {
  attachmentLabel,
  formatFileSize,
  INVOICE_KIND,
  isMediaKind,
} from '../../shared/schemas/attachment.ts';
import {
  READING_RESULT_LABELS,
  WIREMAP_RESULT_LABELS,
} from '../../shared/schemas/cable-reading.ts';
import { effectiveSupportEnd, modelKey, supportEndText } from '../../shared/schemas/item-preset.ts';
import { ITEM_STATUS_LABELS, type Item } from '../../shared/schemas/item.ts';
import { SIGNOFF_METHOD_LABELS } from '../../shared/schemas/signoff.ts';
import { shownName } from '../../shared/schemas/user.ts';
import { nodePaths, walkRooms } from '../../shared/tree.ts';
import { listStoredAttachmentsUnder, type StoredAttachment } from '../db/attachments.ts';
import { listReadingsByProperty } from '../db/cable-readings.ts';
import { listChecklistsUnder } from '../db/checklists.ts';
import { listConnectionsByClient } from '../db/connections.ts';
import { listModelLifecycles } from '../db/item-presets.ts';
import { getProperty } from '../db/properties.ts';
import { listSignoffsUnder, type StoredSignoff } from '../db/signoffs.ts';
import { clientTree } from '../db/tree.ts';
import { listWorkOrdersUnder } from '../db/work-orders.ts';
import { invalid, notFound, tooLarge } from '../http/errors.ts';
import { PDF_QUOTA, perAccountQuota } from '../http/quota.ts';
import { docxDocument } from '../office/docx.ts';
import { ArchiveNames } from '../office/zip-names.ts';
import { type ZipStreamEntry, zipStoredStream } from '../office/zip.ts';
import { reportBlocks } from '../report/blocks.ts';
import { loadReport, PORTAL_REPORT } from '../report/data.ts';
import { buildReportHtml } from '../report/html.ts';
import { renderPdf } from '../report/pdf.ts';
import { audit } from './audit.ts';
import { endName, panelScheduleRows, placedEquipmentRows, placedItems, placesOf } from './csv.ts';
import type { CableDrop } from '../../shared/schemas/cable-drop.ts';
import type { PathEntry } from '../../shared/schemas/common.ts';
import type { ClientTree, PropertyTree } from '../../shared/schemas/responses.ts';
import type { AppEnv } from '../app-env.ts';

// One-click client-ready handover pack:
//   GET /api/properties/:id/handover.zip
// Bundles the client-audience as-built report (HTML, Word, and PDF when
// Browser Rendering is available), equipment matrix, cable schedule with
// rolled-up test results, detailed tester readings (with calibration dates),
// patch-panel schedule, warranties & model end-of-support table (never wholesale
// purchase cost), customer sign-offs (plus drawn signature images), and for
// staff downloads every current attachment (configs, manuals, plans) but the
// vendor invoices and the team's voice and video memos, streamed straight from
// R2. Never includes device credentials, vault secrets,
// access codes, internal staff notes (a tester's on a reading and a manager's
// reason for re-opening a sign-off among them), or wholesale invoices. Portal accounts
// receive only portal-authorized data (checklist sign-offs, no staff files).

export const handoverRoutes = new Hono<AppEnv>();

const HANDOVER_PATH = '/properties/:id/handover.zip';
const ENCODER = new TextEncoder();
const ABOVE_FOLDERS = 2;
const CONTENTS_NAME = 'Contents.csv';
const CONTENTS_HEADER = [
  'Path in the zip',
  'Section',
  'Where',
  'Description',
  'Recorded',
  'Size (bytes)',
  'Status',
] as const;

const CABLE_TESTS_HEADER = [
  'Cable ID',
  'Label',
  'Room',
  'From',
  'To',
  'From port',
  'Cable type',
  'Termination',
  'Planned length',
  'Unit',
  'Color',
  'Status',
  'Test result',
  'Tested on',
  'Measured length',
  'Short ID',
] as const;

const READINGS_HEADER = [
  'Cable ID',
  'Label',
  'Room',
  'Tested on',
  'Tested at',
  'Result',
  'Wire map',
  'Measured length',
  'Unit',
  'NEXT margin (dB)',
  'Insertion loss (dB)',
  'Tester',
  'Calibrated on',
] as const;

const WARRANTY_HEADER_STAFF = [
  'Device',
  'Short ID',
  'Type',
  'Make',
  'Model',
  'Serial',
  'Status',
  'Room',
  'Rack',
  'Purchased',
  'Installed',
  'Warranty ends',
  'Support ends',
  'Model end of sale',
  'Decommissioned',
  'Supplier',
  'Order reference',
  'PO number',
] as const;

const STAFF_ONLY_WARRANTY_COLUMNS = 3;
const WARRANTY_HEADER_PORTAL = WARRANTY_HEADER_STAFF.slice(0, -STAFF_ONLY_WARRANTY_COLUMNS);

const SIGNOFF_HEADER = [
  'Record kind',
  'Record title',
  'State',
  'Signer name',
  'Signer role',
  'Method',
  'Signed at',
  'Recorded by',
  'Reopened at',
  'Signature file',
] as const;

const IMAGE_EXT: Readonly<Record<string, string>> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
};

const INCLUDED = 'Included';
const MISSING = 'Missing from storage; not in the zip';

function whereText(path: readonly PathEntry[]): string {
  const below = path.slice(ABOVE_FOLDERS);
  return (below.length === 0 ? path.slice(-1) : below)
    .map((entry) => entry.name)
    .join(LABEL_PATH_SEPARATOR);
}

function cableScheduleWithTests(
  tree: ClientTree,
  property: PropertyTree,
): {
  readonly rows: CsvCell[][];
  readonly dropIndex: Map<string, { readonly drop: CableDrop; readonly room: string }>;
} {
  const index = indexClient(tree);
  const places = placesOf(property);
  const rows: CsvCell[][] = [];
  const dropIndex = new Map<string, { readonly drop: CableDrop; readonly room: string }>();
  walkRooms(property.rooms, property.property.id, (branch) => {
    const roomName = places.rooms.get(branch.room.id) ?? branch.room.name;
    for (const drop of branch.drops) {
      dropIndex.set(drop.id, { drop, room: roomName });
      const to = endName(index, drop.toNode, '');
      const toPort = drop.toNode?.port ?? null;
      rows.push([
        drop.cableId,
        drop.label,
        roomName,
        endName(index, drop.fromNode, drop.fromLocationText),
        toPort === null ? to : `${to} port ${String(toPort)}`,
        drop.fromNode?.port ?? null,
        CABLE_TYPE_LABELS[drop.cableType],
        TERMINATION_TYPE_LABELS[drop.terminationType],
        drop.lengthValue,
        drop.lengthValue === null && drop.measuredLength === null ? '' : drop.lengthUnit,
        drop.color ?? '',
        drop.status,
        drop.testResult === '' ? '' : TEST_RESULT_LABELS[drop.testResult],
        drop.testedOn ?? '',
        drop.measuredLength,
        drop.identifier,
      ]);
    }
  });
  return { rows, dropIndex };
}

function warrantyRows(
  property: PropertyTree,
  items: readonly Item[],
  models: Awaited<ReturnType<typeof listModelLifecycles>>,
  portal: boolean,
): CsvCell[][] {
  const places = placesOf(property);
  return items.map((item) => {
    const rack = item.rackId === null ? null : (places.racks.get(item.rackId) ?? null);
    const room = rack === null ? (places.rooms.get(item.roomId ?? '') ?? '') : rack.room;
    const model = models.get(modelKey(item));
    const support = supportEndText(effectiveSupportEnd(item, models), (day) => day);
    const base: CsvCell[] = [
      item.name,
      item.identifier,
      ITEM_TYPE_DEFINITIONS[item.type].label,
      item.make,
      item.model,
      item.serial,
      ITEM_STATUS_LABELS[item.status],
      room,
      rack === null ? '' : rack.name,
      item.purchasedOn ?? '',
      item.installedOn ?? '',
      item.warrantyEnds ?? '',
      support,
      model?.saleEnds ?? '',
      item.decommissionedOn ?? '',
    ];
    return portal ? base : [...base, item.supplier, item.orderRef, item.poNumber];
  });
}

interface StaticArtifact {
  readonly path: string;
  readonly section: string;
  readonly description: string;
  readonly bytes: Uint8Array;
}

interface PlannedAttachment {
  readonly path: string;
  readonly key: string;
  readonly where: string;
  readonly description: string;
  readonly when: string;
  readonly sizeBytes: number;
}

interface PlannedSignature {
  readonly path: string;
  readonly key: string;
  readonly title: string;
  readonly when: string;
}

/** Files that stay out of the pack, by how many and what they are. */
interface LeftOut {
  readonly count: number;
  readonly one: string;
  readonly many: string;
}

async function* handoverEntries(options: {
  readonly bucket: R2Bucket;
  readonly propertyName: string;
  readonly made: Date;
  readonly madeIso: string;
  readonly artifacts: readonly StaticArtifact[];
  readonly skippedPdfReason: string | null;
  readonly excluded: readonly LeftOut[];
  readonly signatures: readonly PlannedSignature[];
  readonly attachments: readonly PlannedAttachment[];
}): AsyncGenerator<ZipStreamEntry> {
  const contents: CsvCell[][] = [];
  for (const item of options.artifacts) {
    yield { name: item.path, modified: options.made, data: item.bytes };
    contents.push([
      item.path,
      item.section,
      options.propertyName,
      item.description,
      options.madeIso,
      item.bytes.byteLength,
      INCLUDED,
    ]);
  }
  if (options.skippedPdfReason !== null) {
    contents.push([
      'As-built-report.pdf',
      'As-built report',
      options.propertyName,
      'Printed PDF version of As-built-report.html',
      options.madeIso,
      0,
      `Omitted: ${options.skippedPdfReason}`,
    ]);
  }
  for (const sig of options.signatures) {
    const object = await options.bucket.get(sig.key);
    contents.push([
      sig.path,
      'Sign-off signature',
      options.propertyName,
      sig.title,
      sig.when,
      object?.size ?? 0,
      object === null ? MISSING : INCLUDED,
    ]);
    if (object !== null) {
      yield { name: sig.path, modified: new Date(sig.when), data: object.body };
    }
  }
  for (const file of options.attachments) {
    const object = await options.bucket.get(file.key);
    contents.push([
      file.path,
      'Attachment',
      file.where,
      file.description,
      file.when,
      file.sizeBytes,
      object === null ? MISSING : INCLUDED,
    ]);
    if (object !== null) {
      yield { name: file.path, modified: new Date(file.when), data: object.body };
    }
  }
  for (const { count, one, many } of options.excluded) {
    if (count > 0) {
      contents.push([
        '',
        'Attachment',
        options.propertyName,
        `${plural(count, one, many)} excluded from client handover pack`,
        options.madeIso,
        0,
        `Excluded (${one})`,
      ]);
    }
  }
  yield {
    name: CONTENTS_NAME,
    modified: options.made,
    data: ENCODER.encode(csvFile(CONTENTS_HEADER, contents)),
  };
}

function planAttachments(
  names: ArchiveNames,
  paths: ReadonlyMap<string, PathEntry[]>,
  storedList: readonly StoredAttachment[],
): {
  readonly planned: PlannedAttachment[];
  readonly excluded: LeftOut[];
  readonly totalBytes: number;
} {
  const planned: PlannedAttachment[] = [];
  let invoiceCount = 0;
  let memoCount = 0;
  let totalBytes = 0;
  for (const stored of storedList) {
    if (stored.attachment.kind === INVOICE_KIND) {
      invoiceCount += 1;
      continue;
    }
    // What a technician said or filmed on site is a note, spoken rather than written.
    if (isMediaKind(stored.attachment.kind)) {
      memoCount += 1;
      continue;
    }
    const path = paths.get(stored.attachment.nodeId);
    if (path === undefined) {
      continue;
    }
    const sub = names.folderOf(path.slice(ABOVE_FOLDERS));
    const folder = sub === '' ? 'files' : `files/${sub}`;
    planned.push({
      path: names.fileIn(folder, stored.attachment.filename, 'File'),
      key: stored.r2Key,
      where: whereText(path),
      description: attachmentLabel(stored.attachment),
      when: stored.attachment.createdAt,
      sizeBytes: stored.attachment.sizeBytes,
    });
    totalBytes += stored.attachment.sizeBytes;
  }
  return {
    planned,
    excluded: [
      { count: invoiceCount, one: 'vendor invoice', many: 'vendor invoices' },
      { count: memoCount, one: 'voice or video memo', many: 'voice and video memos' },
    ],
    totalBytes,
  };
}

function buildSignoffs(
  names: ArchiveNames,
  stored: readonly StoredSignoff[],
  checklistNames: ReadonlyMap<string, string>,
  workOrderNames: ReadonlyMap<string, string>,
  portal: boolean,
): { readonly rows: CsvCell[][]; readonly signatures: PlannedSignature[] } {
  const rows: CsvCell[][] = [];
  const signatures: PlannedSignature[] = [];
  for (const entry of stored) {
    const { signoff, imageKey } = entry;
    const isChecklist = signoff.checklistId !== null;
    if (portal && !isChecklist) {
      continue;
    }
    const kind = isChecklist ? 'Checklist' : 'Work order';
    const title =
      signoff.checklistId === null
        ? (workOrderNames.get(signoff.workOrderId ?? '') ?? 'Work order')
        : (checklistNames.get(signoff.checklistId) ?? 'Checklist');
    let sigPath = '';
    if (imageKey !== null && signoff.contentType !== null) {
      const ext = IMAGE_EXT[signoff.contentType] ?? '.png';
      sigPath = names.fileIn('signoffs', `${title}-${signoff.signerName}${ext}`, 'signature');
      signatures.push({
        path: sigPath,
        key: imageKey,
        title: `${kind}: ${title} (${signoff.signerName})`,
        when: signoff.signedAt,
      });
    }
    rows.push([
      kind,
      title,
      signoff.reopenedAt === null ? 'Standing' : 'Reopened',
      signoff.signerName,
      signoff.signerRole,
      SIGNOFF_METHOD_LABELS[signoff.method],
      signoff.signedAt,
      shownName(signoff),
      signoff.reopenedAt ?? '',
      sigPath,
    ]);
  }
  return { rows, signatures };
}

// The pack renders the report's PDF, so it spends the same hourly allowance.
handoverRoutes.use(HANDOVER_PATH, perAccountQuota(PDF_QUOTA));

handoverRoutes.get(HANDOVER_PATH, async (c) => {
  const propertyId = c.req.param('id');
  let sections;
  try {
    sections = parseSections(c.req.query(SECTIONS_PARAM));
  } catch (error) {
    if (error instanceof UnknownSectionError) {
      throw invalid(error.message);
    }
    throw error;
  }

  const property = await getProperty(c.env.DB, propertyId);
  const tree = property === null ? null : await clientTree(c.env.DB, property.clientId);
  const branch = tree?.properties.find((entry) => entry.property.id === propertyId);
  if (property === null || tree === null || branch === undefined) {
    throw notFound('Property');
  }

  const portal = isPortalAccount(c.get('user').role);
  const rawAttachments = portal
    ? []
    : await listStoredAttachmentsUnder(c.env.DB, 'property', property.id, FILES_ZIP_MAX_FILES + 1);
  if (rawAttachments.length > FILES_ZIP_MAX_FILES) {
    throw tooLarge(
      `${property.name} has more than ${String(FILES_ZIP_MAX_FILES)} files; ` +
        `one handover pack carries at most ${String(FILES_ZIP_MAX_FILES)} files and ${formatFileSize(FILES_ZIP_MAX_BYTES)}`,
    );
  }

  const names = new ArchiveNames();
  for (const reserved of [
    CONTENTS_NAME,
    'As-built-report.html',
    'As-built-report.docx',
    'As-built-report.pdf',
    'Equipment-matrix.csv',
    'Cable-schedule-and-tests.csv',
    'Tester-readings.csv',
    'Patch-schedule.csv',
    'Warranties-and-lifecycles.csv',
    'Sign-offs.csv',
  ]) {
    names.reserve(reserved);
  }

  const { planned, excluded, totalBytes } = planAttachments(names, nodePaths(tree), rawAttachments);
  if (totalBytes > FILES_ZIP_MAX_BYTES) {
    throw tooLarge(
      `${property.name} has ${plural(planned.length, 'file', 'files')} (${formatFileSize(totalBytes)}); ` +
        `one handover pack carries at most ${String(FILES_ZIP_MAX_FILES)} files and ${formatFileSize(FILES_ZIP_MAX_BYTES)}`,
    );
  }

  // Always render the client-safe audience copy so no internal staff notes,
  // access facts, device credentials, or vault secrets ever enter the handover ZIP.
  const reportInput = await loadReport(
    c.env.DB,
    c.env.PHOTOS,
    'property',
    property.id,
    c.env.APP_NAME,
    {
      ...PORTAL_REPORT,
      sections,
    },
    c.get('config').tiers,
  );
  if (reportInput === null) {
    throw notFound('Property');
  }

  const equipRows = placedEquipmentRows(branch);
  const [connections, readings, models, checklists, workOrders, storedSignoffs] = await Promise.all(
    [
      listConnectionsByClient(c.env.DB, tree.client.id),
      listReadingsByProperty(c.env.DB, property.id),
      listModelLifecycles(c.env.DB, c.get('organizationId')),
      listChecklistsUnder(c.env.DB, 'property', property.id),
      portal ? Promise.resolve([]) : listWorkOrdersUnder(c.env.DB, 'property', property.id),
      listSignoffsUnder(c.env.DB, 'property', property.id),
    ],
  );

  const html = buildReportHtml(reportInput);
  const docx = new Uint8Array(docxDocument(reportBlocks(reportInput)));
  const pdfOutcome = await renderPdf(c.env.BROWSER, html);

  const { rows: cableRows, dropIndex } = cableScheduleWithTests(tree, branch);
  const readingRows: CsvCell[][] = readings.map((reading) => {
    const meta = dropIndex.get(reading.dropId);
    return [
      meta?.drop.cableId ?? '',
      meta?.drop.label ?? '',
      meta?.room ?? '',
      reading.testedOn ?? '',
      reading.testedAt ?? '',
      READING_RESULT_LABELS[reading.result],
      reading.wiremap === '' ? '' : WIREMAP_RESULT_LABELS[reading.wiremap],
      reading.lengthValue,
      reading.lengthValue === null ? '' : reading.lengthUnit,
      reading.nextDb,
      reading.attenuationDb,
      reading.tester,
      reading.calibratedOn ?? '',
    ];
  });

  const panelRows = panelScheduleRows(tree, connections, property.id);
  const warrantRows = warrantyRows(branch, placedItems(branch), models, portal);

  const checklistNames = new Map(
    checklists.map((entry) => [entry.checklist.id, entry.checklist.name]),
  );
  const workOrderNames = new Map(
    workOrders.map((entry) => [entry.workOrder.id, entry.workOrder.title]),
  );
  const { rows: signoffRows, signatures } = buildSignoffs(
    names,
    storedSignoffs,
    checklistNames,
    workOrderNames,
    portal,
  );

  const artifacts: StaticArtifact[] = [
    {
      path: 'As-built-report.html',
      section: 'As-built report',
      description: 'Self-contained client-safe as-built report (open in any browser)',
      bytes: ENCODER.encode(html),
    },
    {
      path: 'As-built-report.docx',
      section: 'As-built report',
      description: 'As-built report as an editable Word document',
      bytes: docx,
    },
    ...(pdfOutcome.ok
      ? [
          {
            path: 'As-built-report.pdf',
            section: 'As-built report',
            description: 'As-built report rendered as PDF',
            bytes: new Uint8Array(pdfOutcome.pdf),
          },
        ]
      : []),
    {
      path: 'Equipment-matrix.csv',
      section: 'Schedules',
      description: `${plural(equipRows.length, 'device', 'devices')} (UTF-8 CSV)`,
      bytes: ENCODER.encode(csvFile(TABLE_HEADERS.equipment, equipRows)),
    },
    {
      path: 'Cable-schedule-and-tests.csv',
      section: 'Schedules',
      description: `${plural(cableRows.length, 'cable run', 'cable runs')} with rolled-up test verdicts`,
      bytes: ENCODER.encode(csvFile(CABLE_TESTS_HEADER, cableRows)),
    },
    {
      path: 'Tester-readings.csv',
      section: 'Test results',
      description: `${plural(readingRows.length, 'tester reading', 'tester readings')} including calibration dates`,
      bytes: ENCODER.encode(csvFile(READINGS_HEADER, readingRows)),
    },
    {
      path: 'Patch-schedule.csv',
      section: 'Schedules',
      description: plural(panelRows.length, 'panel position', 'panel positions'),
      bytes: ENCODER.encode(csvFile(TABLE_HEADERS.panels, panelRows)),
    },
    {
      path: 'Warranties-and-lifecycles.csv',
      section: 'Warranties',
      description: `${plural(warrantRows.length, 'device', 'devices')} lifecycle, warranty, and end-of-support dates`,
      bytes: ENCODER.encode(
        csvFile(portal ? WARRANTY_HEADER_PORTAL : WARRANTY_HEADER_STAFF, warrantRows),
      ),
    },
    {
      path: 'Sign-offs.csv',
      section: 'Sign-offs',
      description: plural(signoffRows.length, 'sign-off record', 'sign-off records'),
      bytes: ENCODER.encode(csvFile(SIGNOFF_HEADER, signoffRows)),
    },
  ];

  const made = new Date();
  await audit(c, 'export_downloaded', {
    detail: `Handover pack for ${property.name}: ${plural(artifacts.length, 'document', 'documents')}, ${plural(planned.length, 'attachment', 'attachments')}${pdfOutcome.ok ? ' (with PDF)' : ' (without PDF)'}`,
  });

  const day = made.toISOString().slice(0, 'YYYY-MM-DD'.length);
  c.header('Content-Type', 'application/zip');
  c.header(
    'Content-Disposition',
    `attachment; filename="${safeFileName(property.name, 'property')}-handover-${day}.zip"`,
  );
  return c.body(
    zipStoredStream(
      handoverEntries({
        bucket: c.env.PHOTOS,
        propertyName: property.name,
        made,
        madeIso: made.toISOString(),
        artifacts,
        skippedPdfReason: pdfOutcome.ok ? null : pdfOutcome.message,
        excluded,
        signatures,
        attachments: planned,
      }),
    ),
  );
});
