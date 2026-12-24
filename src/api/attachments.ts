// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ATTACHMENT_FORM_FIELDS,
  attachmentEnvelopeSchema,
  type AttachmentKind,
  attachmentListSchema,
  type AttachmentNodeType,
  type AttachmentPatch,
  attachmentRevisionsSchema,
  propertyFilesSchema,
} from '../../shared/schemas/attachment.ts';
import { useSession } from '../auth/session.ts';
import { useToast } from '../components/Toast.tsx';
import { nodeSegment } from '../navigation.ts';
import { newClientId } from '../offline/queue.ts';
import { refreshAll, useInvalidatingMutation } from './hooks.ts';
import { apiRequest, NO_CONTENT } from './http.ts';
import type { ArchiveInput } from '../../shared/schemas/photo.ts';

// Files follow the photo hooks: a node's list is keyed by the node, its
// archived list beside it, and every write invalidates everything (a file
// is also a change-history entry on the node and every ancestor).

const attachmentKeys = {
  list: (nodeType: AttachmentNodeType, nodeId: string, archived: boolean) =>
    ['attachments', nodeType, nodeId, archived ? 'archived' : 'current'] as const,
  /** The revisions one plan replaced. */
  revisions: (id: string) => ['attachment-revisions', id] as const,
  /** What a zip of a property's photos and files would hold. */
  zip: (propertyId: string) => ['property-files', propertyId] as const,
};

/** A node's current files, or with `archived` its archived ones. */
export function useAttachments(nodeType: AttachmentNodeType, nodeId: string, archived = false) {
  const query = archived ? '?archived=1' : '';
  return useQuery({
    queryKey: attachmentKeys.list(nodeType, nodeId, archived),
    queryFn: async ({ signal }) =>
      await apiRequest(
        `/api/${nodeSegment(nodeType)}/${nodeId}/attachments${query}`,
        attachmentListSchema,
        { signal },
      ),
  });
}

export interface AttachmentUpload {
  readonly file: File;
  readonly kind: AttachmentKind;
  readonly title: string;
  /** A memo's run time in whole seconds; null for anything else. */
  readonly durationSeconds: number | null;
}

/** A file's key in the offline copy, and so the key of its queued upload. */
function attachmentEntity(id: string): string {
  return `attachments/${id}`;
}

export function useUploadAttachment(nodeType: AttachmentNodeType, nodeId: string) {
  // Who added the file, for the row the copy holds until the upload lands;
  // the Worker writes the real one from the session it authenticated.
  const session = useSession();
  const uploader = session.data;
  return useInvalidatingMutation(
    async ({ file, kind, title, durationSeconds }: AttachmentUpload) => {
      const id = newClientId();
      const form = new FormData();
      form.set(ATTACHMENT_FORM_FIELDS.file, file, file.name);
      form.set(ATTACHMENT_FORM_FIELDS.kind, kind);
      form.set(ATTACHMENT_FORM_FIELDS.title, title);
      form.set(
        ATTACHMENT_FORM_FIELDS.duration,
        durationSeconds === null ? '' : String(durationSeconds),
      );
      form.set(ATTACHMENT_FORM_FIELDS.id, id);
      return await apiRequest(
        `/api/${nodeSegment(nodeType)}/${nodeId}/attachments`,
        attachmentEnvelopeSchema,
        {
          method: 'POST',
          form,
          // The same queueing a photo has: the row appears in the kept copy at
          // once and the bytes wait beside it, carrying the id the Worker will
          // file them under, so replaying the upload files one file rather
          // than two (worker/routes/attachments.ts reads that id).
          offline: {
            effect: 'create',
            entity: attachmentEntity(id),
            holder: 'attachment',
            row: {
              id,
              nodeType,
              nodeId,
              kind,
              title,
              filename: file.name,
              // What the Worker will find the bytes to be is its decision,
              // not the browser's; until the upload lands the copy holds the
              // browser's own reading, which is what the row would have said.
              contentType: file.type,
              sizeBytes: file.size,
              durationSeconds,
              userId: uploader?.userId ?? null,
              username: uploader?.username ?? '',
              displayName: uploader?.displayName ?? '',
              createdAt: new Date().toISOString(),
              archivedAt: null,
              archivedBy: null,
              archivedByUsername: '',
              archivedByDisplayName: '',
              archiveReason: '',
              nodeName: '',
              path: [],
            },
            list: { entity: `${nodeSegment(nodeType)}/${nodeId}/attachments`, key: 'attachments' },
          },
        },
      );
    },
    { done: 'File added' },
  );
}

