// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { nodeHref, nodeSegment, recordSection } from '../shared/navigation.ts';
import { NODE_TYPES } from '../shared/schemas/common.ts';

// The page paths live in shared/navigation.ts so the Worker can write them
// into labels; the SPA keeps importing them from here.
export {
  checklistHref,
  nodeHref,
  nodeSegment,
  pathwaysHref,
  photoTimelineHref,
  RECORD_SECTIONS,
  type RecordSection,
  recordSection,
  sectionHref,
  tagHref,
  vlanHref,
} from '../shared/navigation.ts';

/** The tables across every client; each kind of record is a part of the one page. */
const RESOURCES_HREF = '/resources';

/** A node's own page or a page under it: its kind, its id, and the segment after. */
const NODE_PATH = new RegExp(
  `^/(${NODE_TYPES.map((type) => nodeSegment(type)).join('|')})/([^/]+)(?:/([a-z-]+))?$`,
  'u',
);

/** The id of the node whose page, or a page under it, is at `path`; null for any other page. */
export function nodeIdAt(path: string): string | null {
  return NODE_PATH.exec(path)?.[2] ?? null;
}

/**
 * The page at `path` with the part of a node's page taken off: the same for
 * every tab of one node, and the path itself for any other page. Moving
 * between two paths with one page is moving within a page.
 */
export function pageAt(path: string): string {
  if (path.startsWith(`${RESOURCES_HREF}/`)) {
    return RESOURCES_HREF;
  }
  const [, plural, id, segment] = NODE_PATH.exec(path) ?? [];
  const type = NODE_TYPES.find((entry) => nodeSegment(entry) === plural);
  return type === undefined ||
    id === undefined ||
    segment === undefined ||
    recordSection(type, segment) === undefined
    ? path
    : nodeHref(type, id);
}

/** Position of the container relative to the end of a breadcrumb path. */
const PARENT_OFFSET = -2;

/** The entry just above the last one: the node's container. */
export function parentEntry<T>(path: readonly T[]): T | undefined {
  return path.at(PARENT_OFFSET);
}

/** The page of a work order, which hangs off a property the same way. */
export function workOrderHref(id: string): string {
  return `/work-orders/${id}`;
}
