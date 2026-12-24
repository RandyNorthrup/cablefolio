// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  CABLE_TYPE_LABELS,
  describeCableTest,
  DROP_COLOR_HEX,
  DROP_COLOR_LABELS,
  DROP_STATUS_LABELS,
  TERMINATION_TYPE_LABELS,
} from '../../shared/cable.ts';
import { answerText, stepCounts, templateLabel } from '../../shared/checklists.ts';
import { COMPLETENESS_CHECK_LABELS, type Completeness, gapsOf } from '../../shared/completeness.ts';
import {
  type ConnectionView,
  describeConnection,
  describeLinkCable,
} from '../../shared/connections.ts';
import { DEFAULT_LOCALE, isRtlLocale } from '../../shared/i18n/core.ts';
import {
  activeFields,
  ITEM_TYPE_DEFINITIONS,
  type Port,
  type Radio,
  transceiverText,
  type Wan,
} from '../../shared/item-types.ts';
import { formatCost } from '../../shared/number-format.ts';
import { describePanelEnd } from '../../shared/panel-schedule.ts';
import { plural } from '../../shared/plural.ts';
import { poeFigure } from '../../shared/poe.ts';
import { powerLoadFigure } from '../../shared/power.ts';
import {
  layoutNumbering,
  positionInRack,
  rackLayout,
  rackPositionLabel,
} from '../../shared/rack-layout.ts';
import {
  describeMounting,
  isRadioList,
  MOUNTING_FIELD_KEYS,
  MOUNTING_LABEL,
  radioName,
} from '../../shared/radio.ts';
import {
  ATTACHMENT_KIND_LABELS,
  type AttachmentKind,
  attachmentLabel,
  INVOICE_KIND,
} from '../../shared/schemas/attachment.ts';
import {
  type Checklist,
  type ChecklistItem,
  checklistProgress,
  doneByName,
} from '../../shared/schemas/checklist.ts';
import { bandwidthText } from '../../shared/schemas/circuit.ts';
import { isSafeHttpUrl, ticketDisplayLabel } from '../../shared/schemas/common.ts';
import {
  customValuesSchema,
  customValueText,
  type CustomType,
} from '../../shared/schemas/custom-type.ts';
import {
  effectiveSupportEnd,
  type ModelLifecycle,
  modelKey,
  supportEndText,
} from '../../shared/schemas/item-preset.ts';
import { describeExtraMacs, itemStatusTag } from '../../shared/schemas/item.ts';
import { type Note, noteAuthor, NOTE_LEVEL_LABELS, orderFlags } from '../../shared/schemas/note.ts';
import { formatPhotoPoint, formatTakenAt, type PhotoPoint } from '../../shared/schemas/photo.ts';
import { planPinPercent } from '../../shared/schemas/plan.ts';
import {
  PROPERTY_ACCESS_FIELDS,
  PROPERTY_ACCESS_LABELS,
  PROPERTY_KIND_LABELS,
} from '../../shared/schemas/property.ts';
import { rackDimensions } from '../../shared/schemas/rack.ts';
import { describeServiceEntry } from '../../shared/schemas/service-entry.ts';
import {
  reopenedByName,
  type Signoff,
  signerText,
  SIGNOFF_METHOD_LABELS,
} from '../../shared/schemas/signoff.ts';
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
import {
  vlanDhcpRangeText,
  vlanGatewayText,
  vlanLabel,
  vlanScopeLabel,
  vlanSubnetText,
} from '../../shared/vlan.ts';
import { isWanList, wanName, wanText } from '../../shared/wan.ts';
import { PORT_STATE_LABELS } from '../../shared/wiring-colors.ts';
import { materialList } from '../../shared/work-orders.ts';
import { FLOOR_PLAN_SCREEN_SCALE, rackElevationSvg } from './drawings.ts';
import { escapeHtml, escapeKeepingWords } from './escape.ts';
import { REPORT_PALETTE, sharedBannerHtml } from './page.ts';
import { nodeQr } from './qr.ts';
import type { DanteRoute } from '../../shared/dante.ts';
import type { PanelScheduleEntry } from '../../shared/panel-schedule.ts';
import type { PowerFacts } from '../../shared/power.ts';
import type { ReportSectionSet } from '../../shared/report-settings.ts';
import type { CableDrop } from '../../shared/schemas/cable-drop.ts';
import type { Circuit } from '../../shared/schemas/circuit.ts';
import type { Client } from '../../shared/schemas/client.ts';
import type { Contact } from '../../shared/schemas/contact.ts';
import type { Item } from '../../shared/schemas/item.ts';
import type { ExpiringRecord } from '../../shared/schemas/record.ts';
import type { PropertyTree, RoomTree } from '../../shared/schemas/responses.ts';
import type { ServiceEntry } from '../../shared/schemas/service-entry.ts';
import type { Vlan } from '../../shared/schemas/vlan.ts';
import type { Wlan } from '../../shared/schemas/wlan.ts';
import type { WorkOrderWithLines } from '../db/work-orders.ts';

// The report is one self-contained HTML document: inline stylesheet, no
// scripts, thumbnails embedded as data URIs. The same document is what the
// browser shows and what Browser Rendering prints to PDF, so the print
// rules live in the stylesheet rather than in a second template.
//
// One document, two audiences. `internal` is the report an account opens:
// everything recorded. `client` is the copy behind a share link
// (worker/routes/shares.ts), which leaves out the notes log, the access
// facts (where to park, how to get in, when), the Files lines, and the
// checklists — every one of them is either how a technician gets into the
// building or free text a technician wrote on site, and none of it belongs
// in a copy anyone holding a URL can read. Device credentials, access
// codes, and the change history are in neither: no report has ever carried
// them. Contacts, photos, rooms, racks, devices, drops, links, and the
// topology stay, because they are what the client is being shown.

/** Who the document is for; what it leaves out follows from this. */
export type ReportAudience = 'internal' | 'client';

export interface ReportPhoto {
  readonly caption: string;
  /** EXIF DateTimeOriginal as the browser read it; null when the file carried none. */
  readonly takenAt: string | null;
  /** Where it was taken; null when no position was recorded. */
  readonly point: PhotoPoint | null;
  readonly dataUri: string;
  readonly width: number;
  readonly height: number;
}

/** A checklist and its steps in order, as the report prints them. */
export interface ReportChecklist {
  readonly checklist: Checklist;
  readonly items: readonly ChecklistItem[];
}

/** A customer sign-off as the report prints it: the row and its drawn signature. */
export interface ReportSignoff {
  readonly signoff: Signoff;
  /** The drawn signature as a data URI; '' for a typed one, or one whose bytes are gone. */
  readonly dataUri: string;
}

/** A file named in the report: what it is called and what kind it is, never its bytes. */
export interface ReportFile {
  readonly kind: AttachmentKind;
  readonly title: string;
  readonly filename: string;
}

/** One pin of a floor plan: the node it names and where it sits, as fractions of the image. */
export interface ReportPlanPin {
  readonly name: string;
  readonly x: number;
  readonly y: number;
}

/** A floor plan printed on a room or property: the image, or its name when it is too big to print. */
export interface ReportPlan {
  readonly name: string;
  /** The image as a data URI, or '' when the file is over REPORT_PLAN_MAX_BYTES. */
  readonly dataUri: string;
  readonly pins: readonly ReportPlanPin[];
}

/** A drawn floor plan (migration 0044): the floor's name and its shapes as a standalone SVG. */
export interface ReportFloorPlan {
  readonly name: string;
  readonly svg: string;
}

export interface ReportInput {
  /** Unplaced property inventory is internal only, rendered through the same item block. */
  readonly inventory?: ReadonlyMap<string, readonly Item[]>;
  /** Internal-only tags, responsibility and relationships; metadata without secret values. */
  readonly annotations?: ReadonlyMap<string, readonly string[]>;
  readonly customTypes?: readonly CustomType[];
  readonly records?: readonly ExpiringRecord[];
  readonly appName: string;
  readonly title: string;
  readonly generatedAt: string;
  /** Document language tag (defaults to `'en'`). */
  readonly locale?: string | undefined;
  /** ISO-4217 3-letter currency code for item costs (defaults to `'USD'`). */
  readonly currency?: string | undefined;
  /** Who is reading it; `client` leaves the notes log out (see above). */
  readonly audience: ReportAudience;
  /** A line under the title for a copy that is not the app's own ('' for none). */
  readonly banner: string;
  /**
   * Where this copy's read-only photo gallery is, or '' when there is none.
   * Only a shared copy has one: it is the same share link's secret, shown
   * another way, and it carries nothing this document does not.
   */
  readonly galleryHref: string;
  readonly client: Client;
  readonly properties: readonly PropertyTree[];
  /** Thumbnails by node id, already capped per node. */
  readonly photos: ReadonlyMap<string, readonly ReportPhoto[]>;
  /** How many photos the cap left out across the whole report. */
  readonly omittedPhotos: number;
  /** Names of every room, rack, and item, for cable-drop origins. */
  readonly nodeNames: ReadonlyMap<string, string>;
  /** Each device's links, as seen from that device. */
  readonly links: ReadonlyMap<string, readonly ConnectionView[]>;
  /** Each device's service history, the newest work first; internal only. */
  readonly service?: ReadonlyMap<string, readonly ServiceEntry[]> | undefined;
  /** What each device's outlets feed, and where it draws its own power. */
  readonly power: ReadonlyMap<string, PowerFacts>;
  /** Each node's notes by node id, oldest first. */
  readonly notes: ReadonlyMap<string, readonly Note[]>;
  /** Each property's checklists by property id, oldest first. */
  readonly checklists: ReadonlyMap<string, readonly ReportChecklist[]>;
  /**
   * The photo attached to each checklist step, by step id, as a thumbnail like
   * any other; a step whose photo was archived or whose bytes are gone has none
   * here.
   */
  readonly stepPhotos?: ReadonlyMap<string, ReportPhoto> | undefined;
  /**
   * Each checklist's and work order's customer sign-offs, by the id of what
   * they sign, the standing one first; internal like the records they sign.
   */
  readonly signoffs?: ReadonlyMap<string, readonly ReportSignoff[]> | undefined;
  /**
   * The app's origin the QR codes beside each room, rack, and device heading
   * open; '' or absent prints none, which is what every copy but the team's own
   * gets.
   */
  readonly qrOrigin?: string | undefined;
  /** Each property's documentation score, by property id; the team's copy only. */
  readonly completeness?: ReadonlyMap<string, Completeness> | undefined;
  /**
   * Whether the report ends "Made with" the deployment's name: the Free plan's
   * reports and share links do; absent is no.
   */
  readonly madeWith?: boolean | undefined;
  /** Each property's work orders by property id, oldest first; absent on an older input. */
  readonly workOrders?: ReadonlyMap<string, readonly WorkOrderWithLines[]>;
  /** Property-scoped Dante audio routing tables. */
  readonly danteRoutes?: ReadonlyMap<string, readonly DanteRoute[]>;
  /** The client's and each property's contacts by node id, the preferred one first. */
  readonly contacts: ReadonlyMap<string, readonly Contact[]>;
  /**
   * Each model's vendor dates by its make-and-model key: a device with no
   * support end of its own prints its model's, marked so, and every device
   * prints its model's end of sale. Absent on an older input.
   */
  readonly models?: ReadonlyMap<string, ModelLifecycle> | undefined;
  /**
   * The VLAN table by the node the rows belong to: a property's own rows by
   * property id, and the client's shared rows by client id. Lowest tag first
   * within each.
   */
  readonly vlans: ReadonlyMap<string, readonly Vlan[]>;
  /** The client's WLANs, by SSID; a device's wireless fields name these. */
  readonly wlans?: readonly Wlan[] | undefined;
  /** The client's ISP circuits; a WAN link names one of these. */
  readonly circuits?: readonly Circuit[] | undefined;
  /** Each node's current files by node id, oldest first. */
  readonly files: ReadonlyMap<string, readonly ReportFile[]>;
  /** Each room's and property's floor plans by node id, oldest first. */
  readonly plans: ReadonlyMap<string, readonly ReportPlan[]>;
  /** Each property's drawn floor plans (migration 0044) by property id, ground-up. */
  readonly floorPlans: ReadonlyMap<string, readonly ReportFloorPlan[]>;
  /** The topology map as a standalone SVG document, or '' when there is nothing to draw. */
  readonly topology: string;
  /** The wiring map (runs colored by cable type, panels shown) as an SVG, or '' when empty. */
  readonly wiring: string;
  /** The layer-3 map as SVG; '' when no subnet is recorded. */
  readonly layer3?: string | undefined;
  /** The patch-panel schedule, one entry per panel; empty when there are no panels. */
  readonly panelSchedule: readonly PanelScheduleEntry[];
  /** The company's name, logo, cover line, and footer; each '' when unset. */
  readonly branding: ReportBranding;
  /** Which sections this document includes; the loader left an off section's data empty. */
  readonly sections: ReportSectionSet;
}

