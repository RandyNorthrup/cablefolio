// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { completenessEnvelopeSchema } from '../../../shared/completeness.ts';
import {
  AUDIT_STAMP_MAX_AGE_DAYS,
  BYTES_PER_KIBIBYTE,
  PHOTO_CONTENT_TYPES,
  PHOTO_UPLOADS_PER_HOUR,
  SIGNATURE_MAX_BYTES,
} from '../../../shared/constants.ts';
import {
  auditEnvelopeSchema,
  auditNodeEnvelopeSchema,
  auditStartSchema,
  auditStateSchema,
  auditVerifySchema,
} from '../../../shared/schemas/audit-walk.ts';
import {
  checklistDetailSchema,
  checklistEnvelopeSchema,
  checklistInputSchema,
  checklistItemEnvelopeSchema,
  checklistItemInputSchema,
  checklistItemPatchSchema,
  checklistListSchema,
  checklistPatchSchema,
  checklistTemplateEnvelopeSchema,
  checklistTemplateInputSchema,
  checklistTemplateListSchema,
  checklistTemplatePatchSchema,
} from '../../../shared/schemas/checklist.ts';
import {
  serviceRequestEnvelopeSchema,
  serviceRequestInputSchema,
  serviceRequestListSchema,
  serviceRequestPatchSchema,
} from '../../../shared/schemas/service-request.ts';
import {
  reopenInputSchema,
  SIGNOFF_FORM_FIELDS,
  signoffEnvelopeSchema,
} from '../../../shared/schemas/signoff.ts';
import { workOrderFromTemplateInputSchema } from '../../../shared/schemas/starter.ts';
import {
  workOrderCompleteInputSchema,
  workOrderCompletionSchema,
  workOrderDetailSchema,
  workOrderEnvelopeSchema,
  workOrderInputSchema,
  workOrderLineEnvelopeSchema,
  workOrderLineInputSchema,
  workOrderLinePatchSchema,
  workOrderListSchema,
  workOrderPatchSchema,
} from '../../../shared/schemas/work-order.ts';
import { tOpenApi } from '../i18n.ts';
import {
  createBody,
  created,
  file,
  fileField,
  formBody,
  json,
  jsonBody,
  noContent,
  type RouteDocs,
  textField,
} from '../route-doc.ts';

// worker/routes/{checklist-templates,checklists,completeness,work-orders,signoffs,service-requests,audit-walk}.ts, all mounted at /api.

/** What every write to a signed checklist or work order meets (`assertUnsigned`). */
const SIGNED_LOCK =
  'Refused (409) while a customer sign-off stands, until an admin or the owner re-opens it.';

/** Who may change the account’s checklist templates. */
const TEMPLATE_MANAGERS =
  'Admin or owner only, and refused to an account limited to one client: the templates are the whole account’s.';

/** The parts of a sign-off upload, the same on a checklist and a work order. */
const SIGNOFF_FORM = formBody({
  [SIGNOFF_FORM_FIELDS.signerName]: textField('The name of whoever is signing', true),
  [SIGNOFF_FORM_FIELDS.signerRole]: textField(
    'What they sign as, such as “Site manager”; may be blank',
  ),
  [SIGNOFF_FORM_FIELDS.method]: textField(
    '`drawn` (a signature drawn on the pad, sent as `file`) or `typed` (their name typed, with no file)',
    true,
  ),
  [SIGNOFF_FORM_FIELDS.file]: fileField(
    `The drawn signature: a JPEG, PNG, or WebP image of at most ${String(SIGNATURE_MAX_BYTES / BYTES_PER_KIBIBYTE)} KB. Required when \`method\` is \`drawn\`; refused when it is \`typed\`.`,
    false,
  ),
});

/** What signing does, for both sign-off routes. */
function signoffDescription(what: string, parts: string): string {
  return `A customer signs the ${what} off, by drawing or by typing their name. From then on the ${what} is locked: every edit of it and its ${parts} is refused (409) until an admin or the owner re-opens it. Refused (409) when it is already signed off. Each sign-off counts against the account’s ${String(PHOTO_UPLOADS_PER_HOUR)} photo and signature uploads an hour. Recorded in the property’s history.`;
}

/** When a queued start or stamp may say it happened (`momentOf`). */
const AT_RULE = `A moment in the future is taken as now; one more than ${String(AUDIT_STAMP_MAX_AGE_DAYS)} days ago is refused.`;

