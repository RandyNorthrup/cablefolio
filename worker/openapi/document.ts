// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import {
  API_ERROR,
  API_TOKEN_PREFIX,
  HTTP_STATUS,
  SESSION_COOKIE_NAME,
} from '../../shared/constants.ts';
import { idSchema } from '../../shared/schemas/common.ts';
import {
  COMPONENT_SCHEMA_REF_PREFIX,
  DEFAULT_RESPONSE,
  OPENAPI_METHODS,
  type OpenApiMethod,
} from '../../shared/schemas/openapi.ts';
import { APP_VERSION } from '../../shared/version.ts';
import {
  COMPONENT_NAME_PATTERN,
  DOCUMENT_TITLE_SUFFIX,
  ERROR_COMPONENT,
  JSON_SCHEMA_DIALECT,
  MEDIA_TYPE,
  OPENAPI_VERSION,
  SECURITY_SCHEME,
  SHARED_DEFINITION_PREFIX,
  ZOD_SHARED_KEY,
} from './constants.ts';
import { tOpenApi } from './i18n.ts';
import { TAGS } from './tags.ts';
import type { BodyDoc, ReplyDoc, RouteDoc } from './route-doc.ts';

// Builds the OpenAPI 3.1 document from the route registry. Pure and
// deterministic: the same registry always gives the same document, byte for
// byte, so the Worker builds it once per isolate.
//
// Request bodies and query parameters are converted from their shared Zod
// schemas as *input* (what a caller sends: defaults optional, transforms
// before they run) and written inline in the operation. Replies are
// converted as *output* (what the Worker sends) and published once each
// under `components.schemas`, named in the registry, so a reply many routes
// share (a client, a device) is written once and referred to by `$ref`.
// Zod files a schema that refers to itself apart; such a definition is
// published as a component of its own so every `$ref` resolves inside the
// document.

type JsonSchema = z.core.JSONSchema.BaseSchema;

interface Parameter {
  readonly name: string;
  readonly in: 'path' | 'query';
  readonly required: boolean;
  readonly description?: string;
  readonly schema: JsonSchema;
}

/** A media type's entry; a file has no schema to give. */
interface MediaTypeObject {
  readonly schema?: JsonSchema;
}

type Content = Record<string, MediaTypeObject>;

interface ResponseObject {
  readonly description: string;
  readonly content?: Content;
}

interface RequestBodyObject {
  readonly required: true;
  readonly content: Content;
}

interface Operation {
  readonly tags: readonly [string];
  readonly summary: string;
  readonly description?: string;
  readonly parameters?: readonly Parameter[];
  readonly requestBody?: RequestBodyObject;
  readonly responses: Readonly<Record<string, ResponseObject | { readonly $ref: string }>>;
  readonly security?: readonly [];
}

export interface BuiltOpenApiDocument {
  readonly openapi: string;
  readonly jsonSchemaDialect: string;
  readonly info: { readonly title: string; readonly version: string; readonly description: string };
  readonly tags: readonly { readonly name: string; readonly description: string }[];
  readonly security: readonly Readonly<Record<string, readonly []>>[];
  readonly paths: Readonly<Record<string, Readonly<Partial<Record<OpenApiMethod, Operation>>>>>;
  readonly components: {
    readonly schemas: Readonly<Record<string, JsonSchema>>;
    readonly responses: Readonly<Record<string, ResponseObject>>;
    readonly securitySchemes: Readonly<Record<string, Readonly<Record<string, string>>>>;
  };
}

const ROUTE_KEY = /^(?<method>GET|POST|PUT|PATCH|DELETE) (?<path>\/api\/\S+)$/u;
/** A Hono path parameter: `:id`, or `:kind{clients|properties}` with its alternatives. */
const PATH_PARAMETER = /^:(?<name>[A-Za-z]\w*)(?:\{(?<choices>[\w.-]+(?:\|[\w.-]+)*)\})?$/u;
/** Pattern syntax the document cannot express: a wildcard, an optional or a regex parameter. */
const UNSUPPORTED_SEGMENT = /[:{}*?]/u;
const ERROR_RESPONSE_REF = `#/components/responses/${ERROR_COMPONENT}`;

const REPLAY_DESCRIPTION =
  'The row already there: a retry of a create carrying the same `id` answers with what the first one made.';