/** What every report carries of the company that made it. */
export interface ReportBranding {
  readonly company: string;
  readonly cover: string;
  readonly footer: string;
  /** The logo as a data URI, or '' without one. */
  readonly logoDataUri: string;
}

/** No model is dated: what a report input without the models' dates reads as. */
const NO_MODELS: ReadonlyMap<string, ModelLifecycle> = new Map<string, ModelLifecycle>();

const MAX_HEADING_LEVEL = 6;
const ROOM_HEADING_BASE = 3;

// The light palette's values are what the stylesheet has always printed with;
// they and the screen-only dark ones are REPORT_PALETTE (page.ts). Everything
// under `@media screen` is for reading in a browser and leaves the printed
// page and the PDF (rendered as print) as they were: a readable column on a
// wide monitor, a table of three columns or more set as a card per row on a
// phone (`dataTable`), a wide table or drawing that scrolls sideways with a
// fade at the edge that has more to show, hyphenated IDs kept on one line
// (`escapeKeepingWords`), the drawings at a size their words can be read at in
// framed boxes (`drawingBox`), and the dark palette. The fade is drawn only by
// a browser that can tie it to the scroll position; anywhere else the box
// scrolls as before, framed and with its scroll bar.
const STYLESHEET = `${REPORT_PALETTE}
  * { box-sizing: border-box; }
  body { margin: 0; padding: 24px; font: 14px/1.45 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: var(--text); background: var(--bg); }
  a { color: var(--link); text-underline-offset: 2px; }
  header { border-bottom: 2px solid var(--text); padding-bottom: 16px; margin-bottom: 24px; }
  h1 { margin: 0 0 4px; font-size: 24px; }
  h2 { margin: 28px 0 8px; font-size: 20px; border-bottom: 1px solid var(--line); padding-bottom: 4px; }
  h3, h4, h5, h6 { margin: 20px 0 6px; font-size: 16px; }
  code { overflow-wrap: anywhere; }
  .meta { margin: 0; color: var(--muted); }
  .labelled { margin: 14px 0 0; }
  .labelled > .meta:first-child { margin: 0 0 4px; font-size: 12px; font-weight: 700; letter-spacing: 0.02em; }
  .labelled > table, .labelled > .scroll > table, .labelled > dl, .labelled > ul { margin-top: 0; }
  .gallery { margin: 8px 0 0; }
  .banner { margin: 10px 0 0; padding: 6px 10px; border-left: 4px solid var(--text); background: var(--fill); font-weight: 600; }
  .brand { display: flex; align-items: center; gap: 12px; margin: 0 0 8px; }
  .logo { max-height: 48px; max-width: 200px; }
  .company { font-weight: 600; }
  .cover { margin: 4px 0 0; font-size: 15px; }
  .notes { margin: 4px 0 10px; padding: 0; list-style: none; }
  .notes li { margin: 0 0 6px; padding: 2px 8px; border-left: 3px solid var(--line); white-space: pre-wrap; page-break-inside: avoid; }
  .notes .by { display: block; color: var(--muted); font-size: 12px; white-space: normal; }
  td .notes { margin: 0; }
  td .notes li { margin: 0 0 4px; padding: 0 0 0 6px; }
  .flags { margin: 4px 0 10px; padding: 0; list-style: none; }
  .flags li { margin: 0 0 6px; padding: 6px 10px; border: 1px solid var(--line); border-left: 4px solid var(--info); background: var(--info-bg); font-weight: 600; white-space: pre-wrap; page-break-inside: avoid; }
  .flags li.warning { border-left-color: var(--warn); background: var(--warn-bg); }
  .flags li.danger { border-left-color: var(--danger); background: var(--danger-bg); }
  .flags .by { display: block; color: var(--muted); font-size: 12px; font-weight: 400; white-space: normal; }
  td .flags { margin: 0 0 4px; }
  .files { margin: 0 0 8px; font-size: 13px; }
  .files .meta { margin-right: 4px; }
  td .files { margin: 0; }
  table { width: 100%; border-collapse: collapse; margin: 6px 0 12px; font-size: 13px; page-break-inside: auto; }
  th, td { padding: 4px 6px; border: 1px solid var(--line); text-align: left; vertical-align: top; overflow-wrap: anywhere; }
  th { background: var(--fill); overflow-wrap: break-word; }
  tr { page-break-inside: avoid; }
  .facts { display: grid; grid-template-columns: repeat(auto-fill, minmax(180px, 1fr)); gap: 2px 16px; margin: 0 0 10px; }
  .facts dt { color: var(--muted); font-size: 12px; }
  .facts dd { margin: 0 0 4px; }
  .facts.prose { grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr)); }
  .item { display: flow-root; margin: 0 0 12px; padding: 8px 10px; border: 1px solid var(--line); border-radius: 6px; page-break-inside: avoid; }
  .item h5, .item h6 { margin: 0 0 6px; font-size: 14px; }
  .node-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; margin: 20px 0 6px; page-break-after: avoid; }
  .node-head > :first-child { margin: 0; }
  .item > .node-head:first-child { margin-top: 0; }
  .item > .node-head { display: block; }
  .item > .node-head > .qr { float: right; margin: 0 0 6px 12px; }
  .item > .flags { display: flow-root; }
  .position { display: inline-block; min-width: 1.8em; margin-right: 6px; padding: 0 4px; border-radius: 4px; background: var(--fill); text-align: center; font-weight: 600; }
  .tag { display: inline-block; margin-left: 6px; padding: 0 6px; border: 1px solid var(--line); border-radius: 999px; font-size: 11px; font-weight: 600; letter-spacing: 0.04em; text-transform: uppercase; vertical-align: middle; }
  .photos { display: flex; flex-wrap: wrap; gap: 8px; margin: 6px 0 12px; list-style: none; padding: 0; }
  .photos li { width: 160px; page-break-inside: avoid; }
  .photos figure { margin: 0; }
  .photos img { display: block; width: 160px; height: 120px; object-fit: cover; border: 1px solid var(--line); border-radius: 4px; }
  .photos figcaption { font-size: 12px; color: var(--muted); margin-top: 2px; }
  .photos .taken { font-size: 11px; color: var(--faint); margin: 1px 0 0; }
  .links { margin: 0 0 8px; padding-left: 18px; font-size: 13px; }
  .links li.coloured { list-style: none; }
  .links .swatch { display: inline-block; width: 9px; height: 9px; margin: 0 4px 0 -15px; border-radius: 2px; border: 1px solid var(--line); vertical-align: middle; }
  .checklist { margin: 0 0 12px; page-break-inside: avoid; }
  .checklist h4 { margin: 12px 0 4px; }
  .checklist .tick { width: 3.5em; white-space: nowrap; overflow-wrap: normal; text-align: center; font-weight: 700; color: var(--ok); }
  .checklist th.tick { color: var(--text); }
  .checklist .na { color: var(--muted); font-size: 11px; font-weight: 600; letter-spacing: 0.04em; }
  .qr { flex: none; width: 18mm; height: 18mm; }
  .completeness { margin: 12px 0 0; padding: 8px 10px; border: 1px solid var(--line); border-radius: 6px; background: var(--soft); page-break-inside: avoid; }
  .completeness p { margin: 0; }
  .completeness ul { margin: 4px 0 0; padding-left: 18px; font-size: 13px; }
  .signoff { margin: 6px 0 12px; padding: 8px 10px; border: 1px solid var(--line); border-radius: 6px; page-break-inside: avoid; }
  .signoff .signature { display: block; max-width: 300px; height: auto; margin: 4px 0; border-bottom: 1px solid var(--text); }
  .signoff .typed { margin: 4px 0; font-size: 18px; font-style: italic; }
  .signoff .reopened { color: var(--muted); font-size: 12px; }
  .checklist .step-photo { display: block; width: 96px; height: 72px; object-fit: cover; border: 1px solid var(--line); border-radius: 4px; }
  .empty { color: var(--muted); font-style: italic; }
  .glance { margin: 0 0 20px; padding: 12px 14px; border: 1px solid var(--line); border-radius: 6px; background: var(--soft); page-break-inside: avoid; }
  .glance h2, .glance h3 { margin: 0 0 6px; border: 0; padding: 0; font-size: 14px; }
  .glance ul { display: flex; flex-wrap: wrap; gap: 6px 18px; margin: 0; padding: 0; list-style: none; }
  .glance li strong { font-size: 16px; }
  .glance .types { margin-top: 6px; }
  .topology { margin: 0 0 20px; page-break-inside: avoid; }
  .topology svg { max-width: 100%; height: auto; }
  .schedule { margin: 0 0 20px; }
  .elevation { margin: 6px 0 12px; padding: 0; page-break-inside: avoid; }
  .elevation svg { max-width: 100%; height: auto; }
  .plan { margin: 6px 0 12px; page-break-inside: avoid; }
  .plan .sheet { position: relative; display: inline-block; max-width: 100%; }
  .plan img { display: block; max-width: 100%; height: auto; border: 1px solid var(--line); border-radius: 4px; }
  .plan .pins { position: absolute; top: 0; left: 0; width: 100%; height: 100%; }
  .plan .pins circle { fill: #fff; stroke: #1c2430; stroke-width: 1.5; }
  .plan .pins text { font: 700 10px system-ui, sans-serif; fill: #1c2430; }
  .plan figcaption { margin-top: 4px; font-size: 12px; color: var(--muted); }
  .floorplan { margin: 6px 0 12px; page-break-inside: avoid; }
  .floorplan svg { max-width: 100%; height: auto; border: 1px solid var(--line); border-radius: 4px; background: var(--map-bg, #fff); }
  .floorplan figcaption { margin-top: 4px; font-size: 12px; color: var(--muted); }
  .hint { display: none; }
  footer { margin-top: 32px; padding-top: 8px; border-top: 1px solid var(--line); color: var(--muted); font-size: 12px; }
  @page { size: letter; margin: 15mm; }
  @media print { body { padding: 0; } h2 { page-break-after: avoid; } .elevation svg { width: auto; max-height: 230mm; } }
  @property --fade-start { syntax: "<length>"; inherits: false; initial-value: 0px; }
  @property --fade-end { syntax: "<length>"; inherits: false; initial-value: 0px; }
  @keyframes scroll-cue {
    0% { --fade-start: 0px; --fade-end: 2.5rem; }
    6% { --fade-start: 2.5rem; }
    94% { --fade-end: 2.5rem; }
    100% { --fade-start: 2.5rem; --fade-end: 0px; }
  }
  @media screen {
    html { background: var(--page); }
    body { max-width: 75rem; margin: 0 auto; }
    .scroll { margin: 6px 0 12px; overflow-x: auto; overscroll-behavior-x: contain; }
    .scroll > table { margin: 0; }
    .labelled > .scroll { margin-top: 0; }
    td { overflow-wrap: break-word; }
    th { white-space: nowrap; }
    .nobr { white-space: nowrap; }
    .qr { border-radius: 6px; background: var(--tile); }
    .drawing { width: min(var(--shown-width, 100%) + 2px, 100%); margin: 6px auto 12px; border: 1px solid var(--line); border-radius: 8px; background: var(--map-bg, #fff); }
    .drawing > svg { display: block; width: var(--shown-width, 100%); max-width: none; height: auto; border: 0; border-radius: 0; }
    .topology > .drawing { margin-block: 0; }
    .floorplan > .drawing { margin-block: 0; }
    .floorplan > figcaption { text-align: center; }
    @supports (animation-timeline: scroll()) {
      .scroll { mask-image: linear-gradient(to right, transparent, #000 var(--fade-start), #000 calc(100% - var(--fade-end)), transparent); animation: scroll-cue linear both; animation-timeline: scroll(self inline); }
    }
    @supports (container-type: scroll-state) {
      .drawing { container-type: scroll-state; }
      @container scroll-state(scrollable: inline) {
        .drawing > .hint { display: block; position: sticky; left: 0; width: max-content; margin: 0; padding: 6px 10px 0; color: var(--muted); font-size: 12px; }
      }
    }
  }
  @media screen and (width < 40rem) {
    body { padding: 16px; }
    .scroll > .stack, .stack > tbody, .stack > tbody > tr { display: block; width: 100%; }
    .scroll > .stack { border: 1px solid var(--line); border-radius: 6px; }
    .stack > colgroup { display: none; }
    .stack > thead { position: absolute; overflow: hidden; clip-path: inset(50%); width: 1px; height: 1px; white-space: nowrap; }
    .stack > tbody > tr { padding: 6px 0; border-bottom: 1px solid var(--line); }
    .stack > tbody > tr:last-child { border-bottom: 0; }
    .scroll > .stack td { display: flow-root; width: auto; padding: 2px 10px 2px calc(7rem + 18px); border: 0; text-align: left; white-space: normal; }
    .scroll > .stack td::before { content: attr(data-label); float: left; width: 7rem; margin-left: calc(-7rem - 8px); color: var(--muted); font-size: 12px; font-weight: 600; }
    .scroll > .stack td:empty { display: none; }
  }
  @media screen and (width >= 80rem) {
    body { margin: 32px auto; padding: 40px 48px; border: 1px solid var(--line); border-radius: 12px; box-shadow: 0 1px 2px rgb(16 24 40 / 6%), 0 12px 32px rgb(16 24 40 / 8%); }
    .topology > .drawing { width: min(var(--shown-width, 100%) + 2px, 100vw - 6rem); margin-inline: calc((100% - min(var(--shown-width, 100%) + 2px, 100vw - 6rem)) / 2); }
  }
`;

