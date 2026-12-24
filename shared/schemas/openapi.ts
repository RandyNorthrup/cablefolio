// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';

// The part of the API's OpenAPI 3.1 document (served at GET /api/openapi.json)
// that the API reference page renders: the info block, the tags, every
// operation with its parameters, body, and replies, and the named schemas they
// refer to. Anything else in the document passes through unread. The Worker's
// own test parses the document it builds with this schema, so the page and the
// builder cannot drift apart.

/** A JSON Schema (draft 2020-12) node, as far as the reference shows one. */
export interface JsonSchemaNode {
  readonly $ref?: string | undefined;
  readonly type?: string | readonly string[] | undefined;
  readonly format?: string | undefined;
  readonly description?: string | undefined;
  readonly enum?: readonly unknown[] | undefined;
  readonly const?: unknown;
  readonly properties?: Readonly<Record<string, JsonSchemaNode>> | undefined;
  readonly required?: readonly string[] | undefined;
  readonly items?: JsonSchemaNode | undefined;
  readonly prefixItems?: readonly JsonSchemaNode[] | undefined;
  readonly anyOf?: readonly JsonSchemaNode[] | undefined;
  readonly oneOf?: readonly JsonSchemaNode[] | undefined;
  readonly allOf?: readonly JsonSchemaNode[] | undefined;
  readonly additionalProperties?: boolean | JsonSchemaNode | undefined;
  readonly contentMediaType?: string | undefined;
}

export const jsonSchemaNodeSchema: z.ZodMiniType<JsonSchemaNode> = z.looseObject({
  $ref: z.optional(z.string()),
  type: z.optional(z.union([z.string(), z.array(z.string())])),
  format: z.optional(z.string()),
  description: z.optional(z.string()),
  enum: z.optional(z.array(z.unknown())),
  const: z.optional(z.unknown()),
  get properties() {
    return z.optional(z.record(z.string(), jsonSchemaNodeSchema));
  },
  required: z.optional(z.array(z.string())),
  get items() {
    return z.optional(jsonSchemaNodeSchema);
  },
  get prefixItems() {
    return z.optional(z.array(jsonSchemaNodeSchema));
  },
  get anyOf() {
    return z.optional(z.array(jsonSchemaNodeSchema));
  },
  get oneOf() {
    return z.optional(z.array(jsonSchemaNodeSchema));
  },
  get allOf() {
    return z.optional(z.array(jsonSchemaNodeSchema));
  },
  get additionalProperties() {
    return z.optional(z.union([z.boolean(), jsonSchemaNodeSchema]));
  },
  contentMediaType: z.optional(z.string()),
});

/** The methods an operation is filed under, in the order a path lists them. */
export const OPENAPI_METHODS = ['get', 'post', 'put', 'patch', 'delete'] as const;
export type OpenApiMethod = (typeof OPENAPI_METHODS)[number];

/** Where a named schema lives in the document: every `$ref` to one starts so. */
export const COMPONENT_SCHEMA_REF_PREFIX = '#/components/schemas/';

/** The key of the reply an operation gives for anything its own replies do not cover. */
export const DEFAULT_RESPONSE = 'default';

const parameterSchema = z.object({
  name: z.string(),
  in: z.enum(['path', 'query', 'header', 'cookie']),
  required: z.optional(z.boolean()),
  description: z.optional(z.string()),
  schema: jsonSchemaNodeSchema,
});
export type OpenApiParameter = z.infer<typeof parameterSchema>;

/** A media type's entry: a JSON reply has a schema; a file reply may have none. */
const contentSchema = z.record(z.string(), z.object({ schema: z.optional(jsonSchemaNodeSchema) }));
export type OpenApiContent = z.infer<typeof contentSchema>;

const responseSchema = z.object({
  description: z.string(),
  content: z.optional(contentSchema),
});

/** A reply written out, or a pointer to one of `components.responses`. */
const responseOrRefSchema = z.union([responseSchema, z.object({ $ref: z.string() })]);

const operationSchema = z.object({
  tags: z.array(z.string()).check(z.minLength(1)),
  summary: z.string(),
  description: z.optional(z.string()),
  parameters: z.optional(z.array(parameterSchema)),
  requestBody: z.optional(
    z.object({
      description: z.optional(z.string()),
      required: z.optional(z.boolean()),
      content: contentSchema,
    }),
  ),
  responses: z.record(z.string(), responseOrRefSchema),
  /** Present (and empty) only on a route that needs no session or token. */
  security: z.optional(z.array(z.record(z.string(), z.array(z.string())))),
});
export type OpenApiOperation = z.infer<typeof operationSchema>;

export const openApiDocumentSchema = z.object({
  openapi: z.string(),
  info: z.object({
    title: z.string(),
    version: z.string(),
    description: z.optional(z.string()),
  }),
  tags: z.array(z.object({ name: z.string(), description: z.optional(z.string()) })),
  paths: z.record(z.string(), z.partialRecord(z.enum(OPENAPI_METHODS), operationSchema)),
  components: z.object({
    schemas: z.record(z.string(), jsonSchemaNodeSchema),
    responses: z.record(z.string(), responseSchema),
  }),
});
export type OpenApiDocument = z.infer<typeof openApiDocumentSchema>;