export const checklistDocs: RouteDocs = {
  'GET /api/checklist-templates': {
    tag: 'Checklists and work orders',
    summary: tOpenApi('openapi.checklists.list_the_checklist_templates'),
    description: tOpenApi('openapi.checklists.the_account_s_templates_in_the'),
    reply: json('ChecklistTemplateList', checklistTemplateListSchema),
  },
  'GET /api/checklist-templates/:id': {
    tag: 'Checklists and work orders',
    summary: tOpenApi('openapi.checklists.get_a_checklist_template'),
    description: tOpenApi('openapi.checklists.answers_an_etag_carrying_the_template'),
    reply: json('ChecklistTemplateEnvelope', checklistTemplateEnvelopeSchema),
  },
  'POST /api/checklist-templates': {
    tag: 'Checklists and work orders',
    summary: tOpenApi('openapi.checklists.create_a_checklist_template'),
    description: `${TEMPLATE_MANAGERS} A name another template has is refused (409). Recorded in the audit log.`,
    body: createBody(checklistTemplateInputSchema),
    reply: created('ChecklistTemplateEnvelope', checklistTemplateEnvelopeSchema),
  },
  'PATCH /api/checklist-templates/:id': {
    tag: 'Checklists and work orders',
    summary: tOpenApi('openapi.checklists.edit_a_checklist_template'),
    description: `${TEMPLATE_MANAGERS} A checklist copies its steps when it is made, so a change here never reaches a list that already exists. A name another template has is refused (409). Recorded in the audit log.`,
    body: jsonBody(checklistTemplatePatchSchema),
    reply: json('ChecklistTemplateEnvelope', checklistTemplateEnvelopeSchema),
  },
  'DELETE /api/checklist-templates/:id': {
    tag: 'Checklists and work orders',
    summary: tOpenApi('openapi.checklists.delete_a_checklist_template'),
    description: `${TEMPLATE_MANAGERS} The checklists made from it keep their steps and the template’s name. Recorded in the audit log.`,
    reply: noContent(),
  },
  'GET /api/properties/:id/checklists': {
    tag: 'Checklists and work orders',
    summary: tOpenApi('openapi.checklists.list_a_property_s_checklists'),
    description: tOpenApi('openapi.checklists.oldest_first_each_with_how_many'),
    reply: json('ChecklistList', checklistListSchema),
  },
  'POST /api/properties/:id/checklists': {
    tag: 'Checklists and work orders',
    summary: tOpenApi('openapi.checklists.create_a_checklist_on_a_property'),
    description: tOpenApi('openapi.checklists.template_is_one_of_the_account'),
    body: createBody(checklistInputSchema),
    reply: created('ChecklistEnvelope', checklistEnvelopeSchema),
  },
  'GET /api/checklists/:id': {
    tag: 'Checklists and work orders',
    summary: tOpenApi('openapi.checklists.get_a_checklist_with_its_steps'),
    description: tOpenApi('openapi.checklists.the_list_its_steps_in_order'),
    reply: json('ChecklistDetail', checklistDetailSchema),
  },
  'PATCH /api/checklists/:id': {
    tag: 'Checklists and work orders',
    summary: tOpenApi('openapi.checklists.rename_a_checklist'),
    description: SIGNED_LOCK,
    body: jsonBody(checklistPatchSchema),
    reply: json('ChecklistEnvelope', checklistEnvelopeSchema),
  },
  'DELETE /api/checklists/:id': {
    tag: 'Checklists and work orders',
    summary: tOpenApi('openapi.checklists.delete_a_checklist_and_its_steps'),
    description: `Whoever made it, or an admin or the owner, only. ${SIGNED_LOCK} Recorded in the property’s history.`,
    reply: noContent(),
  },
  'POST /api/checklists/:id/items': {
    tag: 'Checklists and work orders',
    summary: tOpenApi('openapi.checklists.add_a_step_to_a_checklist'),
    description: `The step goes at the end; an open step reopens a completed list. ${SIGNED_LOCK}`,
    body: createBody(checklistItemInputSchema),
    reply: created('ChecklistItemEnvelope', checklistItemEnvelopeSchema),
  },
  'PATCH /api/checklist-items/:id': {
    tag: 'Checklists and work orders',
    summary: tOpenApi('openapi.checklists.change_tick_or_reopen_a_checklist'),
    description: `A tick or an N/A records who and when; reopening clears them; the list is completed when its last open step is resolved. A step that needs a photo is ticked only with one filed under the list’s own property, an N/A only where the step allows it, and an answer must fit the step’s kind and be given before the tick. ${SIGNED_LOCK} Each tick, N/A, and reopen is recorded in the property’s history.`,
    body: jsonBody(checklistItemPatchSchema),
    reply: json('ChecklistItemEnvelope', checklistItemEnvelopeSchema),
  },
  'DELETE /api/checklist-items/:id': {
    tag: 'Checklists and work orders',
    summary: tOpenApi('openapi.checklists.remove_a_checklist_step'),
    description: SIGNED_LOCK,
    reply: noContent(),
  },
  'GET /api/properties/:id/completeness': {
    tag: 'Checklists and work orders',
    summary: tOpenApi('openapi.checklists.score_how_completely_a_property_is'),
    description: tOpenApi('openapi.checklists.a_percentage_rounded_down_and_the'),
    reply: json('CompletenessEnvelope', completenessEnvelopeSchema),
  },
  'GET /api/properties/:id/work-orders': {
    tag: 'Checklists and work orders',
    summary: tOpenApi('openapi.checklists.list_a_property_s_work_orders'),
    description: tOpenApi('openapi.checklists.oldest_first_each_with_how_many_2'),
    reply: json('WorkOrderList', workOrderListSchema),
  },
  'POST /api/properties/:id/work-orders': {
    tag: 'Checklists and work orders',
    summary: tOpenApi('openapi.checklists.create_a_work_order_on_a'),
    description: tOpenApi('openapi.checklists.recorded_in_the_property_s_history'),
    body: createBody(workOrderInputSchema),
    reply: created('WorkOrderEnvelope', workOrderEnvelopeSchema),
  },
  'POST /api/properties/:id/work-orders/from-template': {
    tag: 'Checklists and work orders',
    summary: tOpenApi('openapi.checklists.plan_a_job_on_a_property'),
    description: tOpenApi('openapi.checklists.puts_the_template_s_rack_in'),
    body: jsonBody(workOrderFromTemplateInputSchema),
    reply: created('WorkOrderEnvelope', workOrderEnvelopeSchema),
  },
  'GET /api/work-orders/:id': {
    tag: 'Checklists and work orders',
    summary: tOpenApi('openapi.checklists.get_a_work_order_with_its'),
    description: tOpenApi('openapi.checklists.the_order_its_lines_each_with'),
    reply: json('WorkOrderDetail', workOrderDetailSchema),
  },
  'PATCH /api/work-orders/:id': {
    tag: 'Checklists and work orders',
    summary: tOpenApi('openapi.checklists.edit_a_work_order'),
    description: `Setting the state to done stamps \`completedAt\`; any other state clears it. ${SIGNED_LOCK}`,
    body: jsonBody(workOrderPatchSchema),
    reply: json('WorkOrderEnvelope', workOrderEnvelopeSchema),
  },
  'DELETE /api/work-orders/:id': {
    tag: 'Checklists and work orders',
    summary: tOpenApi('openapi.checklists.delete_a_work_order_and_its'),
    description: `Whoever made it, or an admin or the owner, only. ${SIGNED_LOCK} Recorded in the property’s history.`,
    reply: noContent(),
  },
  'POST /api/work-orders/:id/lines': {
    tag: 'Checklists and work orders',
    summary: tOpenApi('openapi.checklists.add_a_line_to_a_work'),
    description: `A line names one device, cable run, or checklist of the same property (another property’s is refused), and each may be listed once (409). ${SIGNED_LOCK}`,
    body: createBody(workOrderLineInputSchema),
    reply: created('WorkOrderLineEnvelope', workOrderLineEnvelopeSchema),
  },
  'PATCH /api/work-order-lines/:id': {
    tag: 'Checklists and work orders',
    summary: tOpenApi('openapi.checklists.change_or_tick_a_work_order'),
    description: SIGNED_LOCK,
    body: jsonBody(workOrderLinePatchSchema),
    reply: json('WorkOrderLineEnvelope', workOrderLineEnvelopeSchema),
  },
  'DELETE /api/work-order-lines/:id': {
    tag: 'Checklists and work orders',
    summary: tOpenApi('openapi.checklists.remove_a_work_order_line'),
    description: SIGNED_LOCK,
    reply: noContent(),
  },
  'POST /api/work-orders/:id/complete': {
    tag: 'Checklists and work orders',
    summary: tOpenApi('openapi.checklists.complete_a_work_order'),
    description: `Ticks every line, stamps each line in \`verifyLineIds\` verified on site, marks the order done, and marks each planned device it lists installed today; each device’s own history records the change, \`installed\` lists their ids, and \`verified\` lists verified subject ids. Refused (400) when any listed record was neither edited nor verified since the order opened unless a \`reason\` is given. Refused (409) when the order is already done. ${SIGNED_LOCK} Recorded in the property’s history.`,
    body: jsonBody(workOrderCompleteInputSchema),
    reply: json('WorkOrderCompletion', workOrderCompletionSchema),
  },
  'POST /api/checklists/:id/signoff': {
    tag: 'Checklists and work orders',
    summary: tOpenApi('openapi.checklists.sign_a_checklist_off'),
    description: signoffDescription('checklist', 'steps'),
    body: SIGNOFF_FORM,
    reply: created('SignoffEnvelope', signoffEnvelopeSchema),
  },
  'POST /api/work-orders/:id/signoff': {
    tag: 'Checklists and work orders',
    summary: tOpenApi('openapi.checklists.sign_a_work_order_off'),
    description: signoffDescription('work order', 'lines'),
    body: SIGNOFF_FORM,
    reply: created('SignoffEnvelope', signoffEnvelopeSchema),
  },
  'POST /api/signoffs/:id/reopen': {
    tag: 'Checklists and work orders',
    summary: tOpenApi('openapi.checklists.re_open_a_signed_checklist_or'),
    description: tOpenApi('openapi.checklists.admin_or_owner_only_the_sign'),
    body: jsonBody(reopenInputSchema),
    reply: json('SignoffEnvelope', signoffEnvelopeSchema),
  },
  'GET /api/signoffs/:id/image': {
    tag: 'Checklists and work orders',
    summary: tOpenApi('openapi.checklists.download_a_drawn_signature'),
    description: tOpenApi('openapi.checklists.the_image_a_signer_drew_a'),
    reply: file([...PHOTO_CONTENT_TYPES], 'The signature image'),
  },
  'GET /api/clients/:id/service-requests': {
    tag: 'Checklists and work orders',
    summary: tOpenApi('openapi.checklists.list_a_client_s_service_requests'),
    description: tOpenApi('openapi.checklists.newest_first_each_with_the_property'),
    reply: json('ServiceRequestList', serviceRequestListSchema),
  },
  'POST /api/clients/:id/service-requests': {
    tag: 'Checklists and work orders',
    summary: tOpenApi('openapi.checklists.raise_a_service_request'),
    description: tOpenApi('openapi.checklists.a_client_account_raises_one_on'),
    body: jsonBody(serviceRequestInputSchema),
    reply: created('ServiceRequestEnvelope', serviceRequestEnvelopeSchema),
  },
  'PATCH /api/service-requests/:id': {
    tag: 'Checklists and work orders',
    summary: tOpenApi('openapi.checklists.answer_close_or_reopen_a_service'),
    description: tOpenApi('openapi.checklists.refused_to_a_client_account_the'),
    body: jsonBody(serviceRequestPatchSchema),
    reply: json('ServiceRequestEnvelope', serviceRequestEnvelopeSchema),
  },
  'GET /api/properties/:id/audit-walk': {
    tag: 'Properties',
    summary: tOpenApi('openapi.checklists.get_a_property_s_audit_walk'),
    description: tOpenApi('openapi.checklists.the_latest_audit_when_it_started'),
    reply: json('AuditState', auditStateSchema),
  },
  'POST /api/properties/:id/audit-walk': {
    tag: 'Properties',
    summary: tOpenApi('openapi.checklists.start_an_audit_walk'),
    description: `\`at\` is when it started on a device that had no signal; without it, now. ${AT_RULE} Starting while an audit is under way changes nothing and answers it as it stands. The body is required: send \`{}\` to start now. Recorded in the property’s history.`,
    body: jsonBody(auditStartSchema),
    reply: json('AuditEnvelope', auditEnvelopeSchema),
  },
  'POST /api/properties/:id/audit-walk/verify': {
    tag: 'Properties',
    summary: tOpenApi('openapi.checklists.stamp_a_node_seen_on_the'),
    description: `A room, rack, device, or cable run of this property, seen on site now or at \`at\`. ${AT_RULE} A node already seen later keeps that sighting. Recorded in the node’s history.`,
    body: jsonBody(auditVerifySchema),
    reply: json('AuditNodeEnvelope', auditNodeEnvelopeSchema),
  },
  'POST /api/properties/:id/audit-walk/finish': {
    tag: 'Properties',
    summary: tOpenApi('openapi.checklists.finish_the_audit_walk'),
    description: tOpenApi('openapi.checklists.refused_409_when_no_audit_is'),
    reply: json('AuditEnvelope', auditEnvelopeSchema),
  },
};
