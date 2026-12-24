// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { PDF_RENDERS_PER_HOUR } from '../../../shared/constants.ts';
import {
  articleEnvelopeSchema,
  articleInputSchema,
  articleListSchema,
  articlePatchSchema,
  articleReviewedSchema,
  articleReviewInputSchema,
  articleReviewListSchema,
} from '../../../shared/schemas/article.ts';
import {
  contactEnvelopeSchema,
  contactInputSchema,
  contactListSchema,
  contactPatchSchema,
} from '../../../shared/schemas/contact.ts';
import {
  recordEnvelopeSchema,
  recordInputSchema,
  recordListSchema,
  recordPatchSchema,
} from '../../../shared/schemas/record.ts';
import {
  serviceEntryEnvelopeSchema,
  serviceEntryInputSchema,
  serviceEntryListSchema,
  serviceEntryPatchSchema,
} from '../../../shared/schemas/service-entry.ts';
import { MEDIA_TYPE } from '../constants.ts';
import { tOpenApi } from '../i18n.ts';
import {
  createBody,
  created,
  file,
  json,
  jsonBody,
  noContent,
  type RouteDocs,
} from '../route-doc.ts';

// worker/routes/contacts.ts, articles.ts, records.ts, and service-entries.ts, all mounted at /api.

