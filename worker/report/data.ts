// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { indexClient, viewConnection } from '../../shared/connections.ts';
import {
  REPORT_PHOTOS_MAX_BYTES,
  REPORT_PHOTOS_PER_NODE,
  REPORT_PICTURES_MAX_BYTES,
  REPORT_PLAN_MAX_BYTES,
} from '../../shared/constants.ts';
import { buildPanelSchedule } from '../../shared/panel-schedule.ts';
import { type PowerFacts, powerFacts } from '../../shared/power.ts';
import { type ReportSection, sectionDefaults, sectionsFor } from '../../shared/report-settings.ts';
import { attachmentLabel } from '../../shared/schemas/attachment.ts';
import { positionsForScope } from '../../shared/schemas/topology-view.ts';
import { buildL3Topology, buildTopology, topologySvg } from '../../shared/topology.ts';
import { itemsIn } from '../../shared/tree.ts';
import { annotationIndex } from '../db/annotations.ts';
import {
  listAttachments,
  listAttachmentsUnder,
  listPlanImagesUnder,
  type SubtreePlan,
} from '../db/attachments.ts';
import { listChecklistsUnder } from '../db/checklists.ts';
import { listCircuitsUnder } from '../db/circuits.ts';
import { organizationOfClient } from '../db/clients.ts';
import { propertyCompleteness } from '../db/completeness.ts';
import { listConnectionsByClient } from '../db/connections.ts';
import { listContacts, listContactsUnder } from '../db/contacts.ts';
import { listCustomTypes } from '../db/custom-types.ts';
import { listDanteRoutesUnder } from '../db/dante.ts';
import { listModelLifecycles } from '../db/item-presets.ts';
import { listItemsByProperty } from '../db/items.ts';
import { listNotes, listNotesUnder } from '../db/notes.ts';
import { getOrganization } from '../db/organizations.ts';
import { contentTypeOfKey, getPhoto, listPhotosUnder, type SubtreePhoto } from '../db/photos.ts';
import { listFloors, listShapes } from '../db/plan-floors.ts';
import { listPinsOfPlans } from '../db/plan-pins.ts';
import { listPowerFeedsByClient } from '../db/power.ts';
import { getProperty } from '../db/properties.ts';
import { listRecords } from '../db/records.ts';
import { relationshipReport } from '../db/relationships.ts';
import { getReportSettings } from '../db/report-settings.ts';
import { listServiceEntriesUnder } from '../db/service-entries.ts';
import { listSignoffsUnder, type StoredSignoff, subjectOf } from '../db/signoffs.ts';
import { nowIso } from '../db/time.ts';
import { listViews } from '../db/topology-views.ts';
import { clientTree } from '../db/tree.ts';
import { listVlansUnder } from '../db/vlans.ts';
import { listWlansUnder } from '../db/wlans.ts';
import { listWorkOrdersUnder, type WorkOrderWithLines } from '../db/work-orders.ts';
import { carriesMadeWithFooter } from '../http/plan.ts';
import { logoDataUri } from './branding.ts';
import { floorPlanSvg } from './drawings.ts';
import { EmbedBudget, embedPictures } from './embed.ts';
import type { Completeness } from '../../shared/completeness.ts';
import type { ConnectionView } from '../../shared/connections.ts';
import type { ReportScope } from '../../shared/report.ts';
import type { Contact } from '../../shared/schemas/contact.ts';
import type { Item } from '../../shared/schemas/item.ts';
import type { Note } from '../../shared/schemas/note.ts';
import type { TierConfig } from '../../shared/schemas/organization.ts';
import type { PropertyTree, RoomTree } from '../../shared/schemas/responses.ts';
import type { ServiceEntry } from '../../shared/schemas/service-entry.ts';
import type { Vlan } from '../../shared/schemas/vlan.ts';
import type {
  ReportAudience,
  ReportBranding,
  ReportChecklist,
  ReportFile,
  ReportFloorPlan,
  ReportInput,
  ReportPhoto,
  ReportPlan,
  ReportPlanPin,
  ReportSignoff,
} from './html.ts';

// Everything a report needs, gathered from D1 and R2. Thumbnails are
// embedded as data URIs so the document stands alone (and so the PDF
// renderer never has to fetch anything with a session); the per-node cap
// keeps the document and the Worker's CPU time bounded. Files are named,
// never embedded or linked: their bytes need a session the reader may not
// have. A floor plan is the one file whose bytes do go in, because the
// pins on it mean nothing without the picture — but only when the file is
// small enough that the document stays printable.

