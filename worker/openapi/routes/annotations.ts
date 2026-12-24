// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { CROSS_NODE_LIST_LIMIT, HISTORY_PAGE_SIZE } from '../../../shared/constants.ts';
import { LOG_FILTER_PARAM } from '../../../shared/log-filters.ts';
import { annotationIndexSchema, locationCardsSchema } from '../../../shared/schemas/annotations.ts';
import { idSchema } from '../../../shared/schemas/common.ts';
import { historySchema } from '../../../shared/schemas/history.ts';
import { importProvenanceListSchema } from '../../../shared/schemas/import-batch.ts';
import { nfcTagEnvelopeSchema, nfcTagInputSchema } from '../../../shared/schemas/nfc-tag.ts';
import {
  nodeFlagsSchema,
  noteEnvelopeSchema,
  noteInputSchema,
  noteListSchema,
  notePatchSchema,
} from '../../../shared/schemas/note.ts';
import {
  relationshipCandidatesSchema,
  relationshipInputSchema,
  relationshipListSchema,
  relationshipViewEnvelopeSchema,
} from '../../../shared/schemas/relationship.ts';
import {
  responsibilityInputSchema,
  responsibilitySchema,
  responsibleChoicesSchema,
} from '../../../shared/schemas/responsibility.ts';
import { searchQuerySchema } from '../../../shared/schemas/search.ts';
import {
  nodeTagsSchema,
  tagEnvelopeSchema,
  tagInputSchema,
  tagPatchSchema,
} from '../../../shared/schemas/tag.ts';
import { tOpenApi } from '../i18n.ts';
import { createBody, created, json, jsonBody, noContent, type RouteDocs } from '../route-doc.ts';

// worker/routes/annotations.ts, worker/routes/history.ts and worker/routes/notes.ts, all mounted at /api.

/** What `:type` may name on the tag and responsible-person routes. */
const NODE_KINDS = 'a client, property, room, rack, device, or cable run';

/** What `:type` may name on the relationship routes: any node, or a record beside one. */
const RELATIONSHIP_KINDS =
  'a client, property, room, rack, device, or cable run, or an article, record, file, credential, vault entry, or access entry';

/** The optional filters both change-history routes read (`readLogFilters`). */
const logFilterQuery = z.object({
  [LOG_FILTER_PARAM.from]: z.optional(
    z.string().check(z.describe('Inclusive first day, `YYYY-MM-DD`')),
  ),
  [LOG_FILTER_PARAM.to]: z.optional(
    z.string().check(z.describe('Inclusive last day, `YYYY-MM-DD`')),
  ),
  [LOG_FILTER_PARAM.action]: z.optional(
    z.string().check(z.describe('Only changes with exactly this action, such as `updated`')),
  ),
  [LOG_FILTER_PARAM.nodeType]: z.optional(
    z.string().check(z.describe('Only changes to this kind of node, such as `rack`')),
  ),
  [LOG_FILTER_PARAM.user]: z.optional(
    z.string().check(z.describe('Only changes by accounts whose username contains this, any case')),
  ),
});

/** How a page of the change history reads, for both history routes. */
const HISTORY_PAGE = `Newest first, ${String(HISTORY_PAGE_SIZE)} to a page; \`truncated\` says older changes exist. Each change names who, when, the action, a one-line summary, the fields it changed, and the node’s path. With no filter set, the list is unfiltered.`;