const CLIENT_ID_DESCRIPTION =
  'Optional. A UUID the caller generated, so a retried create answers 200 with the row it already made instead of making a second.';

/** What the document says about itself after its opening line, which names the deployment. */
const INFO_SECTIONS = [
  `**Authenticating.** Make a token under **Settings → API tokens** and send it as \`Authorization: Bearer ${API_TOKEN_PREFIX}…\`. A read token may only GET; a write token may also POST, PUT, PATCH, and DELETE, as the account that made it and with that account’s role. A token request needs no cookie and no same-origin check; one carrying both a token and the session cookie is refused. Signing in and out, sessions, passwords, the second factor, device credentials, access codes, the client vault, share links, and the tokens themselves never take a token, and are not in this document.`,
  '**Errors.** Every refusal answers `{ error, message, requestId }`; `error` is a stable code, and `requestId` matches the `X-Request-Id` header and the Worker’s log line.',
  '**Safe retries.** A single record’s GET answers an `ETag`; a write may send it back as `If-Match`, and a write to a record changed since answers 412 `stale` with `current`. A create that accepts an `id` answers 200 with the existing row when retried with the same one. A write may carry `Idempotency-Key: <uuid>`: a retry with the same key and request gets the first reply back with `Idempotent-Replay: true`.',
];

/** The document's description, opening with the deployment's name (wrangler.jsonc `APP_NAME`). */
function infoDescription(appName: string): string {
  return [
    `${appName}’s HTTP API: the routes the app itself uses, open to scripts and integrations through a personal API token.`,
    ...INFO_SECTIONS,
  ].join('\n\n');
}

const ERROR_SCHEMA: JsonSchema = {
  type: 'object',
  description: tOpenApi('openapi.document.the_body_of_every_refusal'),
  properties: {
    error: {
      type: 'string',
      enum: Object.values(API_ERROR),
      description: tOpenApi('openapi.document.a_stable_machine_readable_code'),
    },
    message: {
      type: 'string',
      description: tOpenApi('openapi.document.what_went_wrong_in_words_a'),
    },
    requestId: {
      type: 'string',
      description: tOpenApi('openapi.document.the_request_s_id_the_same'),
    },
    issues: {
      type: 'array',
      description: tOpenApi('openapi.document.on_a_400_validation_failed_each'),
      items: {
        type: 'object',
        properties: { path: { type: 'string' }, message: { type: 'string' } },
        required: ['path', 'message'],
      },
    },
    current: { description: tOpenApi('openapi.document.on_a_412_stale_the_record') },
  },
  required: ['error', 'message', 'requestId'],
};

const ERROR_RESPONSE: ResponseObject = {
  description: tOpenApi('openapi.document.a_refusal_400_invalid_401_not'),
  content: {
    [MEDIA_TYPE.json]: { schema: { $ref: `${COMPONENT_SCHEMA_REF_PREFIX}${ERROR_COMPONENT}` } },
  },
};

const SECURITY_SCHEMES = {
  [SECURITY_SCHEME.bearer]: {
    type: 'http',
    scheme: 'bearer',
    bearerFormat: `${API_TOKEN_PREFIX}…`,
    description: tOpenApi('openapi.document.a_personal_api_token_made_under'),
  },
  [SECURITY_SCHEME.session]: {
    type: 'apiKey',
    in: 'cookie',
    name: SESSION_COOKIE_NAME,
    description: tOpenApi('openapi.document.the_signed_in_app_s_session'),
  },
};

/** Split a registry key into the document's lower-case method and the Hono path. */
function parseKey(key: string): { readonly method: OpenApiMethod; readonly pattern: string } {
  const groups = ROUTE_KEY.exec(key)?.groups;
  const method = OPENAPI_METHODS.find((known) => known === groups?.['method']?.toLowerCase());
  const pattern = groups?.['path'];
  if (method === undefined || pattern === undefined) {
    throw new Error(`Not a route key: ${key}`);
  }
  return { method, pattern };
}