/**
 * "2026-09-03 03:53 UTC" from an ISO timestamp: readable, unambiguous, sortable.
 *
 * The one rule for a day or a moment the Worker writes for people (this
 * report and its Word copy, the share and one-time-link pages, history and
 * audit lines). The Worker has no reader, so it has no locale or zone to
 * write in, and it writes ISO 8601 instead of guessing one:
 *   - a calendar day as stored, "2026-09-03" (a warranty's end, a work
 *     order's day, a record's expiry, the day a run was tested);
 *   - a moment in UTC to the minute and saying so, "2026-09-03 03:53 UTC",
 *     through this function (a note, a step done, a sign-off, a checklist
 *     made or completed, the report generated, a link's expiry);
 *   - a reading off a device's own clock as the clock showed it, with no
 *     zone, "2026-09-03 14:12" (a photo's EXIF time: formatTakenAt).
 * A page re-writes these in its reader's locale (shared/date-format.ts; for
 * a line the Worker wrote, NodeList's row text). Data exports (the CSVs, the
 * JSON export, the Resources export) keep the stored values whole.
 */
export function formatGeneratedAt(iso: string): string {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/u.exec(iso);
  return match === null ? iso : `${match[1] ?? ''} ${match[2] ?? ''} UTC`;
}

function headingTag(level: number): string {
  return `h${String(Math.min(level, MAX_HEADING_LEVEL))}`;
}

/**
 * A table in the box it scrolls in on a screen too narrow for it: the box
 * scrolls sideways rather than the table's words breaking mid-word to fit
 * ("Phon/e", "Hidd/en"), and fades at the edge that has more to show. On paper
 * the box is nothing, and the table fits the page as it always did.
 */
function scrollable(content: string): string {
  return `<div class="scroll">${content}</div>`;
}

/**
 * One column of a report table: its heading, the share of the table's width it
 * takes, and a class its heading and cells share. Two panels' schedules, or two
 * rooms' drops, had the same columns at different widths, each sized to its own
 * words; with a share each the columns line up from table to table. A share is
 * a floor rather than a cap — a column still widens for a word that does not
 * fit it — so nothing is cut to keep the line.
 */
interface Column {
  readonly label: string;
  readonly width: number;
  readonly className?: string;
}

/** A table this narrow reads on a phone as it stands; a wider one becomes a card per row. */
const STACK_MIN_COLUMNS = 3;

/**
 * A table of `columns`, a row per entry of `rows` (each cell already-escaped
 * markup), in its scrolling box. Every cell names its column in `data-label`:
 * on a phone a table of three columns or more is set as one card per row, each
 * line its column's name and the value (in a box scrolled sideways the phone
 * showed two columns, cut the rest mid-word, emails, IDs lost off the edge of
 * the card) — the app's own `.stack` tables (src/styles/surfaces.module.css)
 * read the same way. The header row stays in the document for a screen reader;
 * on paper and on a wider screen it is the table it always was.
 */
function dataTable(
  columns: readonly Column[],
  rows: readonly (readonly string[])[],
  className = '',
): string {
  const classOf = (column: Column): string =>
    column.className === undefined ? '' : ` class="${column.className}"`;
  const widths = columns.map((column) => `<col style="width: ${String(column.width)}%">`).join('');
  const head = columns
    .map((column) => `<th${classOf(column)}>${escapeHtml(column.label)}</th>`)
    .join('');
  const body = rows
    .map(
      (cells) =>
        `<tr>${columns.map((column, at) => `<td${classOf(column)} data-label="${escapeHtml(column.label)}">${cells[at] ?? ''}</td>`).join('')}</tr>`,
    )
    .join('');
  const classes = [columns.length >= STACK_MIN_COLUMNS ? 'stack' : '', className]
    .filter((name) => name !== '')
    .join(' ');
  return scrollable(
    `<table${classes === '' ? '' : ` class="${classes}"`}><colgroup>${widths}</colgroup><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`,
  );
}

/** The width a drawing was laid out at: its root `<svg>`'s own `width`, which every drawing writes. */
function drawnWidth(svg: string): number | undefined {
  const width = /^<svg\b[^>]*?\swidth="(\d+(?:\.\d+)?)"/u.exec(svg)?.[1];
  return width === undefined ? undefined : Number(width);
}

/**
 * A drawing in its framed box on a screen, `scale` times the size it was laid
 * out at; on paper the box is nothing and the drawing is shrunk to the page's
 * width, whole, as it always was. The box is never wider than the drawing, so a
 * narrow one is not left at the side of an empty frame, and a wider drawing
 * scrolls sideways in it with a fade at the edge that has more to show. On a
 * wide monitor the box may run past the report's column, up to the screen's own
 * width, so a map that fits the screen is shown whole (at every width the map
 * ran out of the column with nothing to say so). In a box that does scroll, a
 * line at its top says so in words, shown only while the drawing is wider than
 * the box (a scroll-state container query): the fade alone is faint on a light
 * page. A drawing that names no width of its own fits its column, as before.
 */
function drawingBox(svg: string, scale: number): string {
  const width = drawnWidth(svg);
  return width === undefined
    ? `<div class="scroll drawing">${svg}</div>`
    : `<div class="scroll drawing" style="--shown-width: ${String(Math.round(width * scale))}px"><p class="hint">Scroll sideways to see the whole drawing.</p>${svg}</div>`;
}

/**
 * A topology drawing under its heading: the map, the wiring diagram, or the
 * layer-3 map; nothing at all without one. On a screen it is drawn at its own
 * size, the size the app draws it at, and never smaller: shrunk to a phone's
 * width it was unreadable, and shrunk even to the app's "Fit" floor its link
 * and address labels came out at 6–7px.
 */
function topologySection(heading: string, svg: string): string {
  if (svg === '') {
    return '';
  }
  return `<section class="topology"><h2>${escapeHtml(heading)}</h2>${drawingBox(svg, 1)}</section>`;
}

/**
 * A block under its label ("Contacts", "Links", "Outlets"), the label set as
 * a small caption with the block's spacing above it, so a run of tables and
 * lists reads as headed blocks rather than as gray lines glued to whatever
 * came before. `label` is plain text and is escaped here.
 */
function labelled(label: string, body: string): string {
  return `<div class="labelled"><p class="meta">${escapeHtml(label)}</p>${body}</div>`;
}

/**
 * A room's, rack's, or device's heading, with its QR code at the far end of the
 * same row in a copy that carries codes. The code used to float right of the
 * heading and hang below it, over the next device's card and beside the next
 * code; in a row of its own it takes its own height.
 */
function nodeHeading(qr: string, tag: string, inner: string): string {
  const heading = `<${tag}>${inner}</${tag}>`;
  return qr === '' ? heading : `<div class="node-head">${heading}${qr}</div>`;
}

/**
 * The node's notes log, oldest first: who wrote each note, when, and what.
 * A client's copy has none: the loader does not fetch them and this
 * refuses to render them, so neither layer alone can leak an access fact.
 */
