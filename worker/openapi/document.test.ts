// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import * as z from 'zod/mini';
import { openApiDocumentSchema } from '../../shared/schemas/openapi.ts';
import { APP_VERSION } from '../../shared/version.ts';
import { buildOpenApiDocument, openApiPath } from './document.ts';
import { mergeRouteDocs, ROUTE_DOCS, SHARED_SCHEMAS } from './registry.ts';
import {
  createBody,
  created,
  file,
  fileField,
  formBody,
  json,
  jsonBody,
  noContent,
  type RouteDoc,
  textField,
  untyped,
} from './route-doc.ts';
import { TAGS } from './tags.ts';

const thing = z.object({ id: z.string(), name: z.string() });
const thingEnvelope = z.object({ thing });
const otherEnvelope = z.object({ other: z.string() });
const thingInput = z.object({ name: z.string(), size: z._default(z.int(), 1) });

/** The deployment the documents here are titled for; any name will do. */
const APP = 'Northwind Docs';

function build(entries: Record<string, RouteDoc>, shared = {}) {
  return buildOpenApiDocument(new Map(Object.entries(entries)), shared, APP);
}

function only(entries: Record<string, RouteDoc>) {
  const document = build(entries);
  const operation = Object.values(document.paths).flatMap((item) => Object.values(item))[0];
  if (operation === undefined) {
    throw new Error('no operation was built');
  }
  return { document, operation };
}

/** A route whose only reply is `schema` published as `name`. */
function route(name: string, schema: z.ZodMiniType): RouteDoc {
  return { tag: 'Devices', summary: 'x', reply: json(name, schema) };
}

/** Every `$ref` anywhere in a value. */
function refsIn(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.flatMap((entry) => refsIn(entry));
  }
  if (typeof value !== 'object' || value === null) {
    return [];
  }
  return Object.entries(value).flatMap(([key, child]) =>
    key === '$ref' && typeof child === 'string' ? [child] : refsIn(child),
  );
}

describe('openApiPath', () => {
  it('writes a Hono placeholder as an OpenAPI one, with a required path parameter', () => {
    expect(openApiPath('/api/clients/:id/tree')).toEqual({
      path: '/api/clients/{id}/tree',
      parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
    });
    expect(openApiPath('/api/clients').parameters).toEqual([]);
  });

  it('turns an alternation into an enum', () => {
    const { path, parameters } = openApiPath('/api/:kind{clients|properties}/:id/report.pdf');
    expect(path).toBe('/api/{kind}/{id}/report.pdf');
    expect(parameters[0]?.schema).toEqual({ type: 'string', enum: ['clients', 'properties'] });
    expect(parameters[1]?.schema).toEqual({ type: 'string' });
  });

  it('refuses pattern syntax the document cannot express', () => {
    expect(() => openApiPath('/api/files/*')).toThrow('Unsupported path segment "*"');
    expect(() => openApiPath('/api/items/:id?')).toThrow('Unsupported path parameter ":id?"');
    expect(() => openApiPath('/api/items/:id{[0-9]+}')).toThrow('Unsupported path parameter');
    expect(() => openApiPath('/api/items/x:y')).toThrow('Unsupported path segment "x:y"');
  });
});

