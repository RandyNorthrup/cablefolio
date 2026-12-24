// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import {
  ATTACHMENT_CONTENT_TYPES,
  ATTACHMENT_UPLOADS_PER_HOUR,
  FILES_ZIP_MAX_BYTES,
  FILES_ZIP_MAX_FILES,
  PHOTO_CONTENT_TYPES,
  PHOTO_UPLOADS_PER_HOUR,
} from '../../../shared/constants.ts';
import {
  ATTACHMENT_FORM_FIELDS,
  ATTACHMENT_KINDS,
  attachmentEnvelopeSchema,
  attachmentListSchema,
  attachmentPatchSchema,
  attachmentRevisionsSchema,
  propertyFilesSchema,
} from '../../../shared/schemas/attachment.ts';
import {
  archivedPhotoListSchema,
  archiveInputSchema,
  PHOTO_ANNOTATED_FLAG,
  PHOTO_FORM_FIELDS,
  photoEnvelopeSchema,
  photoListSchema,
  photoPatchSchema,
  photoTimelineSchema,
} from '../../../shared/schemas/photo.ts';
import { tOpenApi } from '../i18n.ts';
import {
  type BodyDoc,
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

// worker/routes/photos.ts and worker/routes/attachments.ts, both mounted at /api.

/** `?archived=1` on a node's photo or file list (the routes' own `ARCHIVED_QUERY`). */
function archivedQuery(what: string): z.ZodMiniObject {
  return z.object({
    archived: z.optional(
      z
        .literal('1')
        .check(z.describe(`1 lists the node’s archived ${what} instead of its current ones`)),
    ),
  });
}

/** The answer to an upload replayed with an id it already filed. */
const REPLAYED = 'A replayed upload whose `id` is already filed: the record already there';

/** An attachment upload's parts, shared by a node upload and a plan revision (`readUpload`). */
function attachmentForm(kindNote: string): BodyDoc {
  return formBody({
    [ATTACHMENT_FORM_FIELDS.file]: fileField(
      'The file: a PDF, an image, text (TXT, LOG, CSV, JSON), a tester or config export (FLW, CFG, CONF), or a video or audio memo',
    ),
    [ATTACHMENT_FORM_FIELDS.kind]: textField(
      `The kind, one of ${ATTACHMENT_KINDS.join(', ')}. ${kindNote}`,
      true,
    ),
    [ATTACHMENT_FORM_FIELDS.title]: textField('An optional title shown instead of the file name'),
    [ATTACHMENT_FORM_FIELDS.duration]: textField(
      'A memo’s run time in whole seconds; empty when unknown',
    ),
    [ATTACHMENT_FORM_FIELDS.id]: textField(
      'The id an offline client already gave the file, so a replay files one, not two',
    ),
  });
}

export const photoFileDocs: RouteDocs = {
  'GET /api/:kind{clients|properties|rooms|racks|items|drops}/:id/photos': {
    tag: 'Photos and files',
    summary: tOpenApi('openapi.photos_files.list_a_node_s_photos'),
    description: tOpenApi('openapi.photos_files.the_current_photos_on_a_client'),
    query: archivedQuery('photos'),
    reply: json('PhotoList', photoListSchema),
  },
  'GET /api/properties/:id/photo-timeline': {
    tag: 'Photos and files',
    summary: tOpenApi('openapi.photos_files.get_a_property_s_photo_timeline'),
    description: tOpenApi('openapi.photos_files.every_current_photo_under_the_property'),
    reply: json('PhotoTimeline', photoTimelineSchema),
  },
  'GET /api/clients/:id/photos/archived': {
    tag: 'Photos and files',
    summary: tOpenApi('openapi.photos_files.list_every_archived_photo_under_a'),
    description: tOpenApi('openapi.photos_files.newest_first_each_saying_whether_its'),
    reply: json('ArchivedPhotoList', archivedPhotoListSchema),
  },
  'POST /api/:kind{clients|properties|rooms|racks|items|drops}/:id/photos': {
    tag: 'Photos and files',
    summary: tOpenApi('openapi.photos_files.upload_a_photo'),
    description: `The image and its thumbnail must each be a JPEG, PNG, or WebP, told by its bytes. ${String(PHOTO_UPLOADS_PER_HOUR)} uploads an hour per account. An \`id\` already filed on another node is refused (409).`,
    body: formBody({
      [PHOTO_FORM_FIELDS.file]: fileField('The image'),
      [PHOTO_FORM_FIELDS.thumb]: fileField('Its thumbnail'),
      [PHOTO_FORM_FIELDS.caption]: textField('An optional caption'),
      [PHOTO_FORM_FIELDS.takenAt]: textField(
        'When the camera took it, as an ISO timestamp; empty when the file carried no date',
      ),
      [PHOTO_FORM_FIELDS.tags]: textField('The tags, as a JSON array of short labels'),
      [PHOTO_FORM_FIELDS.annotated]: textField(
        `${PHOTO_ANNOTATED_FLAG} when the image carries markup drawn on it; absent otherwise`,
      ),
      [PHOTO_FORM_FIELDS.point]: textField(
        'Where it was taken, as JSON `{ latitude, longitude, accuracyMeters }`; empty when unknown',
      ),
      [PHOTO_FORM_FIELDS.id]: textField(
        'The id an offline client already gave the photo, so a replay files one, not two',
      ),
    }),
    reply: created('PhotoEnvelope', photoEnvelopeSchema),
    also: [json('PhotoEnvelope', photoEnvelopeSchema, REPLAYED)],
  },
  'GET /api/photos/:id/file': {
    tag: 'Photos and files',
    summary: tOpenApi('openapi.photos_files.download_a_photo_s_image'),
    description: tOpenApi('openapi.photos_files.archived_photos_too_answers_an_etag'),
    reply: file([...PHOTO_CONTENT_TYPES], 'The image bytes'),
  },
  'GET /api/photos/:id/thumb': {
    tag: 'Photos and files',
    summary: tOpenApi('openapi.photos_files.download_a_photo_s_thumbnail'),
    description: tOpenApi('openapi.photos_files.archived_photos_too_answers_an_etag'),
    reply: file([...PHOTO_CONTENT_TYPES], 'The thumbnail bytes'),
  },
  'PATCH /api/photos/:id': {
    tag: 'Photos and files',
    summary: tOpenApi('openapi.photos_files.change_a_photo_s_caption'),
    body: jsonBody(photoPatchSchema),
    reply: json('PhotoEnvelope', photoEnvelopeSchema),
  },
  'POST /api/photos/:id/archive': {
    tag: 'Photos and files',
    summary: tOpenApi('openapi.photos_files.archive_a_photo'),
    description: tOpenApi('openapi.photos_files.records_who_archived_it_when_and'),
    body: jsonBody(archiveInputSchema),
    reply: json('PhotoEnvelope', photoEnvelopeSchema),
  },
  'POST /api/photos/:id/restore': {
    tag: 'Photos and files',
    summary: tOpenApi('openapi.photos_files.restore_an_archived_photo'),
    description: tOpenApi('openapi.photos_files.refused_409_when_the_photo_is'),
    reply: json('PhotoEnvelope', photoEnvelopeSchema),
  },
  'DELETE /api/photos/:id': {
    tag: 'Photos and files',
    summary: tOpenApi('openapi.photos_files.delete_an_archived_photo_for_good'),
    description: tOpenApi('openapi.photos_files.admin_or_owner_only_only_an'),
    reply: noContent(),
  },
  'GET /api/:kind{clients|properties|rooms|racks|items|drops}/:id/attachments': {
    tag: 'Photos and files',
    summary: tOpenApi('openapi.photos_files.list_a_node_s_files'),
    description: tOpenApi('openapi.photos_files.the_current_files_on_a_client'),
    query: archivedQuery('files'),
    reply: json('AttachmentList', attachmentListSchema),
  },
  'POST /api/:kind{clients|properties|rooms|racks|items|drops}/:id/attachments': {
    tag: 'Photos and files',
    summary: tOpenApi('openapi.photos_files.upload_a_file'),
    description: `The type is told by the file’s bytes (or, for text and exports, its extension); each kind has its own size ceiling. ${String(ATTACHMENT_UPLOADS_PER_HOUR)} uploads an hour per account. An \`id\` already filed on another node is refused (409).`,
    body: attachmentForm(
      'A video or audio memo must be filed under its own kind, and only a memo may.',
    ),
    reply: created('AttachmentEnvelope', attachmentEnvelopeSchema),
    also: [json('AttachmentEnvelope', attachmentEnvelopeSchema, REPLAYED)],
  },
  'POST /api/attachments/:id/revision': {
    tag: 'Photos and files',
    summary: tOpenApi('openapi.photos_files.upload_a_new_revision_of_a'),
    description: `Only a current, unreplaced file of kind \`plan\` takes a revision, and the upload must be a plan too. The new file goes on the same node and replaces the old one in its list; every pin on the old revision is copied onto the new one, and any floor that traced it as its underlay follows. ${String(ATTACHMENT_UPLOADS_PER_HOUR)} uploads an hour per account, shared with file uploads.`,
    body: attachmentForm('It must be `plan`.'),
    reply: created('AttachmentEnvelope', attachmentEnvelopeSchema),
    also: [json('AttachmentEnvelope', attachmentEnvelopeSchema, REPLAYED)],
  },
  'GET /api/attachments/:id/revisions': {
    tag: 'Photos and files',
    summary: tOpenApi('openapi.photos_files.list_the_revisions_a_plan_replaced'),
    description: tOpenApi('openapi.photos_files.newest_first_the_current_revision_itself'),
    reply: json('AttachmentRevisions', attachmentRevisionsSchema),
  },
  'GET /api/attachments/:id/file': {
    tag: 'Photos and files',
    summary: tOpenApi('openapi.photos_files.download_a_file'),
    description: tOpenApi('openapi.photos_files.archived_files_too_a_pdf_or'),
    reply: file([...ATTACHMENT_CONTENT_TYPES], 'The file’s bytes, under the type found in them'),
  },
  'PATCH /api/attachments/:id': {
    tag: 'Photos and files',
    summary: tOpenApi('openapi.photos_files.change_a_file_s_title_or'),
    body: jsonBody(attachmentPatchSchema),
    reply: json('AttachmentEnvelope', attachmentEnvelopeSchema),
  },
  'POST /api/attachments/:id/archive': {
    tag: 'Photos and files',
    summary: tOpenApi('openapi.photos_files.archive_a_file'),
    description: tOpenApi('openapi.photos_files.records_who_archived_it_when_and'),
    body: jsonBody(archiveInputSchema),
    reply: json('AttachmentEnvelope', attachmentEnvelopeSchema),
  },
  'POST /api/attachments/:id/restore': {
    tag: 'Photos and files',
    summary: tOpenApi('openapi.photos_files.restore_an_archived_file'),
    description: tOpenApi('openapi.photos_files.refused_409_when_the_file_is'),
    reply: json('AttachmentEnvelope', attachmentEnvelopeSchema),
  },
  'DELETE /api/attachments/:id': {
    tag: 'Photos and files',
    summary: tOpenApi('openapi.photos_files.delete_an_archived_file_for_good'),
    description: tOpenApi('openapi.photos_files.admin_or_owner_only_only_an_2'),
    reply: noContent(),
  },
  'GET /api/properties/:id/files': {
    tag: 'Photos and files',
    summary: tOpenApi('openapi.photos_files.count_and_size_a_property_s'),
    description: `How many current photos and files hang anywhere under the property and their total recorded size, and whether one zip can carry them: at most ${String(FILES_ZIP_MAX_FILES)} files and ${String(FILES_ZIP_MAX_BYTES)} bytes.`,
    reply: json('PropertyFiles', propertyFilesSchema),
  },
  'GET /api/properties/:id/files.zip': {
    tag: 'Photos and files',
    summary: tOpenApi('openapi.photos_files.download_a_property_s_photos_and'),
    description: `A stored (uncompressed) zip streamed from storage, foldered by the map (Room/Rack/Device/file) with a Contents.csv listing every file. Refused (413) past ${String(FILES_ZIP_MAX_FILES)} files or ${String(FILES_ZIP_MAX_BYTES)} bytes, with the figures. Each download is an audit entry.`,
    reply: file('application/zip', 'The zip, sent as a download named for the property'),
  },
};