function annotationLines(nodeId: string, input: ReportInput): string {
  if (input.audience === 'client') return '';
  return (input.annotations?.get(nodeId) ?? [])
    .map((line) => `<p>${escapeHtml(line)}</p>`)
    .join('');
}

function ticketSuffixHtml(ticketRef: string, ticketUrl: string): string {
  const label = ticketDisplayLabel(ticketRef, ticketUrl);
  if (label === '') {
    return '';
  }
  const escaped = escapeHtml(label);
  const value = isSafeHttpUrl(ticketUrl)
    ? `<a href="${escapeHtml(ticketUrl)}" rel="noopener noreferrer">${escaped}</a>`
    : escaped;
  return ` · Ticket ${value}`;
}

function notesLog(nodeId: string, input: ReportInput): string {
  if (input.audience === 'client') {
    return '';
  }
  const list = input.notes.get(nodeId);
  if (list === undefined || list.length === 0) {
    return '';
  }
  const entries = list
    .map(
      (note) =>
        `<li><span class="by">${escapeHtml(noteAuthor(note))} · ${escapeKeepingWords(formatGeneratedAt(note.createdAt))}${ticketSuffixHtml(note.ticketRef, note.ticketUrl)}</span>${escapeHtml(note.body)}</li>`,
    )
    .join('');
  return `<ul class="notes">${entries}</ul>`;
}

/**
 * The flags pinned on the node, at the top of its section: the most serious
 * first, each led by its level in words so a gray print still says which is the
 * danger. A flag is a note, so it follows the notes log's rules — internal
 * only, and only when the notes section is on — and it also stays in the log
 * beneath, in its place.
 */
function flagList(nodeId: string, input: ReportInput): string {
  if (input.audience === 'client') {
    return '';
  }
  const flags = orderFlags((input.notes.get(nodeId) ?? []).filter((note) => note.pinned));
  if (flags.length === 0) {
    return '';
  }
  const entries = flags
    .map(
      (note) =>
        `<li class="${note.level}"><span class="by">${escapeHtml(NOTE_LEVEL_LABELS[note.level])} flag · ${escapeHtml(noteAuthor(note))} · ${escapeKeepingWords(formatGeneratedAt(note.createdAt))}${ticketSuffixHtml(note.ticketRef, note.ticketUrl)}</span>${escapeHtml(note.body)}</li>`,
    )
    .join('');
  return `<ul class="flags" aria-label="Flags">${entries}</ul>`;
}

const CONTACT_COLUMNS: readonly Column[] = [
  { label: 'Name', width: 28 },
  { label: 'Role', width: 24 },
  { label: 'Phone', width: 18 },
  { label: 'Email', width: 30 },
];

/** The node's contacts as a table: who, what they are to the site, and how to reach them. */
function contactsTable(nodeId: string, contacts: ReportInput['contacts']): string {
  const list = contacts.get(nodeId);
  if (list === undefined || list.length === 0) {
    return '';
  }
  const rows = list.map((contact) => [
    `${escapeKeepingWords(contact.name)}${contact.preferred ? ' <span class="meta">(preferred)</span>' : ''}`,
    escapeKeepingWords(contact.role),
    escapeKeepingWords(contact.phone),
    escapeHtml(contact.email),
  ]);
  return labelled('Contacts', dataTable(CONTACT_COLUMNS, rows, 'contacts'));
}

const CIRCUIT_COLUMNS: readonly Column[] = [
  { label: 'Provider', width: 22 },
  { label: 'Reference', width: 16 },
  { label: 'Bandwidth', width: 18 },
  { label: 'Hand-off', width: 16 },
  { label: 'Contract ends', width: 14 },
  { label: 'Support', width: 14 },
];

/**
 * The client's ISP circuits as a table: the provider, their reference, the
 * bandwidth each way, the hand-off, and the contract dates. Printed once, in
 * the header, because a circuit belongs to the client.
 */
function circuitsTable(circuits: readonly Circuit[]): string {
  if (circuits.length === 0) {
    return '';
  }
  const rows = circuits.map((circuit) => {
    const speeds = [
      bandwidthText(circuit.bandwidthDownMbps),
      bandwidthText(circuit.bandwidthUpMbps),
    ]
      .filter((part) => part !== '')
      .join(' / ');
    return [
      escapeKeepingWords(circuit.provider),
      escapeKeepingWords(circuit.reference),
      escapeKeepingWords(speeds),
      escapeKeepingWords(circuit.handoff),
      escapeKeepingWords(circuit.contractEnd),
      escapeKeepingWords(circuit.supportPhone),
    ];
  });
  return labelled('Circuits', dataTable(CIRCUIT_COLUMNS, rows, 'vlans'));
}

const WLAN_COLUMNS: readonly Column[] = [
  { label: 'SSID', width: 28 },
  { label: 'Band', width: 18 },
  { label: 'Security', width: 20 },
  { label: 'VLAN', width: 22 },
  { label: 'Hidden', width: 12 },
];

/**
 * The client's WLANs as a table: the SSID, the band, how it is secured, and the
 * VLAN it lands on, named by its own tag and name. Printed once, in the header,
 * because a WLAN belongs to the client rather than to one property.
 */
function wlansTable(wlans: readonly Wlan[], vlans: ReportInput['vlans']): string {
  if (wlans.length === 0) {
    return '';
  }
  const byId = new Map([...vlans.values()].flat().map((vlan) => [vlan.id, vlan]));
  const rows = wlans.map((wlan) => {
    const vlan = wlan.vlanId === null ? undefined : byId.get(wlan.vlanId);
    return [
      escapeKeepingWords(wlan.ssid),
      escapeKeepingWords(wlan.band),
      escapeKeepingWords(wlan.security),
      escapeKeepingWords(vlan === undefined ? '' : vlanLabel(vlan)),
      wlan.hidden ? 'Hidden' : '',
    ];
  });
  return labelled('WLANs', dataTable(WLAN_COLUMNS, rows, 'vlans'));
}

const VLAN_COLUMNS: readonly Column[] = [
  { label: 'Tag', width: 6 },
  { label: 'Name', width: 13 },
  { label: 'Scope', width: 13 },
  { label: 'Subnet', width: 16 },
  { label: 'Gateway', width: 13 },
  { label: 'DHCP range', width: 20 },
  { label: 'Purpose', width: 19 },
];

/**
 * The VLANs that apply to a property as a table: what each tag is, its subnets
 * in both families, its gateway, the DHCP range handed out of it, and its
 * purpose. The client's shared rows are listed above the property's own, each
 * saying which it is.
 */
function vlansTable(propertyId: string, clientId: string, vlans: ReportInput['vlans']): string {
  const list = [...(vlans.get(clientId) ?? []), ...(vlans.get(propertyId) ?? [])];
  if (list.length === 0) {
    return '';
  }
  const rows = list.map((vlan) => [
    String(vlan.tag),
    escapeKeepingWords(vlan.name),
    escapeKeepingWords(vlanScopeLabel(vlan, 'This property')),
    escapeKeepingWords(vlanSubnetText(vlan)),
    escapeKeepingWords(vlanGatewayText(vlan)),
    escapeKeepingWords(vlanDhcpRangeText(vlan)),
    escapeKeepingWords(vlan.purpose),
  ]);
  return labelled('VLANs', dataTable(VLAN_COLUMNS, rows, 'vlans'));
}

/**
 * "Files: Switch manual.pdf (Manual) · D-01 certification (Test result)";
 * '' when the node has none, and always '' in a client's copy: an
 * attachment's name alone can say what was found on a site, and the files
 * themselves are behind the session either way.
 */
function filesLine(nodeId: string, input: ReportInput): string {
  if (input.audience === 'client') {
    return '';
  }
  const list = input.files.get(nodeId);
  if (list === undefined || list.length === 0) {
    return '';
  }
  const names = list
    .map(
      (file) =>
        `${escapeHtml(attachmentLabel(file))} (${escapeHtml(ATTACHMENT_KIND_LABELS[file.kind])})`,
    )
    .join(' · ');
  return `<p class="files"><span class="meta">Files:</span>${names}</p>`;
}

/** Radius of a numbered plan marker, and where its number sits, in the SVG's own units. */
const PIN_RADIUS = 9;
const PIN_TEXT_OFFSET = '0.35em';

/**
 * One floor plan: the image with its pins drawn over it as an SVG overlay,
 * each a numbered marker, and a legend naming what every number is. The
 * overlay carries no viewBox on purpose — percentage coordinates resolve
 * against the rendered image, so the markers stay round and land in the
 * right place whatever shape the plan is. A plan too large to embed is
 * named instead, so the reader knows the app holds one.
 */
function planFigure(plan: ReportPlan): string {
  const name = escapeHtml(plan.name);
  if (plan.dataUri === '') {
    return `<p class="meta">Plan: ${name} (too large to print)</p>`;
  }
  const markers = plan.pins
    .map((pin, index) => {
      const x = escapeHtml(planPinPercent(pin.x));
      const y = escapeHtml(planPinPercent(pin.y));
      return `<circle cx="${x}" cy="${y}" r="${String(PIN_RADIUS)}"></circle><text x="${x}" y="${y}" dy="${PIN_TEXT_OFFSET}" text-anchor="middle">${String(index + 1)}</text>`;
    })
    .join('');
  const legend = plan.pins
    .map((pin, index) => `${String(index + 1)} ${escapeHtml(pin.name)}`)
    .join(' · ');
  return `<figure class="plan"><div class="sheet"><img src="${plan.dataUri}" alt="Floor plan: ${name}"><svg class="pins" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">${markers}</svg></div><figcaption>${name}${legend === '' ? '' : ` — ${legend}`}</figcaption></figure>`;
}

/** Every floor plan of one node, oldest first; nothing at all when it has none. */
function planSection(nodeId: string, plans: ReportInput['plans']): string {
  const list = plans.get(nodeId);
  if (list === undefined || list.length === 0) {
    return '';
  }
  return labelled('Floor plan', list.map((plan) => planFigure(plan)).join(''));
}

/**
 * A property's drawn floor plans: each floor's shapes as a scaled SVG, headed
 * by the floor's name, with the scale bar and key drawn in. Nothing at all when
 * the property has no floor with anything drawn on it. On a screen a plan is
 * drawn at the scale its words read at (`FLOOR_PLAN_SCREEN_SCALE`) and scrolls
 * sideways where the screen is narrower: fitted to a phone its names came out
 * 4px high, and fitted to a wide column its key 17px.
 *
 */
function floorPlansSection(propertyId: string, floorPlans: ReportInput['floorPlans']): string {
  const list = floorPlans.get(propertyId);
  if (list === undefined || list.length === 0) {
    return '';
  }
  const figures = list
    .map(
      (plan) =>
        `<figure class="floorplan">${drawingBox(plan.svg, FLOOR_PLAN_SCREEN_SCALE)}<figcaption>${escapeHtml(plan.name)}</figcaption></figure>`,
    )
    .join('');
  return `<h3>Floor plans</h3>${figures}`;
}