/** A Hono path as an OpenAPI path (`:id` → `{id}`), with a parameter for each placeholder. */
export function openApiPath(pattern: string): {
  readonly path: string;
  readonly parameters: readonly Parameter[];
} {
  const parameters: Parameter[] = [];
  const segments = pattern.split('/').map((segment) => {
    if (!segment.startsWith(':')) {
      if (UNSUPPORTED_SEGMENT.test(segment)) {
        throw new Error(`Unsupported path segment "${segment}" in ${pattern}`);
      }
      return segment;
    }
    const groups = PATH_PARAMETER.exec(segment)?.groups;
    const name = groups?.['name'];
    if (name === undefined) {
      throw new Error(`Unsupported path parameter "${segment}" in ${pattern}`);
    }
    const choices = groups?.['choices'];
    parameters.push({
      name,
      in: 'path',
      required: true,
      schema:
        choices === undefined ? { type: 'string' } : { type: 'string', enum: choices.split('|') },
    });
    return `{${name}}`;
  });
  return { path: segments.join('/'), parameters };
}

/** A schema converted for one direction, written inline: it may not carry definitions of its own. */
function inlineSchema(schema: z.ZodMiniType, io: 'input' | 'output'): JsonSchema {
  const { $schema: _dialect, ...json } = z.toJSONSchema(schema, { io, unrepresentable: 'any' });
  // A self-reference comes out as `$ref: "#"` or a `$defs` entry, both of
  // which would resolve against the OpenAPI document's root, not this schema.
  rewriteRefs(json, () => {
    throw new Error('A request schema refers to itself; it cannot be written inline');
  });
  return json;
}

/** The body schema with the optional client-made `id` beside its fields (worker/http/validate.ts). */
function withClientId(json: JsonSchema): JsonSchema {
  if (json.properties !== undefined) {
    return {
      ...json,
      properties: {
        ...json.properties,
        id: { ...inlineSchema(idSchema, 'input'), description: CLIENT_ID_DESCRIPTION },
      },
    };
  }
  const branches = json.anyOf ?? json.oneOf;
  if (branches === undefined) {
    throw new Error('A create body that accepts an id must be an object or a union of objects');
  }
  const withId = branches.map((branch) =>
    typeof branch === 'boolean' ? branch : withClientId(branch),
  );
  return json.anyOf === undefined ? { ...json, oneOf: withId } : { ...json, anyOf: withId };
}

function requestBody(body: BodyDoc): RequestBodyObject {
  switch (body.kind) {
    case 'json': {
      const json = inlineSchema(body.schema, 'input');
      return {
        required: true,
        content: { [MEDIA_TYPE.json]: { schema: body.acceptsId ? withClientId(json) : json } },
      };
    }
    case 'form': {
      const fields = Object.entries(body.fields);
      const required = fields.filter(([, field]) => field.required).map(([name]) => name);
      const schema: JsonSchema = {
        type: 'object',
        properties: Object.fromEntries(
          fields.map(([name, field]) => [
            name,
            field.file
              ? {
                  type: 'string',
                  contentMediaType: MEDIA_TYPE.binary,
                  description: field.description,
                }
              : { type: 'string', description: field.description },
          ]),
        ),
        ...(required.length > 0 ? { required } : {}),
      };
      return { required: true, content: { [MEDIA_TYPE.form]: { schema } } };
    }
  }
}

/** The query parameters of a route, one per field of its query object. */
function queryParameters(query: z.ZodMiniObject): Parameter[] {
  const json = inlineSchema(query, 'input');
  const required = new Set(json.required);
  return Object.entries(json.properties ?? {}).map(([name, property]) => {
    if (typeof property === 'boolean') {
      throw new TypeError(`Query parameter ${name} has no schema`);
    }
    const { description, ...schema } = property;
    return {
      name,
      in: 'query',
      required: required.has(name),
      ...(description === undefined ? {} : { description }),
      schema,
    };
  });
}

/** Every success reply of a route, with the 200 replay a create that accepts an `id` also gives. */
function repliesOf(doc: RouteDoc): readonly ReplyDoc[] {
  const replies = [doc.reply, ...(doc.also ?? [])];
  const { reply, body } = doc;
  const replays =
    body?.kind === 'json' &&
    body.acceptsId &&
    reply.kind === 'json' &&
    reply.status === HTTP_STATUS.CREATED &&
    !replies.some((other) => other.status === HTTP_STATUS.OK);
  return replays
    ? [...replies, { ...reply, status: HTTP_STATUS.OK, description: REPLAY_DESCRIPTION }]
    : replies;
}