describe('buildOpenApiDocument', () => {
  it('refuses a key that is not a method and an /api path', () => {
    const doc: RouteDoc = { tag: 'System', summary: 'x', reply: noContent() };
    expect(() => build({ 'HEAD /api/x': doc })).toThrow('Not a route key: HEAD /api/x');
    expect(() => build({ 'GET /share/x': doc })).toThrow('Not a route key');
    expect(() => build({ 'GET /api/x': doc })).not.toThrow();
  });

  it('refuses two patterns that become one OpenAPI operation', () => {
    const doc: RouteDoc = { tag: 'System', summary: 'x', reply: noContent() };
    expect(() => build({ 'GET /api/:kind/x': doc, 'GET /api/:kind{a|b}/x': doc })).toThrow(
      'Two routes document GET /api/{kind}/x',
    );
    expect(() => build({ 'GET /api/:kind/x': doc, 'POST /api/:kind{a|b}/x': doc })).not.toThrow();
  });

  it('publishes a JSON reply once as a component and refers to it', () => {
    const { document, operation } = only({
      'GET /api/things/:id': {
        tag: 'Devices',
        summary: 'Get a thing',
        description: 'The whole thing.',
        reply: json('ThingEnvelope', thingEnvelope),
      },
    });
    expect(operation).toMatchObject({ tags: ['Devices'], summary: 'Get a thing' });
    expect(operation.description).toBe('The whole thing.');
    expect(operation.responses['200']).toEqual({
      description: 'OK',
      content: {
        'application/json': { schema: { $ref: '#/components/schemas/ThingEnvelope' } },
      },
    });
    expect(operation.responses['default']).toEqual({ $ref: '#/components/responses/Error' });
    const component = document.components.schemas['ThingEnvelope'];
    expect(component).toMatchObject({ type: 'object', required: ['thing'] });
    expect(component).not.toHaveProperty('$schema');
    expect(component).not.toHaveProperty('$id');
  });

  it('refers to a shared record wherever a reply nests it', () => {
    const { document } = only({
      'GET /api/things/:id': {
        tag: 'Devices',
        summary: 'x',
        reply: json('ThingEnvelope', thingEnvelope),
      },
    });
    expect(refsIn(document.components.schemas['ThingEnvelope'])).toEqual([]);
    const shared = build(
      {
        'GET /api/things/:id': {
          tag: 'Devices',
          summary: 'x',
          reply: json('ThingEnvelope', thingEnvelope),
        },
      },
      { Thing: thing },
    );
    expect(refsIn(shared.components.schemas['ThingEnvelope'])).toEqual([
      '#/components/schemas/Thing',
    ]);
    expect(shared.components.schemas['Thing']).toMatchObject({ type: 'object' });
  });

  it('documents a create body with the optional client-made id and the 200 replay', () => {
    const { operation } = only({
      'POST /api/things': {
        tag: 'Devices',
        summary: 'Make a thing',
        body: createBody(thingInput),
        reply: created('ThingEnvelope', thingEnvelope),
      },
    });
    const schema = operation.requestBody?.content['application/json']?.schema;
    expect(Object.keys(schema?.properties ?? {})).toEqual(['name', 'size', 'id']);
    expect(schema?.properties?.['id']).toMatchObject({ type: 'string', format: 'uuid' });
    // Converted as input: a field with a default is optional to send.
    expect(schema?.required).toEqual(['name']);
    expect(Object.keys(operation.responses)).toEqual(['200', '201', 'default']);
    expect(operation.responses['200']).toMatchObject({
      content: { 'application/json': { schema: { $ref: '#/components/schemas/ThingEnvelope' } } },
    });
  });

  it('adds no id and no replay to a plain JSON body', () => {
    const { operation } = only({
      'PATCH /api/things/:id': {
        tag: 'Devices',
        summary: 'Edit a thing',
        body: jsonBody(thingInput),
        reply: created('ThingEnvelope', thingEnvelope),
      },
    });
    const schema = operation.requestBody?.content['application/json']?.schema;
    expect(Object.keys(schema?.properties ?? {})).toEqual(['name', 'size']);
    expect(Object.keys(operation.responses)).toEqual(['201', 'default']);
  });

  it('adds the id to every branch of a create body that is a union, and refuses any other shape', () => {
    const { operation } = only({
      'POST /api/things': {
        tag: 'Devices',
        summary: 'x',
        body: createBody(z.union([z.object({ a: z.string() }), z.object({ b: z.string() })])),
        reply: created('ThingEnvelope', thingEnvelope),
      },
    });
    const branches = operation.requestBody?.content['application/json']?.schema?.anyOf ?? [];
    expect(branches.map((branch) => Object.keys(branch.properties ?? {}))).toEqual([
      ['a', 'id'],
      ['b', 'id'],
    ]);
    expect(() =>
      only({
        'POST /api/things': {
          tag: 'Devices',
          summary: 'x',
          body: createBody(z.string()),
          reply: noContent(),
        },
      }),
    ).toThrow('must be an object or a union of objects');
  });

  it('refuses a request body that refers to itself', () => {
    interface Branch {
      readonly children: readonly Branch[];
    }
    const branch: z.ZodMiniType<Branch> = z.object({
      get children() {
        return z.array(branch);
      },
    });
    expect(() =>
      only({
        'POST /api/things': {
          tag: 'Devices',
          summary: 'x',
          body: jsonBody(branch),
          reply: noContent(),
        },
      }),
    ).toThrow('A request schema refers to itself');
  });

  it('documents a multipart form, its file and text fields, and which are required', () => {
    const { operation } = only({
      'POST /api/things/:id/photos': {
        tag: 'Photos and files',
        summary: 'Upload',
        body: formBody({ file: fileField('The image'), caption: textField('A caption') }),
        reply: noContent(),
      },
    });
    expect(operation.requestBody?.content['multipart/form-data']?.schema).toEqual({
      type: 'object',
      properties: {
        file: {
          type: 'string',
          contentMediaType: 'application/octet-stream',
          description: 'The image',
        },
        caption: { type: 'string', description: 'A caption' },
      },
      required: ['file'],
    });
    const optional = only({
      'POST /api/things/:id/photos': {
        tag: 'Photos and files',
        summary: 'Upload',
        body: formBody({ caption: textField('A caption') }),
        reply: noContent(),
      },
    });
    expect(
      optional.operation.requestBody?.content['multipart/form-data']?.schema,
    ).not.toHaveProperty('required');
  });

  it('lists each query field as a parameter, required only when it must be sent', () => {
    const { operation } = only({
      'GET /api/things': {
        tag: 'Search and views',
        summary: 'Find',
        query: z.object({
          q: z.string().check(z.describe('What to look for')),
          page: z.optional(z.int()),
        }),
        reply: noContent(),
      },
    });
    expect(operation.parameters).toEqual([
      {
        name: 'q',
        in: 'query',
        required: true,
        description: 'What to look for',
        schema: { type: 'string' },
      },
      {
        name: 'page',
        in: 'query',
        required: false,
        schema: expect.objectContaining({ type: 'integer' }),
      },
    ]);
  });

  it('writes two replies at one status as either, and one reply twice as one', () => {
    const { operation } = only({
      'POST /api/:kind{things|others}/:id/archive': {
        tag: 'Administration',
        summary: 'Archive',
        reply: json('ThingEnvelope', thingEnvelope, 'The thing'),
        also: [json('OtherEnvelope', otherEnvelope, 'The other')],
      },
    });
    expect(operation.responses['200']).toEqual({
      description: 'The thing Or: The other',
      content: {
        'application/json': {
          schema: {
            oneOf: [
              { $ref: '#/components/schemas/ThingEnvelope' },
              { $ref: '#/components/schemas/OtherEnvelope' },
            ],
          },
        },
      },
    });
    const twice = only({
      'POST /api/presets/import': {
        tag: 'Stock and catalog',
        summary: 'Import',
        reply: json('ThingEnvelope', thingEnvelope, 'Some saved'),
        also: [json('ThingEnvelope', thingEnvelope, 'Some saved')],
      },
    });
    expect(twice.operation.responses['200']).toEqual({
      description: 'Some saved',
      content: {
        'application/json': { schema: { $ref: '#/components/schemas/ThingEnvelope' } },
      },
    });
  });

  it('documents files, a JSON reply with no schema, and a reply with no body', () => {
    const { operation } = only({
      'GET /api/things/:id/export': {
        tag: 'Reports and exports',
        summary: 'Export',
        reply: file(['text/csv', 'application/pdf'], 'The file'),
        also: [untyped('JSON object: { status }', 202), noContent('Nothing to export')],
      },
    });
    expect(operation.responses).toEqual({
      '200': { description: 'The file', content: { 'text/csv': {}, 'application/pdf': {} } },
      '202': {
        description: 'JSON object: { status }',
        content: { 'application/json': { schema: { type: 'object' } } },
      },
      '204': { description: 'Nothing to export' },
      default: { $ref: '#/components/responses/Error' },
    });
  });

  it('keeps a schema when a file and a JSON reply share a status and media type', () => {
    const { operation } = only({
      'GET /api/things/:id/data': {
        tag: 'Reports and exports',
        summary: 'Data',
        reply: file('application/json', 'As a download'),
        also: [json('ThingEnvelope', thingEnvelope, 'As JSON'), file('application/json', 'Again')],
      },
    });
    expect(operation.responses['200']).toMatchObject({
      content: {
        'application/json': { schema: { $ref: '#/components/schemas/ThingEnvelope' } },
      },
    });
  });

  it('refuses a reply name that is not a component name, or names two ways', () => {
    expect(() => build({ 'GET /api/a': route('Thing envelope', thingEnvelope) })).toThrow(
      '"Thing envelope" cannot name a reply schema',
    );
    expect(() => build({ 'GET /api/a': route('Error', thingEnvelope) })).toThrow('cannot name');
    expect(() => build({ 'GET /api/a': route('Shared_x', thingEnvelope) })).toThrow('cannot name');
    expect(() =>
      build({
        'GET /api/a': route('Thing', thingEnvelope),
        'GET /api/b': route('Thing', otherEnvelope),
      }),
    ).toThrow('"Thing" names two different reply schemas');
    expect(() =>
      build({
        'GET /api/a': route('Thing', thingEnvelope),
        'GET /api/b': route('Other', thingEnvelope),
      }),
    ).toThrow('One reply schema is named both "Thing" and "Other"');
    expect(() =>
      build({
        'GET /api/a': route('Thing', thingEnvelope),
        'GET /api/b': route('Thing', thingEnvelope),
      }),
    ).not.toThrow();
  });

  it('gives a self-referring reply schema nobody named a component of its own', () => {
    interface Node {
      readonly name: string;
      readonly children: readonly Node[];
    }
    const node: z.ZodMiniType<Node> = z.object({
      name: z.string(),
      get children() {
        return z.array(node);
      },
    });
    const tree = z.object({ root: node });
    const document = build({
      'GET /api/a': { tag: 'Devices', summary: 'x', reply: json('Tree', tree) },
      'GET /api/b': {
        tag: 'Devices',
        summary: 'x',
        reply: json('Forest', z.object({ trees: z.array(node) })),
      },
    });
    const names = Object.keys(document.components.schemas);
    const shared = names.filter((name) => name.startsWith('Shared_'));
    expect(shared).toHaveLength(1);
    const refs = refsIn(document.components);
    expect(refs).toContain(`#/components/schemas/${shared[0] ?? ''}`);
    for (const ref of refs) {
      expect(names).toContain(ref.replace('#/components/schemas/', ''));
    }
    expect(JSON.stringify(document)).not.toContain('__shared');
  });

  it('opens a public route to everyone and leaves every other one to the document’s security', () => {
    const document = build({
      'GET /api/health': { tag: 'System', summary: 'Up?', public: true, reply: noContent() },
      'GET /api/things': { tag: 'Devices', summary: 'List', reply: noContent() },
    });
    expect(document.paths['/api/health']?.get?.security).toEqual([]);
    expect(document.paths['/api/things']?.get).not.toHaveProperty('security');
    expect(document.security).toEqual([{ bearerToken: [] }, { sessionCookie: [] }]);
  });

  it('lists only the tags an operation uses, in the reference’s order', () => {
    const document = build({
      'GET /api/z': { tag: 'Administration', summary: 'x', reply: noContent() },
      'GET /api/a': { tag: 'Clients', summary: 'x', reply: noContent() },
    });
    expect(document.tags.map((tag) => tag.name)).toEqual(['Clients', 'Administration']);
  });
});