/**
 * The revisions a plan replaced, newest first. Only a plan has any, so the
 * query is asked for only where one is shown.
 */
export function useAttachmentRevisions(id: string) {
  return useQuery({
    queryKey: attachmentKeys.revisions(id),
    queryFn: async ({ signal }) =>
      await apiRequest(`/api/attachments/${id}/revisions`, attachmentRevisionsSchema, { signal }),
    enabled: id !== '',
  });
}

/**
 * Upload a new revision of a plan onto the one it replaces. The new sheet
 * becomes the current one, the pins carry over to it, and the sheet it replaced
 * reads underneath. This one is not queued offline: a revision has to know
 * which file it replaces still is the current one, which only the Worker can
 * say.
 */
export function useUploadRevision(id: string) {
  return useInvalidatingMutation(
    async ({ file, title }: { file: File; title: string }) => {
      const form = new FormData();
      form.set(ATTACHMENT_FORM_FIELDS.file, file, file.name);
      form.set(ATTACHMENT_FORM_FIELDS.kind, 'plan');
      form.set(ATTACHMENT_FORM_FIELDS.title, title);
      form.set(ATTACHMENT_FORM_FIELDS.duration, '');
      return await apiRequest(`/api/attachments/${id}/revision`, attachmentEnvelopeSchema, {
        method: 'POST',
        form,
      });
    },
    { done: 'Plan revision added' },
  );
}

export function useUpdateAttachment(id: string) {
  return useInvalidatingMutation(
    async (patch: AttachmentPatch) =>
      await apiRequest(`/api/attachments/${id}`, attachmentEnvelopeSchema, {
        method: 'PATCH',
        body: patch,
      }),
    { done: 'File saved' },
  );
}

/** Archive a file with a reason; it leaves the current list and joins the archived one. */
export function useArchiveAttachment(id: string) {
  return useInvalidatingMutation(
    async (input: ArchiveInput) =>
      await apiRequest(`/api/attachments/${id}/archive`, attachmentEnvelopeSchema, {
        method: 'POST',
        body: input,
      }),
    { done: 'File archived' },
  );
}

/** Bring an archived file back; the Worker refuses when its node is gone, and the toast says so. */
export function useRestoreAttachment(id: string) {
  return useInvalidatingMutation(
    async () =>
      await apiRequest(`/api/attachments/${id}/restore`, attachmentEnvelopeSchema, {
        method: 'POST',
      }),
    { done: 'File restored', toastFailure: true },
  );
}

/**
 * Delete an archived file for good (managers only). As with useDeletePhoto,
 * `onDeleted` runs at the hook level before the invalidation that unmounts
 * the confirm owning the button.
 */
export function useDeleteAttachment(id: string, onDeleted: () => void) {
  const queryClient = useQueryClient();
  const { notify } = useToast();
  return useMutation({
    mutationFn: async () => {
      await apiRequest(`/api/attachments/${id}`, NO_CONTENT, { method: 'DELETE' });
    },
    onSuccess: async () => {
      onDeleted();
      notify('File deleted for good');
      await refreshAll(queryClient);
    },
  });
}

/** The zip of a property's photos and files: a plain link, so the browser streams it to disk. */
export function filesZipHref(propertyId: string): string {
  return `/api/properties/${propertyId}/files.zip`;
}

/**
 * How many photos and files that zip would hold and their bytes, so the
 * download can say its size, or that it is too large, before it starts. A
 * read the server answers fresh every time; with no signal it fails, and the
 * download is not offered.
 */
export function usePropertyFiles(propertyId: string) {
  return useQuery({
    queryKey: attachmentKeys.zip(propertyId),
    queryFn: async ({ signal }) =>
      await apiRequest(`/api/properties/${propertyId}/files`, propertyFilesSchema, { signal }),
  });
}