/** Who the report is being built for, and what to say at the top of it. */
export interface ReportView {
  readonly audience: ReportAudience;
  /** A line under the title; '' on the app's own report. */
  readonly banner: string;
  /** The sections this one download chose, or null for the settings' defaults. */
  readonly sections?: readonly ReportSection[] | null;
  /**
   * Where this copy's read-only photo gallery is, or '' when there is none.
   * Only a share link has one, under the same secret.
   */
  readonly galleryHref?: string;
  /**
   * The app's origin, for the QR codes beside each room, rack, and device. Only
   * the team's own copy is given one: a share link's and a portal account's
   * readers cannot open the team's pages.
   */
  readonly linkOrigin?: string;
}

/** The report an account opens: everything recorded, no banner, no gallery link. */
export const INTERNAL_REPORT: ReportView = { audience: 'internal', banner: '' };
/** The report a client's portal account opens: the client's copy, as a share link shows it. */
export const PORTAL_REPORT: ReportView = { audience: 'client', banner: '' };

function collectNames(rooms: readonly RoomTree[], into: Map<string, string>): void {
  for (const tree of rooms) {
    into.set(tree.room.id, tree.room.name);
    for (const item of tree.items) {
      into.set(item.id, item.name);
    }
    for (const rack of tree.racks) {
      into.set(rack.rack.id, rack.rack.name);
      for (const item of rack.items) {
        into.set(item.id, item.name);
      }
    }
    collectNames(tree.rooms, into);
  }
}

/** What a photo's thumbnail is embedded from. */
type PrintedPhoto = Pick<
  SubtreePhoto,
  'caption' | 'takenAt' | 'point' | 'thumbKey' | 'width' | 'height'
>;

/**
 * Each photo as the report prints it, in the order given: null for one whose
 * bytes are gone, or that the budget had no room for, which are counted.
 */
async function printPhotos(
  bucket: R2Bucket,
  photos: readonly PrintedPhoto[],
  budget: EmbedBudget,
): Promise<{ printed: (ReportPhoto | null)[]; omitted: number }> {
  const embedded = await embedPictures(
    bucket,
    photos.map(({ thumbKey }) => ({ key: thumbKey, contentType: contentTypeOfKey(thumbKey) })),
    budget,
  );
  return {
    printed: photos.map(({ caption, takenAt, point, width, height }, index) => {
      const picture = embedded[index];
      return picture?.state === 'drawn'
        ? { caption, takenAt, point, dataUri: picture.dataUri, width, height }
        : null;
    }),
    omitted: embedded.filter((picture) => picture.state === 'left_out').length,
  };
}

async function embeddedPhotos(
  bucket: R2Bucket,
  photos: readonly SubtreePhoto[],
): Promise<{ byNode: Map<string, ReportPhoto[]>; omitted: number }> {
  const perNode = new Map<string, number>();
  const chosen = photos.filter((photo) => {
    const before = perNode.get(photo.nodeId) ?? 0;
    perNode.set(photo.nodeId, before + 1);
    return before < REPORT_PHOTOS_PER_NODE;
  });
  const { printed, omitted } = await printPhotos(
    bucket,
    chosen,
    new EmbedBudget(REPORT_PHOTOS_MAX_BYTES),
  );
  const byNode = new Map<string, ReportPhoto[]>();
  for (const [index, { nodeId }] of chosen.entries()) {
    const photo = printed[index] ?? null;
    if (photo !== null) {
      byNode.set(nodeId, [...(byNode.get(nodeId) ?? []), photo]);
    }
  }
  return { byNode, omitted: photos.length - chosen.length + omitted };
}

/**
 * The photo attached to each checklist step, embedded as a thumbnail like the
 * node photos, by step id. A step's photo is evidence the step asked for, so it
 * is printed beside the step whatever the per-node cap left out of the gallery;
 * an archived photo, or one whose bytes are gone, is left out rather than drawn
 * broken, and one the budget had no room for is counted.
 */
