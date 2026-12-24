// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { TAG_PATH_PREFIX } from '../../shared/constants.ts';
import { idSchema, NODE_TYPES, type NodeType } from '../../shared/schemas/common.ts';
import { nodeSegment } from '../navigation.ts';

// The other half of a printed QR label: pointing the camera at one opens
// the page it names.
//
// Only this app's own node URLs are opened, and only ones that name a node
// type and a real id. A code found in the wild carries whatever its author
// put in it, so nothing is followed off this origin and nothing is
// navigated to on the strength of a path alone — an unrecognized code is
// searched for as text instead, which is visible and harmless.

const SEGMENTS = new Set(NODE_TYPES.map((type) => nodeSegment(type)));
/** The node type behind each page segment ("items" → "item"). */
const TYPE_OF_SEGMENT = new Map<string, NodeType>(
  NODE_TYPES.map((type) => [nodeSegment(type), type]),
);
/** "/rooms/<id>": the segment, the id, and nothing else. */
const PATH_PARTS = 2;

/**
 * The in-app path a scanned code opens, or null when it is not one of this
 * app's node URLs. Accepts both stable public-safe tag URLs
 * (`/share/tag/<segment>/<id>`) and legacy direct node URLs (`/<segment>/<id>`)
 * so already-printed stickers keep opening seamlessly.
 */
export function nodePathFromScan(raw: string, origin: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.origin !== origin) {
    return null;
  }
  const tagPrefix = `${TAG_PATH_PREFIX}/`;
  const normalized = url.pathname.startsWith(tagPrefix)
    ? url.pathname.slice(TAG_PATH_PREFIX.length)
    : url.pathname;
  const parts = normalized.split('/').filter((part) => part !== '');
  const [segment, id] = parts;
  if (
    parts.length !== PATH_PARTS ||
    segment === undefined ||
    id === undefined ||
    !SEGMENTS.has(segment) ||
    !z.safeParse(idSchema, id).success
  ) {
    return null;
  }
  return `/${segment}/${id}`;
}

/**
 * The node whose page (or one of its sub-pages, such as a rack's labels) is at
 * `pathname`, or null on any other page: where the label reader was opened
 * from, so it can ask that node's property first.
 */
export function nodeAtPath(pathname: string): { type: NodeType; id: string } | null {
  const [segment = '', id = ''] = pathname.split('/').filter((part) => part !== '');
  const type = TYPE_OF_SEGMENT.get(segment);
  return type === undefined || !z.safeParse(idSchema, id).success ? null : { type, id };
}