function contentOf(reply: ReplyDoc): Content | undefined {
  switch (reply.kind) {
    case 'json': {
      return {
        [MEDIA_TYPE.json]: { schema: { $ref: `${COMPONENT_SCHEMA_REF_PREFIX}${reply.name}` } },
      };
    }
    case 'object': {
      return { [MEDIA_TYPE.json]: { schema: { type: 'object' } } };
    }
    case 'empty': {
      return undefined;
    }
    case 'file': {
      return Object.fromEntries(reply.contentTypes.map((type) => [type, {}]));
    }
  }
}

/** Two replies at one status and media type become one schema that is either. */
function mergeContent(into: Content, more: Content): Content {
  const merged: Content = { ...into };
  for (const [type, entry] of Object.entries(more)) {
    const existing = merged[type]?.schema;
    const next = entry.schema;
    if (existing === undefined || next === undefined) {
      merged[type] = existing === undefined ? entry : { schema: existing };
      continue;
    }
    const options = existing.oneOf ?? [existing];
    const known = options.some((option) => JSON.stringify(option) === JSON.stringify(next));
    merged[type] = { schema: known ? existing : { oneOf: [...options, next] } };
  }
  return merged;
}

function responsesOf(doc: RouteDoc): Record<string, ResponseObject | { readonly $ref: string }> {
  const byStatus = new Map<number, { descriptions: string[]; content: Content | undefined }>();
  for (const reply of repliesOf(doc)) {
    const content = contentOf(reply);
    const seen = byStatus.get(reply.status);
    if (seen === undefined) {
      byStatus.set(reply.status, { descriptions: [reply.description], content });
      continue;
    }
    seen.descriptions.push(reply.description);
    if (content !== undefined) {
      seen.content = seen.content === undefined ? content : mergeContent(seen.content, content);
    }
  }
  const responses: Record<string, ResponseObject | { readonly $ref: string }> = {};
  for (const [status, { descriptions, content }] of [...byStatus].toSorted(([a], [b]) => a - b)) {
    responses[String(status)] = {
      description: [...new Set(descriptions)].join(' Or: '),
      ...(content === undefined ? {} : { content }),
    };
  }
  responses[DEFAULT_RESPONSE] = { $ref: ERROR_RESPONSE_REF };
  return responses;
}

function operationOf(doc: RouteDoc, pathParameters: readonly Parameter[]): Operation {
  const parameters = [
    ...pathParameters,
    ...(doc.query === undefined ? [] : queryParameters(doc.query)),
  ];
  return {
    tags: [doc.tag],
    summary: doc.summary,
    ...(doc.description === undefined ? {} : { description: doc.description }),
    ...(parameters.length > 0 ? { parameters } : {}),
    ...(doc.body === undefined ? {} : { requestBody: requestBody(doc.body) }),
    responses: responsesOf(doc),
    ...(doc.public === true ? { security: [] } : {}),
  };
}

/**
 * Every reply schema by the name it is published under: the shared records
 * first, then each route's replies. One name for two schemas, or two names
 * for one schema, is a mistake in the registry.
 */
function namedReplySchemas(
  docs: Iterable<RouteDoc>,
  shared: Readonly<Record<string, z.ZodMiniType>>,
): Map<string, z.ZodMiniType> {
  const byName = new Map<string, z.ZodMiniType>();
  const bySchema = new Map<z.ZodMiniType, string>();
  const replies = [...docs].flatMap((doc) => [doc.reply, ...(doc.also ?? [])]);
  const named = [
    ...Object.entries(shared),
    ...replies.flatMap((reply) =>
      reply.kind === 'json' ? [[reply.name, reply.schema] as const] : [],
    ),
  ];
  for (const [name, schema] of named) {
    if (
      !COMPONENT_NAME_PATTERN.test(name) ||
      name === ERROR_COMPONENT ||
      name.startsWith(SHARED_DEFINITION_PREFIX)
    ) {
      throw new Error(`"${name}" cannot name a reply schema`);
    }
    const known = byName.get(name);
    if (known !== undefined && known !== schema) {
      throw new Error(`"${name}" names two different reply schemas`);
    }
    const called = bySchema.get(schema);
    if (called !== undefined && called !== name) {
      throw new Error(`One reply schema is named both "${called}" and "${name}"`);
    }
    byName.set(name, schema);
    bySchema.set(schema, name);
  }
  return byName;
}