export const annotationDocs: RouteDocs = {
  'GET /api/annotations': {
    tag: 'Notes and annotations',
    summary: tOpenApi('openapi.annotations.list_the_tags_and_responsible_person'),
    description: tOpenApi('openapi.annotations.every_node_the_account_can_reach'),
    reply: json('AnnotationIndex', annotationIndexSchema),
  },
  'GET /api/location-cards': {
    tag: 'Notes and annotations',
    summary: tOpenApi('openapi.annotations.list_the_location_cards_of_clients'),
    description: tOpenApi('openapi.annotations.each_client_and_property_the_account'),
    reply: json('LocationCards', locationCardsSchema),
  },
  'GET /api/annotations/:type/:id/tags': {
    tag: 'Notes and annotations',
    summary: tOpenApi('openapi.annotations.list_a_node_s_tags'),
    description: `\`:type\` names ${NODE_KINDS}. Tags come in name order.`,
    reply: json('NodeTags', nodeTagsSchema),
  },
  'POST /api/annotations/:type/:id/tags': {
    tag: 'Notes and annotations',
    summary: tOpenApi('openapi.annotations.put_a_tag_on_a_node'),
    description: `\`:type\` names ${NODE_KINDS}. Tags are shared within a client: a name the client already uses (whatever the case) puts that tag on the node and keeps its color; a new name makes a tag with the color given. Recorded in the node’s history.`,
    body: jsonBody(tagInputSchema),
    reply: created('TagEnvelope', tagEnvelopeSchema),
  },
  'PATCH /api/annotations/:type/:id/tags/:tagId': {
    tag: 'Notes and annotations',
    summary: tOpenApi('openapi.annotations.change_a_tag_s_color'),
    description: tOpenApi('openapi.annotations.the_tag_must_be_on_this'),
    body: jsonBody(tagPatchSchema),
    reply: json('NodeTags', nodeTagsSchema),
  },
  'DELETE /api/annotations/:type/:id/tags/:tagId': {
    tag: 'Notes and annotations',
    summary: tOpenApi('openapi.annotations.take_a_tag_off_a_node'),
    description: tOpenApi('openapi.annotations.the_tag_itself_stays_on_any'),
    reply: noContent(),
  },
  'GET /api/annotations/:type/:id/responsible': {
    tag: 'Notes and annotations',
    summary: tOpenApi('openapi.annotations.get_who_is_responsible_for_a'),
    description: `\`:type\` names ${NODE_KINDS}. \`responsible\` is a contact or an account, or null when nobody is set.`,
    reply: json('Responsibility', responsibilitySchema),
  },
  'GET /api/annotations/:type/:id/people': {
    tag: 'Notes and annotations',
    summary: tOpenApi('openapi.annotations.list_who_can_be_made_responsible'),
    description: tOpenApi('openapi.annotations.the_contacts_of_the_node_s'),
    reply: json('ResponsibleChoices', responsibleChoicesSchema),
  },
  'PUT /api/annotations/:type/:id/responsible': {
    tag: 'Notes and annotations',
    summary: tOpenApi('openapi.annotations.set_who_is_responsible_for_a'),
    description: tOpenApi('openapi.annotations.the_person_must_be_one_of'),
    body: jsonBody(responsibilityInputSchema),
    reply: json('Responsibility', responsibilitySchema),
  },
  'DELETE /api/annotations/:type/:id/responsible': {
    tag: 'Notes and annotations',
    summary: tOpenApi('openapi.annotations.clear_who_is_responsible_for_a'),
    description: tOpenApi('openapi.annotations.answers_204_whether_or_not_anyone'),
    reply: noContent(),
  },
  'GET /api/annotations/:type/:id/candidates': {
    tag: 'Notes and annotations',
    summary: tOpenApi('openapi.annotations.search_for_records_a_node_can'),
    description: `\`:type\` names ${RELATIONSHIP_KINDS}. Matches records of the node’s own client, or of the client \`clientId\` names, by name; at most ${String(CROSS_NODE_LIST_LIMIT)}, with \`truncated\` when there are more. A credential is offered by its label only.`,
    query: z.object({
      q: searchQuerySchema.check(z.describe('Part of the name to look for')),
      clientId: z.optional(
        idSchema.check(z.describe('Search another client the account can reach instead')),
      ),
    }),
    reply: json('RelationshipCandidates', relationshipCandidatesSchema),
  },
  'GET /api/annotations/:type/:id/provenance': {
    tag: 'Notes and annotations',
    summary: tOpenApi('openapi.annotations.list_the_imports_behind_a_record'),
    description: `\`:type\` names ${RELATIONSHIP_KINDS}. Each import that made this record or proposes to change it, newest first: the importer, the file, the day the export describes, and whether a person has accepted or rejected it. A device credential or access code is never imported, so its list is empty.`,
    reply: json('ImportProvenanceList', importProvenanceListSchema),
  },
  'GET /api/annotations/:type/:id/relationships': {
    tag: 'Notes and annotations',
    summary: tOpenApi('openapi.annotations.list_a_node_s_relationships'),
    description: `\`:type\` names ${RELATIONSHIP_KINDS}. Both directions: the links from this record, then the links to it, each reading from this end (“depends on”, “depended on by”) with the far record’s name, link, and path.`,
    reply: json('RelationshipList', relationshipListSchema),
  },
  'POST /api/annotations/:type/:id/relationships': {
    tag: 'Notes and annotations',
    summary: tOpenApi('openapi.annotations.relate_a_node_to_another_record'),
    description: tOpenApi('openapi.annotations.a_typed_link_from_this_record'),
    body: jsonBody(relationshipInputSchema),
    reply: created('RelationshipViewEnvelope', relationshipViewEnvelopeSchema),
  },
  'DELETE /api/annotations/:type/:id/relationships/:relationshipId': {
    tag: 'Notes and annotations',
    summary: tOpenApi('openapi.annotations.remove_a_relationship'),
    description: tOpenApi('openapi.annotations.from_either_end_of_the_link'),
    reply: noContent(),
  },
  'GET /api/history': {
    tag: 'Notes and annotations',
    summary: tOpenApi('openapi.annotations.list_the_newest_changes_anywhere'),
    description: `${HISTORY_PAGE} An account limited to one client sees every change under that client.`,
    query: logFilterQuery,
    reply: json('History', historySchema),
  },
  'GET /api/:kind{clients|properties|rooms|racks|items|drops}/:id/history': {
    tag: 'Notes and annotations',
    summary: tOpenApi('openapi.annotations.list_the_newest_changes_at_and'),
    description: HISTORY_PAGE,
    query: logFilterQuery,
    reply: json('History', historySchema),
  },
  'POST /api/:kind{properties|rooms|racks|items|drops}/:id/nfc-tags': {
    tag: 'Notes and annotations',
    summary: tOpenApi('openapi.annotations.record_an_nfc_tag_written_or'),
    description: tOpenApi('openapi.annotations.a_tag_written_to_open_this'),
    body: jsonBody(nfcTagInputSchema),
    reply: created('NfcTagEnvelope', nfcTagEnvelopeSchema),
  },
  'GET /api/:kind{clients|properties|rooms|racks|items|drops}/:id/notes': {
    tag: 'Notes and annotations',
    summary: tOpenApi('openapi.annotations.list_a_node_s_notes'),
    description: tOpenApi('openapi.annotations.newest_first_who_wrote_each_when'),
    reply: json('NoteList', noteListSchema),
  },
  'POST /api/:kind{clients|properties|rooms|racks|items|drops}/:id/notes': {
    tag: 'Notes and annotations',
    summary: tOpenApi('openapi.annotations.add_a_note_to_a_node'),
    description: tOpenApi('openapi.annotations.a_note_s_words_never_change'),
    body: createBody(noteInputSchema),
    reply: created('NoteEnvelope', noteEnvelopeSchema),
  },
  'PATCH /api/notes/:id': {
    tag: 'Notes and annotations',
    summary: tOpenApi('openapi.annotations.change_a_note_s_level_or'),
    description: tOpenApi('openapi.annotations.only_the_level_and_the_pin'),
    body: jsonBody(notePatchSchema),
    reply: json('NoteEnvelope', noteEnvelopeSchema),
  },
  'GET /api/:kind{clients|properties|rooms|racks|items|drops}/:id/flags': {
    tag: 'Notes and annotations',
    summary: tOpenApi('openapi.annotations.get_the_flags_over_a_node'),
    description: tOpenApi('openapi.annotations.the_pinned_notes_on_the_node'),
    reply: json('NodeFlags', nodeFlagsSchema),
  },
  'DELETE /api/notes/:id': {
    tag: 'Notes and annotations',
    summary: tOpenApi('openapi.annotations.remove_a_note'),
    description: tOpenApi('openapi.annotations.the_note_s_author_or_an'),
    reply: noContent(),
  },
};
