// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import {
  AUDIT_EXPORT_MAX_ROWS,
  AUDIT_PAGE_SIZE,
  HTTP_STATUS,
  RECYCLE_BIN_RETENTION_DAYS,
  WEBHOOK_DELIVERIES_LISTED,
} from '../../../shared/constants.ts';
import { LOG_FILTER_PARAM } from '../../../shared/log-filters.ts';
import { auditActionSchema, auditListSchema } from '../../../shared/schemas/audit.ts';
import { idSchema, timestampSchema } from '../../../shared/schemas/common.ts';
import { exposureReportSchema } from '../../../shared/schemas/exposure.ts';
import {
  MOVE_TARGET_PARAM,
  movePreviewSchema,
  propertyMoveInputSchema,
  propertyMoveResultSchema,
  roomMoveInputSchema,
  roomMoveResultSchema,
} from '../../../shared/schemas/move.ts';
import {
  recycleBinListSchema,
  restoreResultSchema,
  revertResultSchema,
} from '../../../shared/schemas/recycle-bin.ts';
import { clientEnvelopeSchema, propertyEnvelopeSchema } from '../../../shared/schemas/responses.ts';
import { firstRunSchema, sampleClientCreatedSchema } from '../../../shared/schemas/starter.ts';
import {
  webhookCreatedSchema,
  webhookDeliveryEnvelopeSchema,
  webhookDeliveryListSchema,
  webhookEnvelopeSchema,
  webhookInputSchema,
  webhookListSchema,
  webhookPatchSchema,
  webhookSecretSchema,
} from '../../../shared/schemas/webhook.ts';
import { MEDIA_TYPE } from '../constants.ts';
import { tOpenApi } from '../i18n.ts';
import { created, file, json, jsonBody, noContent, type RouteDocs } from '../route-doc.ts';

// worker/routes/{archive,moves,recycle-bin,audit,webhooks}.ts, each mounted at /api.

/** Who may manage webhooks and read the audit log. */
const MANAGERS_ONLY = 'Admin or owner only; refused to an account limited to one client.';

/** The refusal every webhook route that seals or uses a secret gives without the key. */
const NEEDS_CREDENTIAL_KEY =
  '503 `credentials_unavailable` when `CREDENTIAL_KEY` is not set on the Worker.';

/** What a move preview reports, shared by the room and the property preview. */
const PREVIEW_REPORTS =
  'What the move would do, before it happens: the links with one end left behind that the rules no longer allow, a short ID already used there (with a free one suggested), cable IDs the destination already uses (with the IDs they would get), the VLANs the moved devices name that the destination lacks, and what the boundary clears.';

/** What a move’s POST takes and does, shared by the room and the property move. */
const MOVE_RULES =
  'A short ID already used at the destination is refused (409) unless `identifier` chooses another (blank lets the naming scheme number it). Honors `If-Match`. The move is one atomic change and one history row, filed under the new path and the old one.';