function fact(label: string, value: string): string {
  return value === ''
    ? ''
    : `<div><dt>${escapeHtml(label)}</dt><dd>${escapeKeepingWords(value)}</dd></div>`;
}

/**
 * Where to park, how to get in, and when: the access facts in the clear; never
 * the codes. A client's copy has none of it — how a technician gets into a
 * building is the site owner's business, not the reader's. They are sentences
 * rather than short values, so they share the column's whole width
 * (`.facts.prose`) instead of three narrow tracks at its left that wrapped a
 * line every few words.
 */
function accessFacts(property: PropertyTree['property'], input: ReportInput): string {
  if (input.audience === 'client') {
    return '';
  }
  const facts = PROPERTY_ACCESS_FIELDS.map((key) =>
    fact(PROPERTY_ACCESS_LABELS[key], property[key]),
  ).join('');
  return facts === '' ? '' : labelled('Access', `<dl class="facts prose">${facts}</dl>`);
}

function isPorts(value: unknown): value is readonly Port[] {
  return Array.isArray(value);
}

const PORT_COLUMNS: readonly Column[] = [
  { label: 'Port', width: 8 },
  { label: 'Label', width: 22 },
  { label: 'VLAN', width: 12 },
  { label: 'Connected to', width: 38 },
  { label: 'PoE', width: 10 },
  { label: 'PoE W', width: 10 },
];

/** The same columns with the module's, each of the others giving up some of its share. */
const PORT_MODULE_COLUMNS: readonly Column[] = [
  { label: 'Port', width: 7 },
  { label: 'Label', width: 18 },
  { label: 'VLAN', width: 9 },
  { label: 'Connected to', width: 28 },
  { label: 'PoE', width: 8 },
  { label: 'PoE W', width: 8 },
  { label: 'Module', width: 22 },
];

function portsTable(ports: readonly Port[]): string {
  // The module in a port's cage gets a column only when one port records one.
  const modules = ports.some((port) => transceiverText(port.module) !== '');
  const rows = ports.map((port) => [
    String(port.number),
    escapeKeepingWords(port.label),
    escapeKeepingWords(port.vlan),
    escapeKeepingWords(port.connectedTo),
    port.poe ? 'Yes' : 'No',
    port.poeWatts === undefined ? '' : String(port.poeWatts),
    ...(modules ? [escapeKeepingWords(transceiverText(port.module))] : []),
  ]);
  return dataTable(modules ? PORT_MODULE_COLUMNS : PORT_COLUMNS, rows);
}

const WAN_COLUMNS: readonly Column[] = [
  { label: 'WAN', width: 10 },
  { label: 'ISP', width: 12 },
  { label: 'Mode', width: 9 },
  { label: 'WAN IP', width: 15 },
  { label: 'Gateway', width: 12 },
  { label: 'VLAN', width: 7 },
  { label: 'Interface', width: 10 },
  { label: 'Account', width: 12 },
  { label: 'Support', width: 13 },
];

function wansTable(wans: readonly Wan[]): string {
  const rows = wans.map((wan, index) => [
    escapeKeepingWords(wanName(wan, index)),
    escapeKeepingWords(wan.isp),
    escapeKeepingWords(wan.mode),
    escapeKeepingWords(wan.ipAddress),
    escapeKeepingWords(wan.gateway),
    escapeKeepingWords(wan.vlan),
    escapeKeepingWords(wan.interfaceName),
    escapeKeepingWords(wanText(wan.accountNumber)),
    escapeKeepingWords(wanText(wan.supportPhone)),
  ]);
  return dataTable(WAN_COLUMNS, rows);
}

const RADIO_COLUMNS: readonly Column[] = [
  { label: 'Radio', width: 20 },
  { label: 'Band', width: 20 },
  { label: 'Channel', width: 20 },
  { label: 'Width', width: 20 },
  { label: 'TX power', width: 20 },
];

function radiosTable(radios: readonly Radio[]): string {
  const rows = radios.map((radio, index) => [
    escapeHtml(radioName(index)),
    escapeKeepingWords(radio.band),
    escapeKeepingWords(radio.channel),
    radio.width === '' ? '' : `${escapeHtml(radio.width)} MHz`,
    escapeKeepingWords(radio.txPower),
  ]);
  return dataTable(RADIO_COLUMNS, rows);
}

function detailValue(value: unknown): string {
  if (typeof value === 'boolean') {
    return value ? 'Yes' : 'No';
  }
  if (typeof value === 'number' || typeof value === 'string') {
    return String(value);
  }
  if (Array.isArray(value)) {
    return value.map(String).join(', ');
  }
  return '';
}

/**
 * A device's type-specific facts and its tables (ports, WAN links, radios),
 * apart: the facts join the identity facts in the card's one list, so the rows
 * of the two read as one grid rather than as two with a gap between them.
 */
function itemDetails(
  item: Item,
  input: ReportInput,
): { readonly facts: string; readonly tables: string } {
  // An access point's mounting prints as one line rather than a fact per key,
  // so the keys it is made of are skipped in the loop below.
  const mounting = describeMounting(item.details);
  const facts: string[] = mounting === '' ? [] : [fact(MOUNTING_LABEL, mounting)];
  let ports = '';
  for (const field of activeFields(item.type, item.details)) {
    if (MOUNTING_FIELD_KEYS.has(field.key)) {
      continue;
    }
    const value = item.details[field.key];
    if (field.kind === 'ports' && isPorts(value) && value.length > 0) {
      ports += labelled(field.label, portsTable(value));
      continue;
    }
    if (field.kind === 'wans') {
      if (isWanList(value) && value.length > 0) {
        ports += labelled(field.label, wansTable(value));
      }
      continue;
    }
    if (field.kind === 'radios') {
      if (isRadioList(value) && value.length > 0) {
        ports += labelled(field.label, radiosTable(value));
      }
      continue;
    }
    // A WLAN field holds ids, so it prints as the networks' own SSIDs; an id no
    // WLAN answers to says so rather than printing the id.
    if (field.kind === 'wlans' || field.kind === 'wlan') {
      const ids = field.kind === 'wlan' ? [value] : Array.isArray(value) ? value : [];
      const named = ids
        .filter((id) => typeof id === 'string' && id !== '')
        .map(
          (id) => input.wlans?.find((wlan) => wlan.id === id)?.ssid ?? 'A WLAN no longer recorded',
        )
        .join(', ');
      facts.push(fact(field.label, named));
      continue;
    }
    facts.push(fact(field.label, detailValue(value)));
  }
  const poe = poeFigure(item);
  if (poe !== null) {
    facts.push(fact('PoE in use', poe));
  }
  if (input.audience === 'internal') {
    const definition = input.customTypes?.find((type) => type.id === item.details['customType']);
    const values = customValuesSchema.parse(item.details['custom'] ?? {});
    for (const field of definition?.fields ?? []) {
      const value = values[field.key];
      if (value !== undefined && value !== '')
        facts.push(fact(field.label, customValueText(value)));
    }
  }
  for (const extra of item.extras) {
    facts.push(fact(extra.key, extra.value));
  }
  return { facts: facts.filter((entry) => entry !== '').join(''), tables: ports };
}

/**
 * A device's service history: what has been done to it and what is still wrong
 * with it, the newest first. Internal only, like the notes log: it is what a
 * technician wrote on site, and a client's copy of the report has never carried
 * that.
 */
function serviceList(itemId: string, input: ReportInput): string {
  const entries = input.audience === 'client' ? [] : (input.service?.get(itemId) ?? []);
  if (entries.length === 0) {
    return '';
  }
  const rows = entries
    .map(
      (entry) =>
        `<li><span class="by">${escapeKeepingWords(describeServiceEntry(entry))}</span>${escapeHtml(entry.summary)}${entry.notes === '' ? '' : ` — ${escapeHtml(entry.notes)}`}</li>`,
    )
    .join('');
  return labelled('Service history', `<ul class="notes">${rows}</ul>`);
}

function linkList(itemId: string, links: ReportInput['links']): string {
  const views = links.get(itemId);
  if (views === undefined || views.length === 0) {
    return '';
  }
  const rows = views
    .map((view) => {
      const cable = describeLinkCable(view);
      const detail = cable === '' ? '' : ` <span class="meta">(${escapeHtml(cable)})</span>`;
      // The link's chosen color as a small swatch; the text still names the
      // link in full, so the color is never the only signal. A colored line's
      // swatch stands where its bullet would, so every line carries one mark,
      // not a bullet and a swatch side by side.
      if (view.color === null) {
        return `<li>${escapeKeepingWords(describeConnection(view))}${detail}</li>`;
      }
      const swatch = `<span class="swatch" role="img" aria-label="${escapeHtml(DROP_COLOR_LABELS[view.color])}" title="${escapeHtml(DROP_COLOR_LABELS[view.color])}" style="background:${DROP_COLOR_HEX[view.color]}"></span>`;
      return `<li class="coloured">${swatch}${escapeKeepingWords(describeConnection(view))}${detail}</li>`;
    })
    .join('');
  return labelled('Links', `<ul class="links">${rows}</ul>`);
}

const OUTLET_COLUMNS: readonly Column[] = [
  { label: 'Outlet', width: 15 },
  { label: 'Feeds', width: 85 },
];

/** A source's outlets, and what a UPS takes down with it when it fails. */
function powerBlock(item: Item, power: ReportInput['power']): string {
  const facts = power.get(item.id);
  if (facts === undefined || facts.outlets.length === 0) {
    return '';
  }
  const rows = facts.outlets.map((row) => [
    String(row.outlet),
    row.fedName === '' ? '<span class="empty">Free</span>' : escapeKeepingWords(row.fedName),
  ]);
  const failure =
    facts.dependents.length === 0
      ? ''
      : `<p class="meta">If this UPS fails: ${escapeHtml(facts.dependents.join(', '))}</p>`;
  // What it carries against what it can supply, as the device page says it.
  const figure = facts.load === null ? null : powerLoadFigure(facts.load);
  const load = figure === null ? '' : `<p class="meta">Load: ${escapeHtml(figure)}</p>`;
  return `${labelled('Outlets', dataTable(OUTLET_COLUMNS, rows))}${load}${failure}`;
}

/**
 * The vendor a device names: the contact's own name when it names one of the
 * client's contacts, the free text otherwise, and a plain word when the contact
 * has since been removed — never the bare id.
 */
function vendorName(item: Item, input: ReportInput): string {
  if (item.supplierContactId === null) {
    return item.supplier;
  }
  for (const list of input.contacts.values()) {
    const contact = list.find((entry) => entry.id === item.supplierContactId);
    if (contact !== undefined) {
      return item.supplier === '' || item.supplier === contact.name
        ? contact.name
        : `${contact.name} (${item.supplier})`;
    }
  }
  return item.supplier === ''
    ? 'A contact that is no longer recorded'
    : `${item.supplier} (contact no longer recorded)`;
}

/**
 * The invoice files filed on a device, by name. The bytes are in the Files
 * section as always; this names them beside what the device cost so the
 * purchase reads in one place.
 */
function invoiceNames(itemId: string, input: ReportInput): string {
  return (input.files.get(itemId) ?? [])
    .filter((file) => file.kind === INVOICE_KIND)
    .map((file) => (file.title === '' ? file.filename : file.title))
    .join(', ');
}

