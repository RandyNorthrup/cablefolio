// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { HTTP_STATUS } from '../../shared/constants.ts';
import { MEDIA_TYPE } from './constants.ts';
import type { TagName } from './tags.ts';
import type * as z from 'zod/mini';

// The vocabulary the route registry (worker/openapi/routes/*) is written in:
// one RouteDoc per method and path the Worker answers to an API token, keyed
// exactly as Hono registers it, so test/openapi.test.ts can hold the
// registry against the real app in both directions.

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/** A route as Hono registers it: the method, one space, the full pattern (`GET /api/clients/:id`). */
export type RouteKey = `${HttpMethod} /api/${string}`;

/** One field of a multipart form body. */
export interface FormFieldDoc {
  /** Whether the field carries a file's bytes rather than text. */
  readonly file: boolean;
  readonly required: boolean;
  readonly description: string;
}

/** What a route reads from the request body. */
export type BodyDoc =
  | {
      readonly kind: 'json';
      /** The shared schema the route parses the body with; documented as its input. */
      readonly schema: z.ZodMiniType;
      /**
       * Whether the create also takes an optional `id` (worker/http/validate.ts
       * `parseCreateBody`): the UUID an offline client generated, so a retry
       * answers 200 with the row already there instead of making a second.
       */
      readonly acceptsId: boolean;
    }
  | { readonly kind: 'form'; readonly fields: Readonly<Record<string, FormFieldDoc>> };

/** One reply a route can give. */
export type ReplyDoc =
  | {
      readonly kind: 'json';
      readonly status: number;
      /** The component the schema is published under (`#/components/schemas/<name>`). */
      readonly name: string;
      /** The shared schema the reply conforms to; documented as its output. */
      readonly schema: z.ZodMiniType;
      readonly description: string;
    }
  | {
      /** A JSON reply no shared schema describes: documented in words only. */
      readonly kind: 'object';
      readonly status: number;
      readonly description: string;
    }
  | { readonly kind: 'empty'; readonly status: number; readonly description: string }
  | {
      readonly kind: 'file';
      readonly status: number;
      readonly contentTypes: readonly string[];
      readonly description: string;
    };

export interface RouteDoc {
  readonly tag: TagName;
  /** One line, imperative or noun phrase, shown beside the method and path. */
  readonly summary: string;
  /** Anything a caller must know beyond the summary: who may call it, what it refuses. */
  readonly description?: string;
  /** The query parameters the route reads, as one object of optional or required fields. */
  readonly query?: z.ZodMiniObject;
  readonly body?: BodyDoc;
  /** The success reply. */
  readonly reply: ReplyDoc;
  /** Other success replies (a 202, a second content type). Errors are documented once for all. */
  readonly also?: readonly ReplyDoc[];
  /** Answered without a session or token (only `/api/health`). */
  readonly public?: true;
}

export type RouteDocs = Readonly<Record<RouteKey, RouteDoc>>;

/** A JSON body parsed with `parseJsonBody(c, schema)`. */
export function jsonBody(schema: z.ZodMiniType): BodyDoc {
  return { kind: 'json', schema, acceptsId: false };
}

/** A JSON body parsed with `parseCreateBody(c, schema)`: the schema plus an optional client-made `id`. */
export function createBody(schema: z.ZodMiniType): BodyDoc {
  return { kind: 'json', schema, acceptsId: true };
}

/** A multipart form body parsed with `parseFormBody(c)`. */
export function formBody(fields: Readonly<Record<string, FormFieldDoc>>): BodyDoc {
  return { kind: 'form', fields };
}

/** A form field carrying a file. */
export function fileField(description: string, required = true): FormFieldDoc {
  return { file: true, required, description };
}

/** A form field carrying text. */
export function textField(description: string, required = false): FormFieldDoc {
  return { file: false, required, description };
}

/** A JSON reply described by a shared schema. */
export function json(
  name: string,
  schema: z.ZodMiniType,
  description = 'OK',
  status: number = HTTP_STATUS.OK,
): ReplyDoc {
  return { kind: 'json', status, name, schema, description };
}

/** A 201 JSON reply described by a shared schema. */
export function created(name: string, schema: z.ZodMiniType, description = 'Created'): ReplyDoc {
  return json(name, schema, description, HTTP_STATUS.CREATED);
}

/** A JSON reply that no shared schema describes: documented in words, honestly, with no schema. */
export function untyped(description: string, status: number = HTTP_STATUS.OK): ReplyDoc {
  return { kind: 'object', status, description };
}

/** A 204 reply with no body. */
export function noContent(description = 'Done; no body'): ReplyDoc {
  return { kind: 'empty', status: HTTP_STATUS.NO_CONTENT, description };
}

/** A reply whose body is a file (a spreadsheet, a PDF, an image) rather than JSON. */
export function file(
  contentTypes: string | readonly string[],
  description: string,
  status: number = HTTP_STATUS.OK,
): ReplyDoc {
  return {
    kind: 'file',
    status,
    contentTypes: typeof contentTypes === 'string' ? [contentTypes] : contentTypes,
    description,
  };
}

/** The HTML reply a report or article gives a browser that asks for `text/html`. */
export function html(description: string): ReplyDoc {
  return file(MEDIA_TYPE.html, description);
}
