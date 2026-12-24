// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import {
  allowedValues,
  fieldsOf,
  filterGroups,
  groupOperations,
  nestedObject,
  operationCount,
  resolve,
  typeLabel,
} from './api-reference.ts';
import type { OpenApiDocument, OpenApiOperation } from '../../shared/schemas/openapi.ts';

// How the API reference page reads the OpenAPI document: grouping, filtering,
// and saying a JSON Schema node in words.

const components = {
  Client: {
    type: 'object',
    properties: { name: { type: 'string' }, kind: { enum: ['office', 'home'] } },
    required: ['name'],
  },
  Status: { enum: ['open', 'closed'] },
};

function operation(tag: string, summary: string): OpenApiOperation {
  return { tags: [tag], summary, responses: { '204': { description: 'Done' } } };
}

const document: OpenApiDocument = {
  openapi: '3.1.0',
  info: { title: 'API', version: '1.0.0' },
  tags: [{ name: 'Clients', description: 'Companies' }, { name: 'Empty' }, { name: 'Devices' }],
  paths: {
    '/api/items/{id}': { delete: operation('Devices', 'Delete a device') },
    '/api/clients': {
      get: operation('Clients', 'List clients'),
      post: operation('Clients', 'Create a client'),
    },
    '/api/odd': { get: operation('Unlisted', 'An operation under a tag the list lacks') },
  },
  components: { schemas: components, responses: {} },
};

describe('groupOperations', () => {
  it('groups operations under their tag in the document’s order, dropping empty groups', () => {
    const groups = groupOperations(document);
    expect(groups.map((group) => group.name)).toEqual(['Clients', 'Devices', 'Unlisted']);
    expect(groups[0]?.description).toBe('Companies');
    expect(groups[2]?.description).toBeUndefined();
    expect(groups[0]?.operations.map(({ method, path }) => `${method} ${path}`)).toEqual([
      'get /api/clients',
      'post /api/clients',
    ]);
    expect(operationCount(groups)).toBe(4);
  });
});

describe('filterGroups', () => {
  const groups = groupOperations(document);

  it('keeps an operation only when every word is in its method, path, summary, or group', () => {
    const names = (filter: string) =>
      filterGroups(groups, filter).flatMap((group) =>
        group.operations.map((entry) => entry.operation.summary),
      );
    expect(names('POST client')).toEqual(['Create a client']);
    expect(names('devices')).toEqual(['Delete a device']);
    expect(names('  ')).toHaveLength(4);
    expect(names('post device')).toEqual([]);
    expect(filterGroups(groups, 'post device')).toEqual([]);
  });
});

describe('typeLabel', () => {
  it('says a schema’s type in words', () => {
    expect(typeLabel({ $ref: '#/components/schemas/Client' }, components)).toBe('Client');
    expect(typeLabel({ $ref: 'https://elsewhere.example/x' }, components)).toBe('object');
    expect(typeLabel({ type: 'string', format: 'uuid' }, components)).toBe('string (uuid)');
    expect(typeLabel({ type: 'integer' }, components)).toBe('integer');
    expect(typeLabel({ type: ['string', 'null'] }, components)).toBe('string or null');
    expect(typeLabel({ type: 'array' }, components)).toBe('array');
    expect(
      typeLabel({ type: 'array', items: { $ref: '#/components/schemas/Client' } }, components),
    ).toBe('array of Client');
    expect(typeLabel({ anyOf: [{ type: 'number' }, { type: 'null' }] }, components)).toBe(
      'number or null',
    );
    expect(typeLabel({ oneOf: [{ type: 'number' }, { type: 'boolean' }] }, components)).toBe(
      'number or boolean',
    );
    expect(typeLabel({ const: 'yes' }, components)).toBe('string');
    expect(typeLabel({ const: null }, components)).toBe('null');
    expect(typeLabel({}, components)).toBe('any');
  });
});

describe('resolve', () => {
  it('follows a component $ref, and says so when the document lacks the component', () => {
    expect(resolve({ $ref: '#/components/schemas/Client' }, components)).toEqual({
      name: 'Client',
      node: components.Client,
    });
    expect(resolve({ $ref: '#/components/schemas/Gone' }, components)).toEqual({
      name: 'Gone',
      node: { description: 'Not described in this document' },
    });
    expect(resolve({ type: 'string' }, components)).toEqual({
      name: undefined,
      node: { type: 'string' },
    });
  });
});

describe('fieldsOf and nestedObject', () => {
  it('lists an object’s fields with which are required', () => {
    expect(fieldsOf(components.Client)).toEqual([
      { name: 'name', schema: { type: 'string' }, required: true },
      { name: 'kind', schema: { enum: ['office', 'home'] }, required: false },
    ]);
    expect(fieldsOf({ type: 'string' })).toEqual([]);
  });

  it('finds the record a field holds through refs, arrays, and a nullable', () => {
    const client = { $ref: '#/components/schemas/Client' };
    expect(nestedObject(client, components)?.name).toBe('Client');
    expect(nestedObject({ type: 'array', items: client }, components)?.name).toBe('Client');
    expect(nestedObject({ anyOf: [client, { type: 'null' }] }, components)?.name).toBe('Client');
    expect(nestedObject({ anyOf: [client, { type: 'string' }] }, components)).toBeNull();
    expect(nestedObject({ type: 'string' }, components)).toBeNull();
  });
});

describe('allowedValues', () => {
  it('lists an enum’s values, a constant, or a union made only of them', () => {
    expect(allowedValues({ $ref: '#/components/schemas/Status' }, components)).toEqual([
      'open',
      'closed',
    ]);
    expect(allowedValues({ enum: [1, true] }, components)).toEqual(['1', 'true']);
    expect(allowedValues({ const: 'yes' }, components)).toEqual(['yes']);
    expect(
      allowedValues({ anyOf: [{ const: 'a' }, { enum: ['b'] }, { type: 'null' }] }, components),
    ).toEqual(['a', 'b']);
    expect(allowedValues({ anyOf: [{ const: 'a' }, { type: 'string' }] }, components)).toEqual([]);
    expect(allowedValues({ type: 'string' }, components)).toEqual([]);
  });
});