/**
 * What a device was bought for, from whom, and on which papers. It is the
 * team's own business: a client's copy (the portal's report, a share link, a
 * snapshot, a handover pack) has none of it.
 */
function purchaseFacts(item: Item, input: ReportInput): string {
  if (input.audience === 'client') {
    return '';
  }
  return [
    fact('Supplier', vendorName(item, input)),
    fact('Order reference', item.orderRef),
    fact('PO number', item.poNumber),
    fact('Cost', formatCost(item.costCents, input.currency, input.locale)),
    fact('Invoice', invoiceNames(item.id, input)),
  ].join('');
}

function itemBlock(
  item: Item,
  input: ReportInput,
  level: number,
  position?: number,
  rackPosition = '',
): string {
  const tag = headingTag(level);
  const label = ITEM_TYPE_DEFINITIONS[item.type].label;
  const badge = position === undefined ? '' : `<span class="position">${String(position)}</span>`;
  const status = itemStatusTag(item);
  const chip = status === '' ? '' : ` <span class="tag">${escapeHtml(status)}</span>`;
  const identity = [
    fact('Short ID', item.identifier),
    fact('Make', item.make),
    fact('Model', item.model),
    fact('Serial', item.serial),
    fact('IP address', item.ipAddress),
    fact('MAC address', item.macAddress),
    fact('Other MACs', describeExtraMacs(item.extraMacs)),
    fact('Firmware', item.firmware),
    fact('Location', item.locationNote),
    fact('Rack position', rackPosition),
    fact('Purchased', item.purchasedOn ?? ''),
    fact('Installed on', item.installedOn ?? ''),
    fact('Warranty ends', item.warrantyEnds ?? ''),
    fact('Support ends', supportEndText(effectiveSupportEnd(item, input.models ?? NO_MODELS))),
    fact('End of sale', input.models?.get(modelKey(item))?.saleEnds ?? ''),
    // The rest of the asset register. The vendor reads as the contact's own
    // name where the device names one and that contact is still recorded; the
    // free text beside it is what a device with no contact says.
    fact('In service from', item.operationStart ?? ''),
    fact('Decommissioned', item.decommissionedOn ?? ''),
    purchaseFacts(item, input),
    fact('Power', input.power.get(item.id)?.fedBy ?? ''),
  ].join('');
  const heading = nodeHeading(
    nodeQr(input.qrOrigin ?? '', 'item', item.id, item.name),
    tag,
    `${badge}${escapeKeepingWords(item.name)} <span class="meta">(${escapeHtml(label)})</span>${chip}`,
  );
  const details = itemDetails(item, input);
  const facts = `${identity}${details.facts}`;
  return `<article class="item">${heading}${flagList(item.id, input)}${facts === '' ? '' : `<dl class="facts">${facts}</dl>`}${details.tables}${powerBlock(item, input.power)}${serviceList(item.id, input)}${linkList(item.id, input.links)}${annotationLines(item.id, input)}${notesLog(item.id, input)}${filesLine(item.id, input)}${photoGallery(item.id, input.photos)}</article>`;
}

/** Property inventory has no room heading; reuse the normal device rendering. */
function inventorySection(propertyId: string, input: ReportInput): string {
  if (input.audience === 'client') return '';
  const items = input.inventory?.get(propertyId) ?? [];
  return items.length === 0
    ? ''
    : `<h3>Unplaced devices</h3>${items.map((item) => itemBlock(item, input, ROOM_HEADING_BASE + 1)).join('')}`;
}

function photoGallery(nodeId: string, photos: ReportInput['photos']): string {
  const list = photos.get(nodeId);
  if (list === undefined || list.length === 0) {
    return '';
  }
  const figures = list
    .map((photo) => {
      const caption =
        photo.caption === '' ? '' : `<figcaption>${escapeHtml(photo.caption)}</figcaption>`;
      // The date sits under the caption, and stands alone when there is none.
      const taken = `<p class="taken">${escapeKeepingWords(formatTakenAt(photo.takenAt))}</p>`;
      // Where it was taken, when a position was recorded. A photo without one
      // prints nothing here rather than a claim of nowhere.
      const where =
        photo.point === null
          ? ''
          : `<p class="taken">${escapeHtml(formatPhotoPoint(photo.point))}</p>`;
      return `<li><figure><img src="${photo.dataUri}" alt="${escapeHtml(photo.caption)}" width="${String(photo.width)}" height="${String(photo.height)}">${caption}${taken}${where}</figure></li>`;
    })
    .join('');
  return `<ul class="photos">${figures}</ul>`;
}

function dropLength(drop: CableDrop): string {
  return drop.lengthValue === null ? '' : `${String(drop.lengthValue)} ${drop.lengthUnit}`;
}

/** The device the run reaches, with its port. */
function dropDestination(drop: CableDrop, nodeNames: ReportInput['nodeNames']): string {
  if (drop.toNode === null) {
    return '';
  }
  const name = nodeNames.get(drop.toNode.id) ?? '';
  return drop.toNode.port === null ? name : `${name} port ${String(drop.toNode.port)}`;
}

function dropOrigin(drop: CableDrop, nodeNames: ReportInput['nodeNames']): string {
  const linked = drop.fromNode === null ? '' : (nodeNames.get(drop.fromNode.id) ?? '');
  return [drop.fromLocationText, linked].filter((part) => part !== '').join(' — ');
}

/** Each run's photos beneath the table, headed by its label; runs without any add nothing. */
function dropPhotos(drops: readonly CableDrop[], photos: ReportInput['photos']): string {
  return drops
    .map((drop) => {
      const gallery = photoGallery(drop.id, photos);
      return gallery === '' ? '' : labelled(`Photos: ${drop.label}`, gallery);
    })
    .join('');
}

const DROP_COLUMNS: readonly Column[] = [
  { label: 'Cable ID', width: 9 },
  { label: 'Label', width: 13 },
  { label: 'Length', width: 7 },
  { label: 'Cable', width: 7 },
  { label: 'Termination', width: 10 },
  { label: 'Status', width: 10 },
  { label: 'From', width: 12 },
  { label: 'To', width: 12 },
  { label: 'Test', width: 11 },
  { label: 'Files and notes', width: 9 },
];

/**
 * A client's copy has no files, flags, or notes to put in the last column
 * (`filesLine`, `flagList`, `notesLog`), so it leaves the column out rather
 * than print one that is always empty, and gives its share to the words.
 */
const CLIENT_DROP_COLUMNS: readonly Column[] = [
  { label: 'Cable ID', width: 10 },
  { label: 'Label', width: 14 },
  { label: 'Length', width: 8 },
  { label: 'Cable', width: 8 },
  { label: 'Termination', width: 11 },
  { label: 'Status', width: 11 },
  { label: 'From', width: 13 },
  { label: 'To', width: 13 },
  { label: 'Test', width: 12 },
];

function dropsTable(drops: readonly CableDrop[], input: ReportInput): string {
  const { nodeNames } = input;
  if (drops.length === 0) {
    return '';
  }
  const client = input.audience === 'client';
  const rows = drops.map((drop) => [
    escapeKeepingWords(drop.cableId),
    `${escapeKeepingWords(drop.label)}${identifierTag(drop.identifier)}`,
    escapeKeepingWords(dropLength(drop)),
    escapeKeepingWords(CABLE_TYPE_LABELS[drop.cableType]),
    escapeKeepingWords(TERMINATION_TYPE_LABELS[drop.terminationType]),
    `${escapeHtml(DROP_STATUS_LABELS[drop.status])}${drop.color === null ? '' : ` (${escapeHtml(DROP_COLOR_LABELS[drop.color])})`}`,
    escapeKeepingWords(dropOrigin(drop, nodeNames)),
    escapeKeepingWords(dropDestination(drop, nodeNames)),
    escapeKeepingWords(describeCableTest(drop)),
    ...(client
      ? []
      : [
          `${flagList(drop.id, input)}${filesLine(drop.id, input)}${annotationLines(drop.id, input)}${notesLog(drop.id, input)}`,
        ]),
  ]);
  const table = dataTable(client ? CLIENT_DROP_COLUMNS : DROP_COLUMNS, rows);
  return `${labelled('Cable runs', table)}${dropPhotos(drops, input.photos)}`;
}

function identifierTag(identifier: string): string {
  return identifier === '' ? '' : ` <code>${escapeHtml(identifier)}</code>`;
}

function roomSection(tree: RoomTree, input: ReportInput, level: number): string {
  const tag = headingTag(level);
  const kind =
    tree.room.spaceType === 'external' ? ' <span class="meta">(external location)</span>' : '';
  const floor =
    tree.room.floor === ''
      ? ''
      : ` <span class="meta">(floor ${escapeHtml(tree.room.floor)})</span>`;
  const items = tree.items.map((item) => itemBlock(item, input, level + 2)).join('');
  const racks = tree.racks
    .map((rack) => {
      const rackTag = headingTag(level + 1);
      const dimensions = rackDimensions(rack.rack);
      const size =
        dimensions === '' ? '' : ` <span class="meta">(${escapeKeepingWords(dimensions)})</span>`;
      // The U numbers come off the same layout the elevation draws, so the
      // printed report and the screen name each position identically.
      const layout = rackLayout(rack.rack.units, rack.items);
      // In the rack's own numbering, as the screen draws it.
      const positionOf = (item: Item): string => {
        const position = positionInRack(layout, item.id);
        return position === null
          ? ''
          : rackPositionLabel(position, layoutNumbering(layout, rack.rack.numbering));
      };
      // The rack drawn as a front elevation, from the same layout.
      const elevation = rackElevationSvg(
        rack.rack.name,
        rack.rack.units,
        rack.items,
        rack.rack.numbering,
      );
      const drawing = elevation === '' ? '' : `<figure class="elevation">${elevation}</figure>`;
      const contents =
        rack.items.length === 0
          ? '<p class="empty">Nothing mounted.</p>'
          : rack.items
              .map((item, index) => itemBlock(item, input, level + 2, index + 1, positionOf(item)))
              .join('');
      const heading = nodeHeading(
        nodeQr(input.qrOrigin ?? '', 'rack', rack.rack.id, rack.rack.name),
        rackTag,
        `Rack: ${escapeKeepingWords(rack.rack.name)}${identifierTag(rack.rack.identifier)}${size}`,
      );
      return `<section>${heading}${flagList(rack.rack.id, input)}${annotationLines(rack.rack.id, input)}${notesLog(rack.rack.id, input)}${filesLine(rack.rack.id, input)}${photoGallery(rack.rack.id, input.photos)}${drawing}${labelled('Contents, top to bottom', contents)}</section>`;
    })
    .join('');
  const subRooms = tree.rooms.map((room) => roomSection(room, input, level + 1)).join('');
  const empty =
    tree.items.length === 0 &&
    tree.racks.length === 0 &&
    tree.drops.length === 0 &&
    tree.rooms.length === 0
      ? '<p class="empty">Nothing recorded in this room.</p>'
      : '';
  const heading = nodeHeading(
    nodeQr(input.qrOrigin ?? '', 'room', tree.room.id, tree.room.name),
    tag,
    `${escapeKeepingWords(tree.room.name)}${identifierTag(tree.room.identifier)}${kind}${floor}`,
  );
  return `<section>${heading}${flagList(tree.room.id, input)}${annotationLines(tree.room.id, input)}${notesLog(tree.room.id, input)}${filesLine(tree.room.id, input)}${planSection(tree.room.id, input.plans)}${photoGallery(tree.room.id, input.photos)}${items}${racks}${dropsTable(tree.drops, input)}${subRooms}${empty}</section>`;
}