async function embeddedStepPhotos(
  db: D1Database,
  bucket: R2Bucket,
  lists: readonly ReportChecklist[],
  budget: EmbedBudget,
): Promise<{ byStep: Map<string, ReportPhoto>; omitted: number }> {
  const steps = lists
    .flatMap((list) => list.items)
    .flatMap((item) => (item.photoId === null ? [] : [{ stepId: item.id, photoId: item.photoId }]));
  const found = await Promise.all(
    steps.map(async ({ stepId, photoId }) => ({ stepId, stored: await getPhoto(db, photoId) })),
  );
  // Only a current photo is printed: an archived one was taken off the record.
  const current = found.flatMap(({ stepId, stored }) =>
    stored?.photo.archivedAt === null
      ? [{ stepId, photo: { ...stored.photo, thumbKey: stored.thumbKey } }]
      : [],
  );
  const { printed, omitted } = await printPhotos(
    bucket,
    current.map(({ photo }) => photo),
    budget,
  );
  const byStep = new Map<string, ReportPhoto>();
  for (const [index, { stepId }] of current.entries()) {
    const photo = printed[index] ?? null;
    if (photo !== null) {
      byStep.set(stepId, photo);
    }
  }
  return { byStep, omitted };
}

/**
 * The customer sign-offs of the checklists and work orders the report prints,
 * by the id of what they sign, each with its drawn signature embedded as a data
 * URI so the printed page carries the signature itself. A signature whose bytes
 * are gone prints the signer's name and no image rather than a broken picture.
 */
async function embeddedSignoffs(
  bucket: R2Bucket,
  stored: readonly StoredSignoff[],
  budget: EmbedBudget,
): Promise<Map<string, ReportSignoff[]>> {
  const drawn = stored.flatMap(({ signoff, imageKey }) =>
    imageKey === null || signoff.contentType === null
      ? []
      : [{ id: signoff.id, key: imageKey, contentType: signoff.contentType }],
  );
  const embedded = await embedPictures(bucket, drawn, budget);
  const dataUris = new Map(
    drawn.map(({ id }, index) => {
      const picture = embedded[index];
      return [id, picture?.state === 'drawn' ? picture.dataUri : ''];
    }),
  );
  const bySubject = new Map<string, ReportSignoff[]>();
  for (const { signoff } of stored) {
    const { id } = subjectOf(signoff);
    bySubject.set(id, [
      ...(bySubject.get(id) ?? []),
      { signoff, dataUri: dataUris.get(signoff.id) ?? '' },
    ]);
  }
  return bySubject;
}

/**
 * Every floor plan under the scope, by the node it hangs off, with its pins
 * numbered in the order they were placed. Attachments keep no thumbnail of
 * their own, so the image is embedded only when the file is under
 * REPORT_PLAN_MAX_BYTES and the budget has room; any other plan is named and
 * not printed rather than silently dropped.
 */
async function embeddedPlans(
  db: D1Database,
  bucket: R2Bucket,
  plans: readonly SubtreePlan[],
  budget: EmbedBudget,
): Promise<Map<string, ReportPlan[]>> {
  const pins = await listPinsOfPlans(
    db,
    plans.map((plan) => plan.id),
  );
  const byPlan = new Map<string, ReportPlanPin[]>();
  for (const pin of pins) {
    byPlan.set(pin.attachmentId, [
      ...(byPlan.get(pin.attachmentId) ?? []),
      { name: pin.name, x: pin.x, y: pin.y },
    ]);
  }
  const fitting = plans.filter((plan) => plan.sizeBytes <= REPORT_PLAN_MAX_BYTES);
  const embedded = await embedPictures(
    bucket,
    fitting.map((plan) => ({ key: plan.r2Key, contentType: plan.contentType })),
    budget,
  );
  const pictures = new Map(fitting.map((plan, index) => [plan.id, embedded[index]]));
  const byNode = new Map<string, ReportPlan[]>();
  for (const plan of plans) {
    const picture = pictures.get(plan.id);
    // Bytes that are not in the bucket leave the plan out altogether, as a missing thumbnail does.
    if (picture?.state === 'gone') {
      continue;
    }
    const dataUri = picture?.state === 'drawn' ? picture.dataUri : '';
    byNode.set(plan.nodeId, [
      ...(byNode.get(plan.nodeId) ?? []),
      { name: attachmentLabel(plan), dataUri, pins: byPlan.get(plan.id) ?? [] },
    ]);
  }
  return byNode;
}

/**
 * Each property's floors drawn as scaled plans of their shapes, by property id.
 * A floor with nothing drawn on it contributes no picture, so an untouched
 * floor prints no empty sheet. This is the vector drawing surface (migration
 * 0044), separate from the single-image plans with pins above.
 */