/** Point every `$ref` in a converted schema through `rewrite`, in place. */
function rewriteRefs(value: unknown, rewrite: (ref: string) => string): void {
  if (Array.isArray(value)) {
    for (const entry of value) {
      rewriteRefs(entry, rewrite);
    }
    return;
  }
  if (typeof value !== 'object' || value === null) {
    return;
  }
  for (const [key, child] of Object.entries(value)) {
    if (key === '$ref' && typeof child === 'string') {
      Reflect.set(value, key, rewrite(child));
    } else {
      rewriteRefs(child, rewrite);
    }
  }
}

/** The reply schemas as components, converted as output, with self-referring definitions lifted out. */
function componentSchemas(named: ReadonlyMap<string, z.ZodMiniType>): Record<string, JsonSchema> {
  const registry = z.registry<{ id: string }>();
  for (const [name, schema] of named) {
    registry.add(schema, { id: name });
  }
  const { schemas } = z.toJSONSchema(registry, {
    io: 'output',
    unrepresentable: 'any',
    uri: (id) => `${COMPONENT_SCHEMA_REF_PREFIX}${id}`,
  });
  const components: Record<string, JsonSchema> = { [ERROR_COMPONENT]: ERROR_SCHEMA };
  for (const [id, converted] of Object.entries(schemas)) {
    const { $schema: _dialect, $id: _id, $defs, ...schema } = converted;
    if (id !== ZOD_SHARED_KEY) {
      components[id] = schema;
      continue;
    }
    for (const [key, definition] of Object.entries($defs ?? {})) {
      if (typeof definition !== 'boolean') {
        components[`${SHARED_DEFINITION_PREFIX}${key}`] = definition;
      }
    }
  }
  const sharedRef = `${COMPONENT_SCHEMA_REF_PREFIX}${ZOD_SHARED_KEY}#/$defs/`;
  rewriteRefs(components, (ref) =>
    ref.startsWith(sharedRef)
      ? `${COMPONENT_SCHEMA_REF_PREFIX}${SHARED_DEFINITION_PREFIX}${ref.slice(sharedRef.length)}`
      : ref,
  );
  return Object.fromEntries(Object.entries(components).toSorted(([a], [b]) => a.localeCompare(b)));
}

/**
 * The OpenAPI 3.1 document for every route in the registry, titled for the
 * deployment (`appName`, wrangler.jsonc `APP_NAME`). `shared` names the
 * records many replies nest, so each is published once and referred to.
 */
export function buildOpenApiDocument(
  docs: ReadonlyMap<string, RouteDoc>,
  shared: Readonly<Record<string, z.ZodMiniType>>,
  appName: string,
): BuiltOpenApiDocument {
  const paths: Record<string, Partial<Record<OpenApiMethod, Operation>>> = {};
  const routes = [...docs]
    .map(([key, doc]) => {
      const { method, pattern } = parseKey(key);
      return { doc, method, ...openApiPath(pattern) };
    })
    .toSorted(
      (a, b) =>
        a.path.localeCompare(b.path) ||
        OPENAPI_METHODS.indexOf(a.method) - OPENAPI_METHODS.indexOf(b.method),
    );
  for (const { doc, method, path, parameters } of routes) {
    const item = paths[path] ?? {};
    if (item[method] !== undefined) {
      throw new Error(`Two routes document ${method.toUpperCase()} ${path}`);
    }
    item[method] = operationOf(doc, parameters);
    paths[path] = item;
  }
  const used = new Set([...docs.values()].map((doc) => doc.tag));
  return {
    openapi: OPENAPI_VERSION,
    jsonSchemaDialect: JSON_SCHEMA_DIALECT,
    info: {
      title: `${appName} ${DOCUMENT_TITLE_SUFFIX}`,
      version: APP_VERSION,
      description: infoDescription(appName),
    },
    tags: TAGS.filter((tag) => used.has(tag.name)),
    security: [{ [SECURITY_SCHEME.bearer]: [] }, { [SECURITY_SCHEME.session]: [] }],
    paths,
    components: {
      schemas: componentSchemas(namedReplySchemas(docs.values(), shared)),
      responses: { [ERROR_COMPONENT]: ERROR_RESPONSE },
      securitySchemes: SECURITY_SCHEMES,
    },
  };
}