const PANEL_COLUMNS: readonly Column[] = [
  { label: 'Position', width: 8 },
  { label: 'State', width: 14 },
  { label: 'Rear (run)', width: 24 },
  { label: 'Front (patch)', width: 18 },
  { label: 'Cable', width: 8 },
  { label: 'Tested', width: 28 },
];

/** One panel's schedule: a row per position, with the rear run, the front patch, cable, and verdict. */
function panelBlock(entry: PanelScheduleEntry): string {
  const rows = entry.rows.map((row) => [
    escapeKeepingWords(row.cassette === '' ? row.label : `${row.cassette} · ${row.label}`),
    escapeHtml(PORT_STATE_LABELS[row.state]),
    escapeKeepingWords(describePanelEnd(row.rear)),
    escapeKeepingWords(describePanelEnd(row.front)),
    escapeKeepingWords(row.cableTypeLabel),
    escapeKeepingWords(row.test),
  ]);
  const tested = `${String(entry.testedCount)} tested, ${String(entry.untestedCount)} untested`;
  const place =
    entry.place === '' ? '' : ` <span class="meta">(${escapeKeepingWords(entry.place)})</span>`;
  return `<h3>${escapeKeepingWords(entry.panel.name)}${place}</h3><p class="meta">${String(entry.rows.length)} of ${String(entry.capacity)} positions in use · ${escapeHtml(tested)}</p>${dataTable(PANEL_COLUMNS, rows)}`;
}

/** Every run in the scope, in tree order, for the cable-ID and label index. */
function allDrops(rooms: readonly RoomTree[]): CableDrop[] {
  return rooms.flatMap((room) => [...room.drops, ...allDrops(room.rooms)]);
}

const CABLING_COLUMNS: readonly Column[] = [
  { label: 'Cable ID', width: 12 },
  { label: 'Label', width: 22 },
  { label: 'Cable', width: 10 },
  { label: 'Near-end label', width: 28 },
  { label: 'Far-end label', width: 28 },
];

/**
 * The cable-ID and wire-label index: every run's cable ID with the label each
 * of its two ends should wear — the ID and where the far end lands — so the
 * report doubles as a both-ends label sheet for the property.
 */
function cablingSection(input: ReportInput): string {
  const drops = input.properties.flatMap((property) => allDrops(property.rooms));
  if (drops.length === 0) {
    return '';
  }
  const rows = drops.map((drop) => {
    const near = dropOrigin(drop, input.nodeNames);
    const far = dropDestination(drop, input.nodeNames);
    const nearLabel = `${drop.cableId} → ${far === '' ? drop.label : far}`;
    const farLabel = `${drop.cableId} → ${near === '' ? drop.label : near}`;
    return [
      escapeKeepingWords(drop.cableId),
      `${escapeKeepingWords(drop.label)}${identifierTag(drop.identifier)}`,
      escapeKeepingWords(CABLE_TYPE_LABELS[drop.cableType]),
      escapeKeepingWords(nearLabel),
      escapeKeepingWords(farLabel),
    ];
  });
  return `<section class="schedule"><h2>Cable IDs and labels</h2><p class="meta">One ID per run, and the flag each end should wear.</p>${dataTable(CABLING_COLUMNS, rows)}</section>`;
}

/** The whole patch-panel schedule; nothing at all when there are no panels. */
function panelScheduleSection(entries: readonly PanelScheduleEntry[]): string {
  if (entries.length === 0) {
    return '';
  }
  return `<section class="schedule"><h2>Patch schedule</h2>${entries.map((entry) => panelBlock(entry)).join('')}</section>`;
}

/** Headline counts and every device type present, for a client or a property. */
function glance(summary: TreeSummary, heading: string, level: 'h2' | 'h3'): string {
  const types = typeCounts(summary)
    .map((entry) => `<li>${escapeHtml(entry.label)} <strong>${String(entry.count)}</strong></li>`)
    .join('');
  return `<section class="glance"><${level}>${escapeHtml(heading)}</${level}><ul><li>Rooms <strong>${String(summary.rooms)}</strong></li><li>Racks <strong>${String(summary.racks)}</strong></li>${summary.rackUnits === 0 ? '' : `<li>Rack space <strong>${String(summary.rackUnitsUsed)} of ${String(summary.rackUnits)}U</strong></li>`}<li>Devices &amp; parts <strong>${String(summary.items)}</strong></li><li>Cable runs <strong>${String(summary.drops)}</strong></li><li>Cable used <strong>${escapeHtml(formatCable(summary))}</strong></li></ul>${types === '' ? '<p class="meta">No devices recorded.</p>' : `<ul class="types">${types}</ul>`}</section>`;
}

/** A step's mark in the Done column: a check, "N/A" for a step set aside, or nothing while open. */
function stepMark(item: ChecklistItem): string {
  if (item.na) {
    return '<span class="na">N/A</span>';
  }
  return item.done ? '✓' : '';
}

/** The step's photo as a thumbnail, or nothing when it has none to print. */
function stepPhoto(item: ChecklistItem, input: ReportInput): string {
  const photo = input.stepPhotos?.get(item.id);
  return photo === undefined
    ? ''
    : `<img class="step-photo" src="${photo.dataUri}" alt="${escapeHtml(`Taken for: ${item.text}`)}" width="${String(photo.width)}" height="${String(photo.height)}">`;
}

const CHECKLIST_COLUMNS: readonly Column[] = [
  { label: 'Done', width: 6, className: 'tick' },
  { label: 'Step', width: 32 },
  { label: 'Answer', width: 12 },
  { label: 'Photo', width: 10 },
  { label: 'By', width: 11 },
  { label: 'When', width: 14 },
  { label: 'Note', width: 15 },
];

/**
 * One list: its name, template, standing, and maker, then a row per step with
 * the check or N/A, the answer and the photo it recorded, who resolved it, when,
 * and the note.
 */
function checklistBlock({ checklist, items }: ReportChecklist, input: ReportInput): string {
  const standing =
    checklist.completedAt === null
      ? checklistProgress(stepCounts(items))
      : `Complete ${formatGeneratedAt(checklist.completedAt)}`;
  const meta = `${templateLabel(checklist.templateName)} · ${standing} · made by ${shownName(checklist)} ${formatGeneratedAt(checklist.createdAt)}`;
  const rows = items.map((item) => [
    stepMark(item),
    escapeKeepingWords(item.text),
    escapeKeepingWords(answerText(item)),
    stepPhoto(item, input),
    item.done ? escapeKeepingWords(doneByName(item)) : '',
    item.doneAt === null ? '' : escapeKeepingWords(formatGeneratedAt(item.doneAt)),
    escapeKeepingWords(item.note),
  ]);
  const steps =
    items.length === 0
      ? '<p class="empty">No steps written yet.</p>'
      : dataTable(CHECKLIST_COLUMNS, rows);
  return `<section class="checklist"><h4>${escapeHtml(checklist.name)} <span class="meta">(${escapeKeepingWords(meta)})</span></h4>${steps}${signoffBlock(checklist.id, input)}</section>`;
}

/** The signature itself: the drawn image, the typed name, or the name alone when the image is gone. */
function signatureMark({ signoff, dataUri }: ReportSignoff): string {
  if (signoff.method === 'drawn' && dataUri !== '') {
    return `<img class="signature" src="${dataUri}" alt="${escapeHtml(`Signature of ${signoff.signerName}`)}" width="${String(signoff.width ?? '')}" height="${String(signoff.height ?? '')}">`;
  }
  return `<p class="typed">${escapeHtml(signoff.signerName)}</p>`;
}

/** "Signed by hand: Ana Ruiz, Site manager · 2026-11-10 14:05 UTC · captured by Randy N". */
function signoffMeta(signoff: Signoff): string {
  return `${SIGNOFF_METHOD_LABELS[signoff.method]}: ${signerText(signoff)} · ${formatGeneratedAt(signoff.signedAt)} · captured by ${shownName(signoff)}`;
}

/**
 * A checklist's or work order's customer sign-off: the one that stands with its
 * signature, and every earlier one that was re-opened, with who re-opened it
 * and why; nothing while it has never been signed.
 */
function signoffBlock(recordId: string, input: ReportInput): string {
  const entries = input.signoffs?.get(recordId) ?? [];
  if (entries.length === 0) {
    return '';
  }
  const standing = entries.find((entry) => entry.signoff.reopenedAt === null);
  const reopened = entries
    .filter((entry) => entry.signoff.reopenedAt !== null)
    .map(
      ({ signoff }) =>
        `<li>${escapeHtml(signoffMeta(signoff))} — re-opened by ${escapeHtml(reopenedByName(signoff))} ${escapeHtml(formatGeneratedAt(signoff.reopenedAt ?? ''))}: ${escapeHtml(signoff.reopenReason)}</li>`,
    )
    .join('');
  const current =
    standing === undefined
      ? '<p class="meta">Re-opened; not signed off again yet.</p>'
      : `${signatureMark(standing)}<p class="meta">${escapeKeepingWords(signoffMeta(standing.signoff))}</p>`;
  return `<div class="signoff"><p class="meta"><strong>Customer sign-off</strong></p>${current}${reopened === '' ? '' : `<ul class="reopened">${reopened}</ul>`}</div>`;
}

/** The property's checklists, oldest first; nothing at all when it has none. */
function checklistSection(propertyId: string, input: ReportInput): string {
  // A step's note is free text a technician wrote on site, the same kind of
  // thing the notes log holds, so a client's copy carries no checklists.
  if (input.audience === 'client') {
    return '';
  }
  const lists = input.checklists.get(propertyId);
  if (lists === undefined || lists.length === 0) {
    return '';
  }
  return `<h3>Checklists</h3>${lists.map((entry) => checklistBlock(entry, input)).join('')}`;
}

const WORK_ORDER_COLUMNS: readonly Column[] = [
  { label: 'Done', width: 6, className: 'tick' },
  { label: 'Kind', width: 14 },
  { label: 'What', width: 30 },
  { label: 'Note', width: 50 },
];

/**
 * One work order: its standing, then a row per line with the check, kind,
 * subject, and note, then the material list and the customer's sign-off.
 */