describe('the document built from the route registry', () => {
  const document = buildOpenApiDocument(ROUTE_DOCS, SHARED_SCHEMAS, APP);

  it('is the same every time it is built', () => {
    expect(JSON.stringify(buildOpenApiDocument(ROUTE_DOCS, SHARED_SCHEMAS, APP))).toBe(
      JSON.stringify(document),
    );
  });

  it('reads as the document the API reference page parses', () => {
    const parsed = z.safeParse(openApiDocumentSchema, document);
    expect(parsed.error?.issues ?? []).toEqual([]);
    expect(parsed.data?.info.version).toBe(APP_VERSION);
    expect(parsed.data?.info.title).toBe('Northwind Docs API');
    expect(document.info.description).toMatch(/^Northwind Docs’s HTTP API: /u);
    expect(document.openapi).toMatch(/^3\.1\./u);
  });

  it('resolves every $ref to a component it publishes', () => {
    const names = new Set(Object.keys(document.components.schemas));
    const unresolved = refsIn(document).filter(
      (ref) =>
        ref !== '#/components/responses/Error' &&
        !names.has(ref.replace('#/components/schemas/', '')),
    );
    expect(unresolved).toEqual([]);
    expect(JSON.stringify(document)).not.toContain('$defs');
  });

  it('uses every tag', () => {
    expect(document.tags.map((tag) => tag.name)).toEqual(TAGS.map((tag) => tag.name));
  });
});

describe('mergeRouteDocs', () => {
  const doc: RouteDoc = { tag: 'System', summary: 'x', reply: noContent() };

  it('merges the parts and refuses a route documented in two', () => {
    expect([...mergeRouteDocs([{ 'GET /api/a': doc }, { 'GET /api/b': doc }]).keys()]).toEqual([
      'GET /api/a',
      'GET /api/b',
    ]);
    expect(() => mergeRouteDocs([{ 'GET /api/a': doc }, { 'GET /api/a': doc }])).toThrow(
      'The route registry documents GET /api/a twice',
    );
  });
});
