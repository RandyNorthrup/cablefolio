// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { MCP_PAGE_SIZE, MCP_PAGE_SIZE_MAX, MCP_RESULT_MAX_BYTES } from '../../shared/constants.ts';
import { base64UrlDecode, base64UrlEncode } from '../crypto/base64url.ts';

// How an MCP tool answers within size limits. A list is paged by an opaque
// cursor (the specification's pagination model: the client passes `nextCursor`
// back as `cursor` and never reads it), and a page holds fewer rows than asked
// when that many would pass MCP_RESULT_MAX_BYTES. A single record that is too
// large has its longest lists cut short, and says which and by how much, rather
// than being refused or silently clipped.

/** A tool's answer as structured content: a JSON object. */
export type JsonObject = Readonly<Record<string, unknown>>;

/** Whether a value is a JSON object (not an array, not null). */
export function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * What a tool tells the model when it cannot answer as asked: a fact the
 * model can act on (a record that is not there, an argument out of range, a
 * cursor that is not ours). The protocol reports it as a tool execution
 * error (`isError: true`), never as a JSON-RPC error.
 */
export class ToolFailure extends Error {
  override readonly name = 'ToolFailure';
}

/** Where a page starts and how many rows it may hold. */
export interface PageRequest {
  readonly offset: number;
  readonly limit: number;
}

const cursorSchema = z.object({
  o: z.int().check(z.nonnegative()),
  l: z.int().check(z.minimum(1), z.maximum(MCP_PAGE_SIZE_MAX)),
});

const BAD_CURSOR =
  'That cursor is not one this server gave out. Call the tool again without `cursor` to start from the first page.';

/** The page a call asks for: its cursor's, or the first one at the size asked (or the default). */
export function pageRequest(cursor?: string, limit?: number): PageRequest {
  if (cursor === undefined) {
    return { offset: 0, limit: limit ?? MCP_PAGE_SIZE };
  }
  const decoded = decodeCursor(cursor);
  if (decoded === null) {
    throw new ToolFailure(BAD_CURSOR);
  }
  return decoded;
}

function decodeCursor(cursor: string): PageRequest | null {
  let value: unknown;
  try {
    value = JSON.parse(
      new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(base64UrlDecode(cursor)),
    );
  } catch {
    return null;
  }
  const parsed = z.safeParse(cursorSchema, value);
  return parsed.success ? { offset: parsed.data.o, limit: parsed.data.l } : null;
}

/** The cursor that asks for `page`; opaque to the client. */
export function encodeCursor(page: PageRequest): string {
  return base64UrlEncode(
    new TextEncoder().encode(JSON.stringify({ o: page.offset, l: page.limit })),
  );
}

/** The size of a value as the JSON a tool result carries, in bytes. */
export function jsonBytes(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value)).byteLength;
}

const TOO_LARGE_ROW =
  'One record in this list is larger than a tool result may be. Ask for it on its own with the matching get_ tool.';

/**
 * One page of a list. `candidates` are the rows from `page.offset` on (at
 * least `page.limit` of them when that many remain) and `total` how many the
 * whole list holds. The page takes up to `page.limit` rows, halving until the
 * result built by `build` fits MCP_RESULT_MAX_BYTES, and adds `total` and,
 * when rows remain after it, the `nextCursor` that continues from there.
 */
export function fitPage<Row>(
  candidates: readonly Row[],
  total: number,
  page: PageRequest,
  build: (shown: readonly Row[]) => JsonObject,
): JsonObject {
  let count = Math.min(page.limit, candidates.length);
  for (;;) {
    const end = page.offset + count;
    const result: JsonObject = {
      ...build(candidates.slice(0, count)),
      total,
      ...(end < total ? { nextCursor: encodeCursor({ offset: end, limit: page.limit }) } : {}),
    };
    if (jsonBytes(result) <= MCP_RESULT_MAX_BYTES) {
      return result;
    }
    if (count <= 1) {
      throw new ToolFailure(TOO_LARGE_ROW);
    }
    count = Math.ceil(count / 2);
  }
}

/** How much of a list a record kept, when the list was cut short to fit. */
interface Cut {
  readonly shown: number;
  readonly total: number;
}

const TOO_LARGE_RECORD =
  'This record is larger than a tool result may be, even with its lists cut short. Read its parts with the list_ tools instead.';

/** The longest non-empty list among a record's own fields, by count. */
function longestList(record: JsonObject): readonly [string, readonly unknown[]] | undefined {
  let longest: readonly [string, readonly unknown[]] | undefined;
  for (const [key, value] of Object.entries(record)) {
    if (Array.isArray(value) && value.length > 0 && value.length > (longest?.[1].length ?? 0)) {
      longest = [key, value];
    }
  }
  return longest;
}

/**
 * A record within MCP_RESULT_MAX_BYTES: as it is when it fits; otherwise
 * with its longest list halved, again and again, and `truncatedLists`
 * naming each list cut and how many of how many it kept.
 */
export function fitRecord(record: JsonObject): JsonObject {
  if (jsonBytes(record) <= MCP_RESULT_MAX_BYTES) {
    return record;
  }
  const cuts: Record<string, Cut> = {};
  let current = record;
  for (;;) {
    const longest = longestList(current);
    if (longest === undefined) {
      throw new ToolFailure(TOO_LARGE_RECORD);
    }
    const [key, list] = longest;
    const kept = list.slice(0, Math.floor(list.length / 2));
    cuts[key] = { shown: kept.length, total: cuts[key]?.total ?? list.length };
    current = { ...current, [key]: kept };
    const candidate: JsonObject = { ...current, truncatedLists: { ...cuts } };
    if (jsonBytes(candidate) <= MCP_RESULT_MAX_BYTES) {
      return candidate;
    }
  }
}
