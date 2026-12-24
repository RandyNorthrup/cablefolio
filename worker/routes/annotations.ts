// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import * as z from 'zod/mini';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { idSchema, nodeTypeSchema } from '../../shared/schemas/common.ts';
import {
  relationshipInputSchema,
  relationshipNodeTypeSchema,
} from '../../shared/schemas/relationship.ts';
import { responsibilityInputSchema } from '../../shared/schemas/responsibility.ts';
import { searchQuerySchema } from '../../shared/schemas/search.ts';
import { tagInputSchema, tagPatchSchema } from '../../shared/schemas/tag.ts';
import { annotationIndex, locationCards } from '../db/annotations.ts';
import { provenanceOf } from '../db/imports.ts';
import {
  endpointCandidates,
  resolveEndpoint,
  type ResolvedEndpoint,
} from '../db/relationship-endpoints.ts';
import { addRelationship, listRelationships, removeRelationship } from '../db/relationships.ts';
import {
  clearResponsible,
  getResponsible,
  responsibleChoices,
  setResponsible,
} from '../db/responsibilities.ts';
import { addNodeTag, changeTagColor, listNodeTags, removeNodeTag } from '../db/tags.ts';
import { canReach, estateScope } from '../http/client-scope.ts';
import { conflict, invalid, notFound } from '../http/errors.ts';
import { parseJsonBody } from '../http/validate.ts';
import { logChange } from './history.ts';
import type { ImportRowKind } from '../../shared/schemas/import-batch.ts';
import type { AppEnv } from '../app-env.ts';
import type { Context } from 'hono';

export const annotationRoutes = new Hono<AppEnv>();
const PATH = '/annotations/:type/:id';

annotationRoutes.get('/annotations', async (c) =>
  c.json({ nodes: await annotationIndex(c.env.DB, estateScope(c)) }),
);
annotationRoutes.get('/location-cards', async (c) =>
  c.json({ locations: await locationCards(c.env.DB, estateScope(c)) }),
);

async function endpointFromParams(c: Context<AppEnv>): Promise<ResolvedEndpoint> {
  const type = z.parse(relationshipNodeTypeSchema, c.req.param('type'));
  const id = z.parse(idSchema, c.req.param('id'));
  const endpoint = await resolveEndpoint(c.env.DB, type, id);
  if (endpoint === null || !(await canReach(c, endpoint.clientId))) throw notFound('Record');
  return endpoint;
}

annotationRoutes.get(`${PATH}/tags`, async (c) => {
  const node = await endpointFromParams(c);
  return c.json({
    tags: await listNodeTags(c.env.DB, z.parse(nodeTypeSchema, node.type), node.id),
  });
});

annotationRoutes.post(`${PATH}/tags`, async (c) => {
  const node = await endpointFromParams(c);
  const type = z.parse(nodeTypeSchema, node.type);
  const input = await parseJsonBody(c, tagInputSchema);
  const tag = await addNodeTag(c.env.DB, node.clientId, type, node.id, input);
  await logChange(c, { action: 'updated', type, id: node.id, summary: `Tag added: ${tag.name}` });
  return c.json({ tag }, HTTP_STATUS.CREATED);
});

annotationRoutes.patch(`${PATH}/tags/:tagId`, async (c) => {
  const node = await endpointFromParams(c);
  const type = z.parse(nodeTypeSchema, node.type);
  const tagId = z.parse(idSchema, c.req.param('tagId'));
  const tags = await listNodeTags(c.env.DB, type, node.id);
  const existing = tags.find((tag) => tag.id === tagId);
  if (existing === undefined) throw notFound('Tag');
  const input = await parseJsonBody(c, tagPatchSchema);
  if (!(await changeTagColor(c.env.DB, node.clientId, tagId, input.color))) throw notFound('Tag');
  await logChange(c, {
    action: 'updated',
    type,
    id: node.id,
    summary: `Tag color changed: ${existing.name}`,
    fields: [{ label: 'Color', before: existing.color, after: input.color }],
  });
  return c.json({ tags: await listNodeTags(c.env.DB, type, node.id) });
});

annotationRoutes.delete(`${PATH}/tags/:tagId`, async (c) => {
  const node = await endpointFromParams(c);
  const type = z.parse(nodeTypeSchema, node.type);
  const tagId = z.parse(idSchema, c.req.param('tagId'));
  const tags = await listNodeTags(c.env.DB, type, node.id);
  const tag = tags.find((entry) => entry.id === tagId);
  if (tag === undefined || !(await removeNodeTag(c.env.DB, type, node.id, tagId)))
    throw notFound('Tag');
  await logChange(c, { action: 'updated', type, id: node.id, summary: `Tag removed: ${tag.name}` });
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});

annotationRoutes.get(`${PATH}/responsible`, async (c) => {
  const node = await endpointFromParams(c);
  return c.json({
    responsible: await getResponsible(c.env.DB, z.parse(nodeTypeSchema, node.type), node.id),
  });
});

annotationRoutes.get(`${PATH}/people`, async (c) => {
  const node = await endpointFromParams(c);
  z.parse(nodeTypeSchema, node.type);
  return c.json({
    people: await responsibleChoices(c.env.DB, node.clientId, c.get('user').clientScope !== null),
  });
});

