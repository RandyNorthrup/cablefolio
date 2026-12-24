// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { TAG_PATH_PREFIX } from './constants.ts';
import type { NodeType } from './schemas/common.ts';

// Where a node's page is. The SPA links to it (src/navigation.ts re-exports
// these) and the Worker writes the same address into a label's QR code and
// the labels CSV, so a printed code opens the page the app would.

const SEGMENTS: Readonly<Record<NodeType, string>> = {
  client: 'clients',
  property: 'properties',
  room: 'rooms',
  rack: 'racks',
  item: 'items',
  drop: 'drops',
};

/** The plural path segment a node type uses in pages and API paths. */
export function nodeSegment(type: NodeType): string {
  return SEGMENTS[type];
}

/** Canonical page for a node. */
export function nodeHref(type: NodeType, id: string): string {
  return `/${nodeSegment(type)}/${id}`;
}

/**
 * The parts a node's page is split into after its overview, each at an address
 * of its own under the node's: the last segment of the path. The overview is
 * the node's own page, so every address written before there were parts still
 * opens it. The order is the order of the tabs, and the same part comes in the
 * same place on every kind of node.
 */
export const RECORD_SECTIONS = {
  client: ['network', 'credentials', 'files', 'requests', 'reports', 'history'],
  property: ['devices', 'plan', 'network', 'work', 'files', 'reports', 'history'],
  room: ['plan', 'files', 'history'],
  rack: ['connections', 'files', 'history'],
  item: ['connections', 'files', 'history'],
  drop: ['files', 'history'],
} as const satisfies Readonly<Record<NodeType, readonly string[]>>;

/** A part of a node's page. */
export type RecordSection<T extends NodeType = NodeType> = (typeof RECORD_SECTIONS)[T][number];

/** The page of one part of a node. */
export function sectionHref<T extends NodeType>(
  type: T,
  id: string,
  section: RecordSection<T>,
): string {
  return `${nodeHref(type, id)}/${section}`;
}

/** The part a path's last segment names on a node of `type`; undefined when it names none. */
export function recordSection<T extends NodeType>(
  type: T,
  segment: string,
): RecordSection<T> | undefined {
  const sections: readonly RecordSection<T>[] = RECORD_SECTIONS[type];
  return sections.find((section) => section === segment);
}

/**
 * Stable QR/NFC tag URL for a node: opens the live record when signed in, or a
 * clean, zero-leak landing page when scanned signed out.
 */
export function tagHref(type: NodeType, id: string): string {
  return `${TAG_PATH_PREFIX}/${nodeSegment(type)}/${id}`;
}

/** The page of one VLAN: its addresses, and the ports that carry it. */
export function vlanHref(id: string): string {
  return `/vlans/${id}`;
}

/** A property's pathways: its conduits, trays, and how full each is. */
export function pathwaysHref(propertyId: string): string {
  return `${nodeHref('property', propertyId)}/pathways`;
}

/** A property's photo timeline: every photo under it in time order. */
export function photoTimelineHref(propertyId: string): string {
  return `/properties/${propertyId}/photos`;
}

/**
 * The page of a checklist (not a tree node: it hangs off a property). Here
 * rather than in the SPA alone because the attention list and the expiry digest
 * link to one from the Worker.
 */
export function checklistHref(id: string): string {
  return `/checklists/${id}`;
}