export const knowledgeDocs: RouteDocs = {
  'GET /api/:kind{clients|properties}/:id/contacts': {
    tag: 'Contacts and knowledge',
    summary: tOpenApi('openapi.knowledge.list_a_client_s_or_a'),
    description: tOpenApi('openapi.knowledge.the_preferred_contact_first_then_the'),
    reply: json('ContactList', contactListSchema),
  },
  'POST /api/:kind{clients|properties}/:id/contacts': {
    tag: 'Contacts and knowledge',
    summary: tOpenApi('openapi.knowledge.add_a_contact_to_a_client'),
    description: tOpenApi('openapi.knowledge.marking_the_new_contact_preferred_clears'),
    body: createBody(contactInputSchema),
    reply: created('ContactEnvelope', contactEnvelopeSchema),
  },
  'PATCH /api/contacts/:id': {
    tag: 'Contacts and knowledge',
    summary: tOpenApi('openapi.knowledge.edit_a_contact'),
    description: tOpenApi('openapi.knowledge.any_of_its_fields_marking_it'),
    body: jsonBody(contactPatchSchema),
    reply: json('ContactEnvelope', contactEnvelopeSchema),
  },
  'DELETE /api/contacts/:id': {
    tag: 'Contacts and knowledge',
    summary: tOpenApi('openapi.knowledge.remove_a_contact'),
    description: tOpenApi('openapi.knowledge.recorded_in_the_node_s_history'),
    reply: noContent(),
  },
  'GET /api/:kind{clients|properties}/:id/articles': {
    tag: 'Contacts and knowledge',
    summary: tOpenApi('openapi.knowledge.list_a_client_s_or_a_2'),
    description: tOpenApi('openapi.knowledge.knowledge_base_article_summaries_everything_but'),
    reply: json('ArticleList', articleListSchema),
  },
  'POST /api/:kind{clients|properties}/:id/articles': {
    tag: 'Contacts and knowledge',
    summary: tOpenApi('openapi.knowledge.add_an_article_to_a_client'),
    description: tOpenApi('openapi.knowledge.a_title_a_markdown_body_and'),
    body: createBody(articleInputSchema),
    reply: created('ArticleEnvelope', articleEnvelopeSchema),
  },
  'GET /api/articles/:id': {
    tag: 'Contacts and knowledge',
    summary: tOpenApi('openapi.knowledge.get_an_article_body_included'),
    description: tOpenApi('openapi.knowledge.answers_an_etag_carrying_the_article'),
    reply: json('ArticleEnvelope', articleEnvelopeSchema),
  },
  'PATCH /api/articles/:id': {
    tag: 'Contacts and knowledge',
    summary: tOpenApi('openapi.knowledge.edit_an_article'),
    description: tOpenApi('openapi.knowledge.the_title_the_body_or_the'),
    body: jsonBody(articlePatchSchema),
    reply: json('ArticleEnvelope', articleEnvelopeSchema),
  },
  'DELETE /api/articles/:id': {
    tag: 'Contacts and knowledge',
    summary: tOpenApi('openapi.knowledge.remove_an_article'),
    description: tOpenApi('openapi.knowledge.recorded_in_the_node_s_history_2'),
    reply: noContent(),
  },
  'GET /api/articles/:id/pdf': {
    tag: 'Contacts and knowledge',
    summary: tOpenApi('openapi.knowledge.download_an_article_as_a_pdf'),
    description: `Rendered from its Markdown by the report’s PDF renderer and answered as an attachment. Answers 503 \`pdf_unavailable\` where PDF rendering is off (an HTML message page to a client that asks for \`text/html\`, the JSON error otherwise), and 429 past ${String(PDF_RENDERS_PER_HOUR)} PDFs an hour per account.`,
    reply: file(MEDIA_TYPE.pdf, 'The article as a PDF'),
  },
  'GET /api/properties/:id/records': {
    tag: 'Contacts and knowledge',
    summary: tOpenApi('openapi.knowledge.list_a_property_s_records'),
    description: tOpenApi('openapi.knowledge.the_expiring_records_certificates_domains_licenses'),
    reply: json('RecordList', recordListSchema),
  },
  'POST /api/properties/:id/records': {
    tag: 'Contacts and knowledge',
    summary: tOpenApi('openapi.knowledge.add_a_record_to_a_property'),
    description: tOpenApi('openapi.knowledge.recorded_in_the_property_s_history'),
    body: createBody(recordInputSchema),
    reply: created('RecordEnvelope', recordEnvelopeSchema),
  },
  'GET /api/clients/:id/records': {
    tag: 'Contacts and knowledge',
    summary: tOpenApi('openapi.knowledge.list_a_client_s_records'),
    description: tOpenApi('openapi.knowledge.the_client_level_expiring_records_certificates'),
    reply: json('RecordList', recordListSchema),
  },
  'POST /api/clients/:id/records': {
    tag: 'Contacts and knowledge',
    summary: tOpenApi('openapi.knowledge.add_a_record_to_a_client'),
    description: tOpenApi('openapi.knowledge.recorded_in_the_client_s_history'),
    body: createBody(recordInputSchema),
    reply: created('RecordEnvelope', recordEnvelopeSchema),
  },
  'GET /api/records/:id': {
    tag: 'Contacts and knowledge',
    summary: tOpenApi('openapi.knowledge.get_a_record'),
    description: tOpenApi('openapi.knowledge.answers_an_etag_carrying_the_record'),
    reply: json('RecordEnvelope', recordEnvelopeSchema),
  },
  'PATCH /api/records/:id': {
    tag: 'Contacts and knowledge',
    summary: tOpenApi('openapi.knowledge.edit_a_record'),
    description: tOpenApi('openapi.knowledge.any_of_its_fields_recorded_field'),
    body: jsonBody(recordPatchSchema),
    reply: json('RecordEnvelope', recordEnvelopeSchema),
  },
  'DELETE /api/records/:id': {
    tag: 'Contacts and knowledge',
    summary: tOpenApi('openapi.knowledge.remove_a_record'),
    description: tOpenApi('openapi.knowledge.recorded_in_the_history_of_its'),
    reply: noContent(),
  },
  'GET /api/items/:id/service': {
    tag: 'Contacts and knowledge',
    summary: tOpenApi('openapi.knowledge.list_a_device_s_service_history'),
    description: tOpenApi('openapi.knowledge.visits_inspections_repairs_and_deficiencies_found'),
    reply: json('ServiceEntryList', serviceEntryListSchema),
  },
  'POST /api/items/:id/service': {
    tag: 'Contacts and knowledge',
    summary: tOpenApi('openapi.knowledge.add_a_service_entry_to_a'),
    description: tOpenApi('openapi.knowledge.the_entry_records_who_added_it'),
    body: createBody(serviceEntryInputSchema),
    reply: created('ServiceEntryEnvelope', serviceEntryEnvelopeSchema),
  },
  'GET /api/service/:id': {
    tag: 'Contacts and knowledge',
    summary: tOpenApi('openapi.knowledge.get_a_service_entry'),
    description: tOpenApi('openapi.knowledge.answers_an_etag_carrying_the_entry'),
    reply: json('ServiceEntryEnvelope', serviceEntryEnvelopeSchema),
  },
  'PATCH /api/service/:id': {
    tag: 'Contacts and knowledge',
    summary: tOpenApi('openapi.knowledge.edit_a_service_entry'),
    description: tOpenApi('openapi.knowledge.any_of_its_fields_closing_an'),
    body: jsonBody(serviceEntryPatchSchema),
    reply: json('ServiceEntryEnvelope', serviceEntryEnvelopeSchema),
  },
  'DELETE /api/service/:id': {
    tag: 'Contacts and knowledge',
    summary: tOpenApi('openapi.knowledge.remove_a_service_entry'),
    description: tOpenApi('openapi.knowledge.recorded_in_the_device_s_history'),
    reply: noContent(),
  },
  'GET /api/articles/:id/reviews': {
    tag: 'Contacts and knowledge',
    summary: tOpenApi('openapi.knowledge.list_an_article_s_reviews'),
    description: tOpenApi('openapi.knowledge.newest_first_who_marked_it_reviewed'),
    reply: json('ArticleReviewList', articleReviewListSchema),
  },
  'POST /api/articles/:id/reviews': {
    tag: 'Contacts and knowledge',
    summary: tOpenApi('openapi.knowledge.mark_an_article_reviewed'),
    description: tOpenApi('openapi.knowledge.records_the_review_and_sets_the'),
    body: jsonBody(articleReviewInputSchema),
    reply: created('ArticleReviewed', articleReviewedSchema),
  },
};