annotationRoutes.put(`${PATH}/responsible`, async (c) => {
  const node = await endpointFromParams(c);
  const type = z.parse(nodeTypeSchema, node.type);
  const input = await parseJsonBody(c, responsibilityInputSchema);
  const choices = await responsibleChoices(
    c.env.DB,
    node.clientId,
    c.get('user').clientScope !== null,
  );
  const person = choices.find((entry) => entry.kind === input.kind && entry.id === input.id);
  if (person === undefined) throw notFound('Responsible person');
  const before = await getResponsible(c.env.DB, type, node.id);
  await setResponsible(c.env.DB, type, node.id, input);
  await logChange(c, {
    action: 'updated',
    type,
    id: node.id,
    summary: `Responsible: ${person.name}`,
    fields: [{ label: 'Responsible', before: before?.name ?? '', after: person.name }],
  });
  return c.json({ responsible: person });
});

annotationRoutes.delete(`${PATH}/responsible`, async (c) => {
  const node = await endpointFromParams(c);
  const type = z.parse(nodeTypeSchema, node.type);
  const before = await getResponsible(c.env.DB, type, node.id);
  await clearResponsible(c.env.DB, type, node.id);
  if (before !== null)
    await logChange(c, {
      action: 'updated',
      type,
      id: node.id,
      summary: 'Responsible person cleared',
      fields: [{ label: 'Responsible', before: before.name, after: '' }],
    });
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});

annotationRoutes.get(`${PATH}/candidates`, async (c) => {
  const node = await endpointFromParams(c);
  const query = z.parse(searchQuerySchema, c.req.query('q') ?? '');
  const chosen = c.req.query('clientId');
  const clientId = chosen === undefined ? node.clientId : z.parse(idSchema, chosen);
  if (!(await canReach(c, clientId))) throw notFound('Client');
  return c.json(await endpointCandidates(c.env.DB, clientId, query));
});

/** The queue's kind for each record an annotation route can name; null where no import makes one. */
const PROVENANCE_KINDS: Readonly<Record<ResolvedEndpoint['type'], ImportRowKind | null>> = {
  client: 'client',
  property: 'property',
  room: 'room',
  rack: 'rack',
  item: 'item',
  drop: 'drop',
  article: 'article',
  record: 'record',
  attachment: 'attachment',
  vault: 'vault',
  credential: null,
  access: null,
};

/**
 * The imports that made a record or propose to change it: the importer, the
 * file, the day it describes, and whether a person has decided.
 */
annotationRoutes.get(`${PATH}/provenance`, async (c) => {
  const node = await endpointFromParams(c);
  const kind = PROVENANCE_KINDS[node.type];
  const scoped = c.get('user').clientScope !== null;
  return c.json({
    provenance:
      kind === null
        ? []
        : await provenanceOf(c.env.DB, c.get('organizationId'), kind, node.id, scoped),
  });
});

annotationRoutes.get(`${PATH}/relationships`, async (c) => {
  const node = await endpointFromParams(c);
  return c.json({
    relationships: await listRelationships(c.env.DB, node.type, node.id, c.get('user').clientScope),
  });
});

annotationRoutes.post(`${PATH}/relationships`, async (c) => {
  const node = await endpointFromParams(c);
  const input = await parseJsonBody(c, relationshipInputSchema);
  if (input.toType === node.type && input.toId === node.id)
    throw invalid('A record cannot relate to itself');
  const other = await resolveEndpoint(c.env.DB, input.toType, input.toId);
  if (other === null || !(await canReach(c, other.clientId))) throw notFound('Related record');
  const existing = await listRelationships(c.env.DB, node.type, node.id, c.get('user').clientScope);
  if (
    existing.some(
      (entry) =>
        entry.direction === 'out' &&
        entry.other.type === input.toType &&
        entry.other.id === input.toId &&
        entry.kind === input.kind,
    )
  )
    throw conflict('This relationship already exists');
  const id = await addRelationship(c.env.DB, node.type, node.id, input);
  if (id === null) throw conflict('This relationship already exists');
  await logChange(c, {
    action: 'linked',
    type: node.owner.type,
    id: node.owner.id,
    alsoUnder: [...other.path.map((entry) => entry.id), other.owner.id],
    summary: 'Relationship added',
  });
  const relationships = await listRelationships(
    c.env.DB,
    node.type,
    node.id,
    c.get('user').clientScope,
  );
  const relationship = relationships.find((entry) => entry.id === id);
  if (relationship === undefined) throw new Error('Created relationship is missing');
  return c.json({ relationship }, HTTP_STATUS.CREATED);
});

annotationRoutes.delete(`${PATH}/relationships/:relationshipId`, async (c) => {
  const node = await endpointFromParams(c);
  const id = z.parse(idSchema, c.req.param('relationshipId'));
  const relationships = await listRelationships(
    c.env.DB,
    node.type,
    node.id,
    c.get('user').clientScope,
  );
  const relationship = relationships.find((entry) => entry.id === id);
  if (relationship === undefined || !(await removeRelationship(c.env.DB, node.type, node.id, id)))
    throw notFound('Relationship');
  await logChange(c, {
    action: 'unlinked',
    type: node.owner.type,
    id: node.owner.id,
    alsoUnder: [...relationship.other.path.map((entry) => entry.id), relationship.other.id],
    summary: 'Relationship removed',
  });
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});
