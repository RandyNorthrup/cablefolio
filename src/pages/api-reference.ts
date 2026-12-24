// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  COMPONENT_SCHEMA_REF_PREFIX,
  type JsonSchemaNode,
  OPENAPI_METHODS,
  type OpenApiDocument,
  type OpenApiMethod,
  type OpenApiOperation,
} from '../../shared/schemas/openapi.ts';

// What the API reference page reads out of the OpenAPI document: operations
// grouped under their tags and narrowed by the filter box, and each JSON Schema
// node said in words — its type, its fields, the values it allows — with every
// `$ref` followed into `components.schemas`.

/** Said of a `$ref` the document does not resolve; the Worker's tests keep this from happening. */
const MISSING_COMPONENT = 'Not described in this document';

export interface ReferenceOperation {
  readonly method: OpenApiMethod;
  readonly path: string;
  readonly operation: OpenApiOperation;
}

export interface ReferenceGroup {
  readonly name: string;
  readonly description: string | undefined;
  readonly operations: readonly ReferenceOperation[];
}

/** Every operation under its first tag, the groups in the document's tag order. */
export function groupOperations(document: OpenApiDocument): ReferenceGroup[] {
  const byTag = new Map<string, ReferenceOperation[]>(document.tags.map((tag) => [tag.name, []]));
  for (const [path, item] of Object.entries(document.paths)) {
    for (const method of OPENAPI_METHODS) {
      const operation = item[method];
      const [tag] = operation?.tags ?? [];
      if (operation === undefined || tag === undefined) {
        continue;
      }
      const list = byTag.get(tag) ?? [];
      list.push({ method, path, operation });
      byTag.set(tag, list);
    }
  }
  const descriptions = new Map(document.tags.map((tag) => [tag.name, tag.description]));
  return [...byTag]
    .filter(([, operations]) => operations.length > 0)
    .map(([name, operations]) => ({ name, description: descriptions.get(name), operations }));
}

/**
 * The groups with only the operations the filter matches: every word typed
 * must appear in the method, the path, the summary, or the group's name.
 */
export function filterGroups(groups: readonly ReferenceGroup[], filter: string): ReferenceGroup[] {
  const words = filter.toLowerCase().split(/\s+/u).filter(Boolean);
  return groups
    .map((group) => ({
      ...group,
      operations: group.operations.filter(({ method, path, operation }) => {
        const text = `${method} ${path} ${operation.summary} ${group.name}`.toLowerCase();
        return words.every((word) => text.includes(word));
      }),
    }))
    .filter((group) => group.operations.length > 0);
}

export function operationCount(groups: readonly ReferenceGroup[]): number {
  return groups.reduce((sum, group) => sum + group.operations.length, 0);
}

/** A schema with its `$ref` followed, and the component's name when it had one. */
export interface Resolved {
  readonly name: string | undefined;
  readonly node: JsonSchemaNode;
}

export type Components = Readonly<Record<string, JsonSchemaNode>>;

export function resolve(node: JsonSchemaNode, components: Components): Resolved {
  if (node.$ref?.startsWith(COMPONENT_SCHEMA_REF_PREFIX) !== true) {
    return { name: undefined, node };
  }
  const name = node.$ref.slice(COMPONENT_SCHEMA_REF_PREFIX.length);
  return { name, node: components[name] ?? { description: MISSING_COMPONENT } };
}

/** The non-null branches of a nullable union, and whether null was one of them. */
function withoutNull(branches: readonly JsonSchemaNode[]): {
  readonly rest: readonly JsonSchemaNode[];
  readonly nullable: boolean;
} {
  const rest = branches.filter((branch) => branch.type !== 'null');
  return { rest, nullable: rest.length < branches.length };
}

/** A schema's type in a few words: `string (uuid)`, `array of Item`, `Client or null`. */
export function typeLabel(node: JsonSchemaNode, components: Components): string {
  if (node.$ref !== undefined) {
    return resolve(node, components).name ?? 'object';
  }
  const branches = node.anyOf ?? node.oneOf;
  if (branches !== undefined) {
    const { rest, nullable } = withoutNull(branches);
    const label = rest.map((branch) => typeLabel(branch, components)).join(' or ');
    return nullable ? `${label} or null` : label;
  }
  if (node.const !== undefined) {
    return node.const === null ? 'null' : typeof node.const;
  }
  if (Array.isArray(node.type)) {
    return node.type.join(' or ');
  }
  if (node.type === 'array') {
    return node.items === undefined ? 'array' : `array of ${typeLabel(node.items, components)}`;
  }
  if (typeof node.type === 'string') {
    return node.format === undefined ? node.type : `${node.type} (${node.format})`;
  }
  return 'any';
}

export interface Field {
  readonly name: string;
  readonly schema: JsonSchemaNode;
  readonly required: boolean;
}

/** An object schema's fields, in the order the schema lists them. */
export function fieldsOf(node: JsonSchemaNode): Field[] {
  const required = new Set(node.required);
  return Object.entries(node.properties ?? {}).map(([name, schema]) => ({
    name,
    schema,
    required: required.has(name),
  }));
}

/**
 * The object a field's value is, when it has fields of its own to show: the
 * object itself, an array's item, or the one non-null branch of a nullable.
 */
export function nestedObject(node: JsonSchemaNode, components: Components): Resolved | null {
  const resolved = resolve(node, components);
  const { node: target } = resolved;
  if (target.properties !== undefined) {
    return resolved;
  }
  if (target.items !== undefined) {
    return nestedObject(target.items, components);
  }
  const branches = target.anyOf ?? target.oneOf;
  const [only, ...others] = branches === undefined ? [] : withoutNull(branches).rest;
  return only !== undefined && others.length === 0 ? nestedObject(only, components) : null;
}

function shown(value: unknown): string {
  return typeof value === 'string' ? value : JSON.stringify(value);
}

/**
 * The values a field allows, when it allows only some: an enum's values, a
 * constant, or those of a union whose every branch is one of these.
 */
export function allowedValues(node: JsonSchemaNode, components: Components): string[] {
  const { node: target } = resolve(node, components);
  if (target.enum !== undefined) {
    return target.enum.map((value) => shown(value));
  }
  if (target.const !== undefined) {
    return [shown(target.const)];
  }
  const branches = target.anyOf ?? target.oneOf;
  if (branches === undefined) {
    return [];
  }
  const values = withoutNull(branches).rest.map((branch) => allowedValues(branch, components));
  return values.every((list) => list.length > 0) ? values.flat() : [];
}