export const administrationDocs: RouteDocs = {
  'POST /api/:kind{clients|properties}/:id/:action{archive|unarchive}': {
    tag: 'Administration',
    summary: tOpenApi('openapi.administration.archive_or_unarchive_a_client_or'),
    description: tOpenApi('openapi.administration.admin_or_owner_only_archiving_makes'),
    reply: json('ClientEnvelope', clientEnvelopeSchema, 'The client, for `clients`'),
    also: [json('PropertyEnvelope', propertyEnvelopeSchema, 'The property, for `properties`')],
  },
  'GET /api/rooms/:id/move': {
    tag: 'Administration',
    summary: tOpenApi('openapi.administration.preview_moving_a_room_to_another'),
    description: `${PREVIEW_REPORTS} Refused (400) without a destination, or for the property the room is already in; a destination the account cannot reach is a 404.`,
    query: z.object({
      [MOVE_TARGET_PARAM.room]: idSchema.check(z.describe('The property to move the room to')),
    }),
    reply: json('MovePreview', movePreviewSchema),
  },
  'POST /api/rooms/:id/move': {
    tag: 'Administration',
    summary: tOpenApi('openapi.administration.move_a_room_with_everything_in'),
    description: `Takes the destination property and the choices the preview offered, including what to do with each VLAN the destination lacks (\`copy\`, the default, \`keep\`, or \`clear\`). ${MOVE_RULES}`,
    body: jsonBody(roomMoveInputSchema),
    reply: json('RoomMoveResult', roomMoveResultSchema),
  },
  'GET /api/properties/:id/move': {
    tag: 'Administration',
    summary: tOpenApi('openapi.administration.preview_moving_a_property_to_another'),
    description: `${PREVIEW_REPORTS} Refused (400) without a destination, or for the client the property is already under; a destination the account cannot reach is a 404.`,
    query: z.object({
      [MOVE_TARGET_PARAM.property]: idSchema.check(
        z.describe('The client to move the property to'),
      ),
    }),
    reply: json('MovePreview', movePreviewSchema),
  },
  'POST /api/properties/:id/move': {
    tag: 'Administration',
    summary: tOpenApi('openapi.administration.move_a_property_with_everything_in'),
    description: `Takes the destination client and, optionally, a short ID to take there. ${MOVE_RULES}`,
    body: jsonBody(propertyMoveInputSchema),
    reply: json('PropertyMoveResult', propertyMoveResultSchema),
  },
  'GET /api/recycle-bin': {
    tag: 'Administration',
    summary: tOpenApi('openapi.administration.list_the_recycle_bin'),
    description: `What was deleted and can still come back (kept ${String(RECYCLE_BIN_RETENTION_DAYS)} days), newest first: where it was, what went with it, and who removed it. An account limited to one client sees only its client’s entries.`,
    reply: json('RecycleBinList', recycleBinListSchema),
  },
  'POST /api/recycle-bin/:id/restore': {
    tag: 'Administration',
    summary: tOpenApi('openapi.administration.restore_a_deleted_node_and_everything'),
    description: tOpenApi('openapi.administration.takes_the_role_the_delete_took'),
    reply: json('RestoreResult', restoreResultSchema),
  },
  'DELETE /api/recycle-bin/:id': {
    tag: 'Administration',
    summary: tOpenApi('openapi.administration.purge_a_recycle_bin_entry_now'),
    description: tOpenApi('openapi.administration.admin_or_owner_only_the_entry'),
    reply: noContent(),
  },
  'POST /api/changes/:id/revert': {
    tag: 'Administration',
    summary: tOpenApi('openapi.administration.revert_an_edit'),
    description: tOpenApi('openapi.administration.puts_back_the_values_an_edit'),
    reply: json('RevertResult', revertResultSchema),
  },
  'GET /api/audit': {
    tag: 'Administration',
    summary: tOpenApi('openapi.administration.read_the_security_audit_log'),
    description: `${MANAGERS_ONLY} Sign-ins and failures, lockouts, sign-outs, session revocations, password changes, account changes, ownership transfers, key rotations, exports, and the rest, newest first, ${String(AUDIT_PAGE_SIZE)} a page, each with who, whom, address, and browser. \`truncated\` says older entries exist: ask again with \`before\` set to the oldest entry’s \`at\`. With no filter the log is unfiltered.`,
    query: z.object({
      before: z.optional(
        timestampSchema.check(z.describe('Only entries older than this moment (an entry’s `at`)')),
      ),
      [LOG_FILTER_PARAM.from]: z.optional(
        z.string().check(z.describe('First day to include, YYYY-MM-DD')),
      ),
      [LOG_FILTER_PARAM.to]: z.optional(
        z.string().check(z.describe('Last day to include, YYYY-MM-DD')),
      ),
      [LOG_FILTER_PARAM.action]: z.optional(
        auditActionSchema.check(z.describe('Only entries with exactly this action')),
      ),
      [LOG_FILTER_PARAM.user]: z.optional(
        z.string().check(z.describe('Only entries whose actor’s username contains this, any case')),
      ),
    }),
    reply: json('AuditList', auditListSchema),
  },
  'GET /api/webhooks': {
    tag: 'Administration',
    summary: tOpenApi('openapi.administration.list_webhooks'),
    description: `${MANAGERS_ONLY} Newest first, with each one’s last delivery and failure count; never the signing secret.`,
    reply: json('WebhookList', webhookListSchema),
  },
  'POST /api/webhooks': {
    tag: 'Administration',
    summary: tOpenApi('openapi.administration.add_a_webhook'),
    description: `${MANAGERS_ONLY} The URL must be https and must not point at a private, local, or loopback address. The signing secret comes back in this reply only; it is stored sealed. ${NEEDS_CREDENTIAL_KEY}`,
    body: jsonBody(webhookInputSchema),
    reply: created('WebhookCreated', webhookCreatedSchema),
  },
  'PATCH /api/webhooks/:id': {
    tag: 'Administration',
    summary: tOpenApi('openapi.administration.edit_a_webhook'),
    description: `${MANAGERS_ONLY} Change the URL, the events, or whether it is enabled. ${NEEDS_CREDENTIAL_KEY}`,
    body: jsonBody(webhookPatchSchema),
    reply: json('WebhookEnvelope', webhookEnvelopeSchema),
  },
  'DELETE /api/webhooks/:id': {
    tag: 'Administration',
    summary: tOpenApi('openapi.administration.remove_a_webhook_and_its_deliveries'),
    description: MANAGERS_ONLY,
    reply: noContent(),
  },
  'POST /api/webhooks/:id/secret': {
    tag: 'Administration',
    summary: tOpenApi('openapi.administration.replace_a_webhook_s_signing_secret'),
    description: `${MANAGERS_ONLY} The new secret comes back in this reply only, and the old one stops working at once. ${NEEDS_CREDENTIAL_KEY}`,
    reply: json('WebhookSecret', webhookSecretSchema),
  },
  'POST /api/webhooks/:id/test': {
    tag: 'Administration',
    summary: tOpenApi('openapi.administration.send_a_test_ping_to_a'),
    description: `${MANAGERS_ONLY} Queues a \`ping\` delivery and answers with it; its outcome shows in the deliveries list. ${NEEDS_CREDENTIAL_KEY}`,
    reply: json(
      'WebhookDeliveryEnvelope',
      webhookDeliveryEnvelopeSchema,
      'Queued',
      HTTP_STATUS.ACCEPTED,
    ),
  },
  'GET /api/webhooks/:id/deliveries': {
    tag: 'Administration',
    summary: tOpenApi('openapi.administration.list_a_webhook_s_recent_deliveries'),
    description: `${MANAGERS_ONLY} The newest ${String(WEBHOOK_DELIVERIES_LISTED)}: event, attempts, status, next attempt, when delivered, and the last error.`,
    reply: json('WebhookDeliveryList', webhookDeliveryListSchema),
  },
  'GET /api/audit/export.csv': {
    tag: 'Administration',
    summary: tOpenApi('openapi.administration.download_the_audit_log_as_csv'),
    description: `${MANAGERS_ONLY} Every entry matching the same filters as GET /api/audit, not just one page, as a spreadsheet-safe CSV (formula characters defused). Refused (413) past ${String(AUDIT_EXPORT_MAX_ROWS)} entries, with the count. The download is itself an audit entry naming its filters.`,
    reply: file(MEDIA_TYPE.csv, 'The CSV, sent as a download'),
  },
  'GET /api/users/:id/exposure': {
    tag: 'Administration',
    summary: tOpenApi('openapi.administration.list_the_secrets_an_account_revealed'),
    description: `${MANAGERS_ONLY} Device credentials, property access codes, and client vault entries the account revealed, each with where it lives, its last reveal, and how many — names only, never a value — for rotating them when the account leaves.`,
    reply: json('ExposureReport', exposureReportSchema),
  },
  'GET /api/users/:id/exposure.csv': {
    tag: 'Administration',
    summary: tOpenApi('openapi.administration.download_an_account_s_exposure_report'),
    description: `${MANAGERS_ONLY} The same list as a spreadsheet-safe CSV; the download is an audit entry.`,
    reply: file(MEDIA_TYPE.csv, 'The CSV, sent as a download'),
  },
  'GET /api/first-run': {
    tag: 'Administration',
    summary: tOpenApi('openapi.administration.read_the_guided_path_to_a'),
    description: tOpenApi('openapi.administration.whether_a_client_a_property_devices'),
    reply: json('FirstRun', firstRunSchema),
  },
  'POST /api/sample-client': {
    tag: 'Administration',
    summary: tOpenApi('openapi.administration.add_the_sample_client'),
    description: `${MANAGERS_ONLY} A compact copy of the demo estate’s dental practice, with things due on purpose, marked as the sample. Refused (409) while it is already there. Audited.`,
    reply: created('SampleClientCreated', sampleClientCreatedSchema),
  },
  'DELETE /api/sample-client': {
    tag: 'Administration',
    summary: tOpenApi('openapi.administration.remove_the_sample_client'),
    description: `${MANAGERS_ONLY} The sample client and everything under it go to the recycle bin, like any deleted client. Audited.`,
    reply: noContent(),
  },
};