function workOrderBlock({ workOrder, lines }: WorkOrderWithLines, input: ReportInput): string {
  const done = lines.filter((line) => line.done).length;
  const meta = [
    WORK_ORDER_STATE_LABELS[workOrder.state],
    workOrder.scheduledOn === null ? '' : `scheduled ${workOrder.scheduledOn}`,
    workOrder.assignee === '' ? '' : `assigned to ${workOrder.assignee}`,
    workOrderProgress({ done, total: lines.length }),
    `made by ${shownName(workOrder)} ${formatGeneratedAt(workOrder.createdAt)}`,
    workOrder.completedAt === null ? '' : `completed ${formatGeneratedAt(workOrder.completedAt)}`,
  ]
    .filter((part) => part !== '')
    .join(' · ');
  const rows = lines.map((line) => [
    line.done ? '✓' : '',
    escapeHtml(WORK_ORDER_LINE_KIND_LABELS[line.kind]),
    escapeKeepingWords(line.subject.name),
    escapeKeepingWords(line.note),
  ]);
  const table =
    lines.length === 0
      ? '<p class="empty">Nothing listed yet.</p>'
      : dataTable(WORK_ORDER_COLUMNS, rows);
  const materials = materialList(lines)
    .map(
      (row) =>
        `<li>${escapeHtml(row.label)} × ${String(row.count)}${row.detail === '' ? '' : ` — ${escapeHtml(row.detail)}`}</li>`,
    )
    .join('');
  const notes = workOrder.notes === '' ? '' : `<p>${escapeHtml(workOrder.notes)}</p>`;
  const ticketMeta = ticketSuffixHtml(workOrder.ticketRef, workOrder.ticketUrl);
  return `<section class="checklist"><h4>${escapeHtml(workOrder.title)} <span class="meta">(${escapeKeepingWords(meta)}${ticketMeta})</span></h4>${notes}${table}${materials === '' ? '' : labelled('Materials', `<ul>${materials}</ul>`)}${signoffBlock(workOrder.id, input)}</section>`;
}

const DANTE_COLUMNS: readonly Column[] = [
  { label: 'TX device', width: 18 },
  { label: 'TX channel', width: 14 },
  { label: 'RX device', width: 18 },
  { label: 'RX channel', width: 14 },
  { label: 'Format', width: 14 },
];

/** The property's Dante routes; a client's copy has each one's flow, never the team's notes on it. */
function danteSection(propertyId: string, input: ReportInput): string {
  const routes = input.danteRoutes?.get(propertyId);
  if (routes === undefined || routes.length === 0) {
    return '';
  }
  const client = input.audience === 'client';
  const last: Column = { label: client ? 'Flow' : 'Flow / notes', width: 22 };
  const rows = routes.map((route) => {
    const format = [route.sampleRate, route.encoding].filter((part) => part !== '').join(' · ');
    const flow = route.multicastFlow === '' ? '' : `Flow: ${route.multicastFlow}`;
    const extra = client
      ? route.multicastFlow
      : [flow, route.notes].filter((part) => part !== '').join(' — ');
    return [
      escapeHtml(route.txDevice),
      escapeHtml(route.txChannel),
      escapeHtml(route.rxDevice),
      escapeHtml(route.rxChannel),
      escapeKeepingWords(format),
      escapeHtml(extra),
    ];
  });
  return `<h3>Dante audio routing</h3>${dataTable([...DANTE_COLUMNS, last], rows)}`;
}

/** The property's work orders, oldest first; nothing for a client's copy or a property without any. */
function workOrderSection(propertyId: string, input: ReportInput): string {
  if (input.audience === 'client') {
    return '';
  }
  const orders = input.workOrders?.get(propertyId);
  if (orders === undefined || orders.length === 0) {
    return '';
  }
  return `<h3>Work orders</h3>${orders.map((entry) => workOrderBlock(entry, input)).join('')}`;
}

/** Private structured records are deliberately absent from public share reports. */
function recordsSection(propertyId: string, input: ReportInput): string {
  if (input.audience !== 'internal') return '';
  const records = (input.records ?? []).filter((record) => record.propertyId === propertyId);
  if (records.length === 0) return '';
  return `<h3>Records</h3>${records
    .map((record) => {
      const definition = input.customTypes?.find((type) => type.id === record.customTypeId);
      const values = record.customValues ?? {};
      const fields = (definition?.fields ?? [])
        .map((field) => {
          const value = values[field.key];
          return value === undefined || value === ''
            ? ''
            : fact(field.label, customValueText(value));
        })
        .join('');
      return `<h4>${escapeHtml(record.name)}</h4><dl>${fact('Type', definition?.name ?? record.kind)}${fact('Identifier', record.identifier)}${fact('Expires', record.expiresOn)}${fact('Notes', record.renewalNotes)}${fields}</dl>`;
    })
    .join('')}`;
}

function propertySection(tree: PropertyTree, input: ReportInput): string {
  const inventory =
    input.audience === 'client' ? [] : (input.inventory?.get(tree.property.id) ?? []);
  const address = [tree.property.city, tree.property.region, tree.property.postalCode]
    .filter((part) => part !== '')
    .join(', ');
  const kind = PROPERTY_KIND_LABELS[tree.property.kind];
  return `<h2>${escapeHtml(tree.property.name)}</h2>${identifierTag(tree.property.identifier)}${flagList(tree.property.id, input)}<p class="meta">${escapeHtml(kind)}${address === '' ? '' : ` · ${escapeHtml(address)}`}</p>${contactsTable(tree.property.id, input.contacts)}${accessFacts(tree.property, input)}${vlansTable(tree.property.id, input.client.id, input.vlans)}${annotationLines(tree.property.id, input)}${notesLog(tree.property.id, input)}${filesLine(tree.property.id, input)}${planSection(tree.property.id, input.plans)}${floorPlansSection(tree.property.id, input.floorPlans)}${photoGallery(tree.property.id, input.photos)}${glance(summarizeRooms(tree.rooms, inventory), 'This property at a glance', 'h3')}${checklistSection(tree.property.id, input)}${workOrderSection(tree.property.id, input)}${danteSection(tree.property.id, input)}${recordsSection(tree.property.id, input)}`;
}

/**
 * The documentation score of each property in the report on the cover: the
 * percentage, then each check with something missing and how many, so the
 * binder says plainly what is still undocumented. Nothing on a client's copy,
 * which never loads it.
 */
function completenessCover(input: ReportInput): string {
  const lines = input.properties.flatMap((tree) => {
    const score = input.completeness?.get(tree.property.id);
    if (score === undefined) {
      return [];
    }
    const gaps = gapsOf(score)
      .map(
        (gap) =>
          `<li>${escapeHtml(COMPLETENESS_CHECK_LABELS[gap.key])}${gap.total > 1 ? `: ${String(gap.total - gap.done)} of ${String(gap.total)}` : ''}</li>`,
      )
      .join('');
    return [
      `<p><strong>${escapeHtml(tree.property.name)}: ${String(score.percent)}% documented</strong></p>${gaps === '' ? '' : `<ul>${gaps}</ul>`}`,
    ];
  });
  return lines.length === 0
    ? ''
    : `<section class="completeness" aria-label="Documentation completeness">${lines.join('')}</section>`;
}

/** Who made the report: the company when one is set, else the product. */
export function madeBy(input: Pick<ReportInput, 'appName' | 'branding'>): string {
  return input.branding.company === '' ? input.appName : input.branding.company;
}

/** The Free plan's footer line: "Made with Cablefolio." */
export function madeWithLine(appName: string): string {
  return `Made with ${appName}.`;
}

/** The logo and company name above the title, or nothing when neither is set. */
function brandLine(branding: ReportBranding): string {
  const logo =
    branding.logoDataUri === ''
      ? ''
      : `<img class="logo" src="${escapeHtml(branding.logoDataUri)}" alt="${escapeHtml(branding.company === '' ? 'Logo' : branding.company)}">`;
  const company =
    branding.company === '' ? '' : `<span class="company">${escapeHtml(branding.company)}</span>`;
  return logo === '' && company === '' ? '' : `<p class="brand">${logo}${company}</p>`;
}

/**
 * The line under the title: the client and when the report was made, and by
 * whom when the brand line above does not already say it — a company name
 * set in the branding was printed twice, over the title and again here.
 */
function headerFacts(input: ReportInput): string {
  return [
    `Client: ${input.client.name}`,
    `Generated ${formatGeneratedAt(input.generatedAt)}`,
    ...(input.branding.company === '' ? [madeBy(input)] : []),
  ].join(' · ');
}

/** The complete report document. */
export function buildReportHtml(input: ReportInput): string {
  const properties =
    input.properties.length === 0
      ? '<p class="empty">No properties recorded.</p>'
      : input.properties
          .map((property) => {
            const rooms =
              property.rooms.length === 0
                ? '<p class="empty">No rooms recorded.</p>'
                : property.rooms
                    .map((room) => roomSection(room, input, ROOM_HEADING_BASE))
                    .join('');
            return `<section>${propertySection(property, input)}${rooms}${inventorySection(property.property.id, input)}</section>`;
          })
          .join('');
  const omitted =
    input.omittedPhotos === 0
      ? ''
      : `<p class="meta">${plural(input.omittedPhotos, 'more photo is', 'more photos are')} in the app but not in this report.</p>`;
  const locale = input.locale ?? DEFAULT_LOCALE;
  const dirAttr = isRtlLocale(locale) ? ' dir="rtl"' : '';
  return `<!doctype html>
<html lang="${escapeHtml(locale)}"${dirAttr}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>${escapeHtml(input.title)} — ${escapeHtml(input.appName)}</title>
<style>${STYLESHEET}</style>
</head>
<body>
<header>
${brandLine(input.branding)}
<h1>${escapeHtml(input.title)}</h1>
<p class="meta">${escapeKeepingWords(headerFacts(input))}</p>
${input.branding.cover === '' ? '' : `<p class="cover">${escapeHtml(input.branding.cover)}</p>`}
${sharedBannerHtml(input.banner)}
${flagList(input.client.id, input)}
${input.galleryHref === '' ? '' : `<p class="meta gallery"><a href="${escapeHtml(input.galleryHref)}">Photo gallery</a></p>`}
${completenessCover(input)}
${contactsTable(input.client.id, input.contacts)}
${wlansTable(input.wlans ?? [], input.vlans)}
${circuitsTable(input.circuits ?? [])}
${annotationLines(input.client.id, input)}${notesLog(input.client.id, input)}
${filesLine(input.client.id, input)}
${photoGallery(input.client.id, input.photos)}
</header>
<main>
${input.properties.length === 0 ? '' : glance(summarizeProperties(input.properties, input.audience === 'client' ? [] : [...(input.inventory?.values() ?? [])].flat()), 'At a glance', 'h2')}
${topologySection('Topology', input.topology)}
${topologySection('Wiring diagram', input.wiring)}
${topologySection('Layer 3 map', input.layer3 ?? '')}
${input.sections.cabling ? cablingSection(input) : ''}
${panelScheduleSection(input.panelSchedule)}
${properties}
${omitted}
</main>
<footer>${escapeHtml(madeBy(input))} report for ${escapeHtml(input.title)}, generated ${escapeHtml(formatGeneratedAt(input.generatedAt))}.${input.branding.footer === '' ? '' : ` ${escapeHtml(input.branding.footer)}`}${input.madeWith === true ? ` <span class="made-with">${escapeHtml(madeWithLine(input.appName))}</span>` : ''}</footer>
</body>
</html>
`;
}
