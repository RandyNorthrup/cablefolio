// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { FORM_BODY_MAX_BYTES, JSON_BODY_MAX_BYTES } from '../../shared/constants.ts';
import { type AppError, invalid, tooLarge } from './errors.ts';
import { clientIdFrom } from './preconditions.ts';
import type { Context } from 'hono';

const KIBIBYTE = 1024;
/** Reuse bounded bytes when middleware and a route both inspect one request. */
const BODY_BYTES = new WeakMap<Request, Promise<Uint8Array<ArrayBuffer>>>();

export async function readRequestBytes(
  c: Context,
  format: 'json' | 'form',
): Promise<Uint8Array<ArrayBuffer>> {
  const ceiling = format === 'json' ? JSON_BODY_MAX_BYTES : FORM_BODY_MAX_BYTES;
  const overLimit = format === 'json' ? jsonTooLarge : formTooLarge;
  if (Number(c.req.header('Content-Length') ?? '0') > ceiling) throw overLimit();
  let pending = BODY_BYTES.get(c.req.raw);
  if (pending === undefined) {
    pending = consumeBody(c.req.raw, ceiling, overLimit);
    BODY_BYTES.set(c.req.raw, pending);
  }
  const bytes = await pending;
  if (bytes.byteLength > ceiling) throw overLimit();
  return bytes;
}

/** Stop reading at the first oversized chunk, before parsing or joining it. */
async function consumeBody(
  request: Request,
  ceiling: number,
  overLimit: () => AppError,
): Promise<Uint8Array<ArrayBuffer>> {
  if (request.body === null) return new Uint8Array();
  const reader: ReadableStreamDefaultReader<unknown> = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!(value instanceof Uint8Array)) throw invalid('Request body must contain bytes');
      length += value.byteLength;
      if (length > ceiling) {
        // A cancellation failure must not replace the known size refusal.
        try {
          await reader.cancel();
        } catch {
          throw overLimit();
        }
        throw overLimit();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

/**
 * Parse a JSON body against a schema; malformed JSON is a 400, not a 500,
 * and a body over the ceiling is a 413 before any of it is parsed (the
 * declared length is checked first, the bytes actually read second, so a
 * missing or lying Content-Length changes nothing).
 */
export async function parseJsonBody<T>(c: Context, schema: z.ZodMiniType<T>): Promise<T> {
  return z.parse(schema, await readJsonBody(c));
}

/**
 * Parse a JSON body when present, or `{}` when the request body is empty, so
 * action routes with optional parameters stay compatible with empty POSTs.
 */
export async function parseOptionalJsonBody<T>(c: Context, schema: z.ZodMiniType<T>): Promise<T> {
  const text = new TextDecoder().decode(await readRequestBytes(c, 'json')).trim();
  if (text === '') {
    return z.parse(schema, {});
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw invalid('Request body must be JSON');
  }
  return z.parse(schema, raw);
}

/**
 * Parse a create body that may carry the id the client already generated
 * (worker/http/preconditions.ts explains why). The id is taken off before
 * the rest is validated, so an input schema that refuses unknown keys still
 * accepts it, and it is checked against the same shape the Worker's own ids
 * have. `id` is null when the body carried none, which is every request the
 * app makes while it is online.
 */
export async function parseCreateBody<T>(
  c: Context,
  schema: z.ZodMiniType<T>,
): Promise<{ readonly input: T; readonly id: string | null }> {
  const raw = await readJsonBody(c);
  const id = clientIdFrom(raw);
  if (id === null) {
    return { input: z.parse(schema, raw), id: null };
  }
  const { id: _given, ...rest } = raw as Record<string, unknown>;
  return { input: z.parse(schema, rest), id };
}

/** The request body as parsed JSON, bounded before it is read and again after. */
async function readJsonBody(c: Context): Promise<unknown> {
  const text = new TextDecoder().decode(await readRequestBytes(c, 'json'));
  try {
    return JSON.parse(text);
  } catch {
    throw invalid('Request body must be JSON');
  }
}

function jsonTooLarge() {
  return tooLarge(`Request body is over ${String(JSON_BODY_MAX_BYTES / KIBIBYTE)} KB`);
}

function formTooLarge() {
  return tooLarge(`Request body is over ${String(FORM_BODY_MAX_BYTES / KIBIBYTE / KIBIBYTE)} MB`);
}

/**
 * Parse a multipart form body; anything else is a 400, not a 500, and a
 * body over the ceiling is a 413 while streaming, even without an accurate
 * declared length. A route with a tighter limit of its own checks that first.
 */
export async function parseFormBody(c: Context): Promise<FormData> {
  const bytes = await readRequestBytes(c, 'form');
  try {
    return await new Response(bytes, { headers: c.req.raw.headers }).formData();
  } catch {
    throw invalid('Request body must be multipart form data');
  }
}