async function floorPlansUnder(
  db: D1Database,
  properties: readonly PropertyTree[],
): Promise<Map<string, ReportFloorPlan[]>> {
  const byProperty = new Map<string, ReportFloorPlan[]>();
  for (const entry of properties) {
    const propertyId = entry.property.id;
    const floors = await listFloors(db, propertyId);
    const drawn: ReportFloorPlan[] = [];
    for (const floor of floors) {
      const svg = floorPlanSvg(floor, await listShapes(db, floor.id));
      if (svg !== '') {
        drawn.push({ name: floor.name, svg });
      }
    }
    if (drawn.length > 0) {
      byProperty.set(propertyId, drawn);
    }
  }
  return byProperty;
}

/**
 * Assemble a report for a client or one of its properties; null if it does
 * not exist. A client's copy (`view.audience === 'client'`) never fetches
 * the notes log, the checklists, or the attachment list at all: the builder
 * would refuse to render them anyway, and data that is never read cannot be
 * leaked by a later change to a template.
 */
export async function loadReport(
  db: D1Database,
  bucket: R2Bucket,
  scope: ReportScope,
  id: string,
  appName: string,
  view: ReportView = INTERNAL_REPORT,
  tiers: TierConfig | null = null,
): Promise<ReportInput | null> {
  let clientId = id;
  let propertyId: string | null = null;
  if (scope === 'property') {
    const property = await getProperty(db, id);
    if (property === null) {
      return null;
    }
    clientId = property.clientId;
    propertyId = property.id;
  }
  const tree = await clientTree(db, clientId);
  if (tree === null) {
    return null;
  }
  const properties: readonly PropertyTree[] =
    propertyId === null
      ? tree.properties
      : tree.properties.filter((entry) => entry.property.id === propertyId);
  const nodeNames = new Map<string, string>();
  collectNames(
    properties.flatMap((entry) => entry.rooms),
    nodeNames,
  );
  // The report is its client's organization's: its branding, its device
  // library, its custom types (0107).
  const organizationId = await organizationOfClient(db, clientId);
  if (organizationId === null) {
    return null;
  }
  // The branding every report carries and the sections this one includes: the
  // settings' defaults unless the download chose its own. A section that is off
  // is never loaded, the way a client's copy never loads what it leaves out, so
  // a template change cannot leak it.
  const settings = await getReportSettings(db, organizationId);
  // The Free plan's reports end "Made with" the deployment's name.
  const owner = await getOrganization(db, organizationId);
  const madeWith = owner !== null && carriesMadeWithFooter(owner, tiers);
  const sections = sectionsFor(sectionDefaults(settings.sections), view.sections ?? null);
  const branding: ReportBranding = {
    company: settings.company,
    cover: settings.cover,
    footer: settings.footer,
    logoDataUri: await logoDataUri(bucket, settings.logoKey),
  };
  const { byNode, omitted } = sections.photos
    ? await embeddedPhotos(bucket, await listPhotosUnder(db, scope, id))
    : { byNode: new Map<string, ReportPhoto[]>(), omitted: 0 };
  const index = indexClient(tree);
  const connections = await listConnectionsByClient(db, clientId);
  const feeds = await listPowerFeedsByClient(db, clientId);
  const links = new Map<string, ConnectionView[]>();
  const power = new Map<string, PowerFacts>();
  // A device's service history is internal, like the notes log: a client's copy
  // has never carried what a technician wrote on site.
  const service = new Map<string, ServiceEntry[]>();
  const serviceEntries =
    view.audience === 'client' || !sections.service
      ? []
      : await listServiceEntriesUnder(db, scope, id);
  for (const entry of serviceEntries) {
    service.set(entry.itemId, [...(service.get(entry.itemId) ?? []), entry]);
  }
  for (const { item } of itemsIn(properties.flatMap((entry) => entry.rooms))) {
    const views = connections
      .filter((connection) => connection.a.itemId === item.id || connection.b.itemId === item.id)
      .map((connection) => viewConnection(index, connection, item.id));
    if (views.length > 0 && sections.links) {
      links.set(item.id, views);
    }
    const facts = powerFacts(index, feeds, item.id);
    if (facts !== null && sections.power) {
      power.set(item.id, facts);
    }
  }
  // The header names the client and carries its notes whichever scope was
  // asked for; a property report's subtree does not reach up to them.
  const forClient = view.audience === 'client';
  const withNotes = !forClient && sections.notes;
  const newestFirst =
    scope === 'property' && withNotes ? await listNotes(db, 'client', clientId) : [];
  const under = withNotes ? await listNotesUnder(db, scope, id) : [];
  const notes = new Map<string, Note[]>();
  for (const note of [...newestFirst.toReversed(), ...under]) {
    notes.set(note.nodeId, [...(notes.get(note.nodeId) ?? []), note]);
  }
  const checklists = new Map<string, ReportChecklist[]>();
  const checklistRows =
    forClient || !sections.checklists ? [] : await listChecklistsUnder(db, scope, id);
  for (const entry of checklistRows) {
    const { propertyId } = entry.checklist;
    checklists.set(propertyId, [...(checklists.get(propertyId) ?? []), entry]);
  }
  // The report's other pictures share a budget of their own, apart from the photos'.
  const pictures = new EmbedBudget(REPORT_PICTURES_MAX_BYTES);
  // Work orders are the technician's plan, internal like checklists.
  const workOrders = new Map<string, WorkOrderWithLines[]>();
  for (const entry of forClient || !sections.workOrders
    ? []
    : await listWorkOrdersUnder(db, scope, id)) {
    const { propertyId } = entry.workOrder;
    workOrders.set(propertyId, [...(workOrders.get(propertyId) ?? []), entry]);
  }
  // The customer sign-offs go wherever their checklist or work order is
  // printed, which is only ever the team's copy.
  const signoffs =
    checklistRows.length === 0 && workOrders.size === 0
      ? new Map<string, ReportSignoff[]>()
      : await embeddedSignoffs(bucket, await listSignoffsUnder(db, scope, id), pictures);
  const { byStep: stepPhotos, omitted: omittedSteps } = await embeddedStepPhotos(
    db,
    bucket,
    checklistRows,
    pictures,
  );
  // The client's contacts sit in the header the same way; a property
  // report's subtree does not reach up to them either.
  const clientContacts =
    scope === 'property' && sections.contacts ? await listContacts(db, 'client', clientId) : [];
  const contacts = new Map<string, Contact[]>();
  const contactsUnder = sections.contacts ? await listContactsUnder(db, scope, id) : [];
  for (const contact of [...clientContacts, ...contactsUnder]) {
    contacts.set(contact.nodeId, [...(contacts.get(contact.nodeId) ?? []), contact]);
  }
  // Each property's VLAN table sits under its heading; a client has none of its
  // own, so nothing reaches up here. A VLAN the whole client shares is filed
  // under the client, so every property's table can show it above that
  // property's own rows. The rows are read once and used twice: the tables the
  // `vlans` section prints, and the layer-3 map the `topology` section draws
  // from them.
  const vlanRows = sections.vlans || sections.topology ? await listVlansUnder(db, scope, id) : [];
  const vlans = new Map<string, Vlan[]>();
  for (const vlan of sections.vlans ? vlanRows : []) {
    const key = vlan.propertyId ?? vlan.clientId;
    vlans.set(key, [...(vlans.get(key) ?? []), vlan]);
  }
  // The client's files sit in the header the same way.
  const withFiles = !forClient && sections.files;
  const clientFiles =
    scope === 'property' && withFiles ? await listAttachments(db, 'client', clientId, false) : [];
  const files = new Map<string, ReportFile[]>();
  const filesUnder = withFiles ? await listAttachmentsUnder(db, scope, id) : [];
  for (const file of [...clientFiles, ...filesUnder]) {
    files.set(file.nodeId, [
      ...(files.get(file.nodeId) ?? []),
      { kind: file.kind, title: file.title, filename: file.filename },
    ]);
  }
  // Floor plans hang off rooms and properties; the ones the report prints
  // are the current plan images under the scope, pins and all.
  const plans = sections.plans
    ? await embeddedPlans(db, bucket, await listPlanImagesUnder(db, scope, id), pictures)
    : new Map<string, ReportPlan[]>();
  // The drawn floor plans (migration 0044), a scaled picture of each floor's shapes.
  const floorPlans = sections.floorPlans
    ? await floorPlansUnder(db, properties)
    : new Map<string, ReportFloorPlan[]>();
  const scopedPropertyId = scope === 'property' ? id : null;
  // The client's WLANs, so the map draws the wireless joins too. The WLANs are
  // a network record like the VLAN table, and the map reads them to draw a
  // wireless join, so they follow the `vlans` section.
  const wlans = sections.vlans ? await listWlansUnder(db, scope, id) : [];
  // The manual layout: the printed map is arranged the way the saved view of
  // this very scope was arranged, so the report and the page show the same
  // picture. `positionsForScope` says which view decides.
  const positions = positionsForScope(await listViews(db, clientId), scopedPropertyId);
  const topology = buildTopology(tree, connections, {
    propertyId: scopedPropertyId,
    wlans,
    positions,
  });
  // The wiring map: the same graph with panels shown as their own nodes and
  // each run colored by its cable type, with a legend.
  const wiring = buildTopology(tree, connections, {
    propertyId: scopedPropertyId,
    colorBy: 'cableType',
    positions,
  });
  // The layer-3 map: the subnets as lanes, from the same VLAN rows the tables
  // are printed from. It is a map, so the `topology` section decides whether it
  // is drawn.
  const layer3 = sections.topology
    ? buildL3Topology(tree, vlanRows, { propertyId: scopedPropertyId })
    : null;
  const panelSchedule = sections.panels
    ? buildPanelSchedule(tree, connections, scopedPropertyId)
    : [];
  const scoped = properties[0];
  const title =
    scope === 'property' && scoped !== undefined
      ? `${tree.client.name} — ${scoped.property.name}`
      : tree.client.name;
  const inventory = new Map<string, Item[]>();
  if (!forClient && sections.inventory) {
    for (const property of properties) {
      const items = await listItemsByProperty(db, property.property.id);
      const unplaced = items.filter((item) => item.roomId === null && item.rackId === null);
      inventory.set(property.property.id, unplaced);
      for (const item of unplaced) nodeNames.set(item.id, item.name);
    }
  }
  const annotations = new Map<string, string[]>();
  if (!forClient && sections.annotations) {
    const related = await relationshipReport(db, tree.client.id, scope === 'property' ? id : null);
    for (const [nodeId, lines] of related) annotations.set(nodeId, lines);
    for (const node of await annotationIndex(db, { organizationId, clientId: tree.client.id })) {
      const lines = annotations.get(node.id) ?? [];
      if (node.tags.length > 0) lines.push(`Tags: ${node.tags.map((tag) => tag.name).join(', ')}`);
      if (node.responsible !== null) lines.push(`Responsible: ${node.responsible.name}`);
      annotations.set(node.id, lines);
    }
  }
  // How completely each property is documented, on the team's cover only: it is
  // the team's measure of its own work.
  const completeness = new Map<string, Completeness>();
  if (!forClient) {
    for (const entry of properties) {
      completeness.set(
        entry.property.id,
        await propertyCompleteness(db, entry.property, entry.rooms),
      );
    }
  }
  const propertyRecords =
    forClient || !sections.records
      ? []
      : await Promise.all(
          properties.map(async (property) => await listRecords(db, clientId, property.property.id)),
        );
  return {
    inventory,
    annotations,
    customTypes: forClient ? [] : await listCustomTypes(db, organizationId),
    records: propertyRecords.flat(),
    appName,
    title,
    generatedAt: nowIso(),
    audience: view.audience,
    banner: view.banner,
    branding,
    madeWith,
    sections,
    galleryHref: view.galleryHref ?? '',
    qrOrigin: view.audience === 'internal' ? (view.linkOrigin ?? '') : '',
    client: tree.client,
    properties,
    photos: byNode,
    omittedPhotos: omitted + omittedSteps,
    nodeNames,
    links,
    power,
    service,
    notes,
    checklists,
    stepPhotos,
    signoffs,
    completeness,
    workOrders,
    contacts,
    models: await listModelLifecycles(db, organizationId),
    vlans,
    wlans,
    circuits: sections.vlans ? await listCircuitsUnder(db, scope, id) : [],
    danteRoutes: await listDanteRoutesUnder(db, scope, id),
    files,
    plans,
    floorPlans,
    topology: topology.nodes.length === 0 || !sections.topology ? '' : topologySvg(topology),
    wiring: wiring.nodes.length === 0 || !sections.wiring ? '' : topologySvg(wiring),
    layer3: layer3 === null || layer3.nodes.length === 0 ? '' : topologySvg(layer3),
    panelSchedule,
    locale: owner?.locale,
    currency: owner?.currency,
  };
}
