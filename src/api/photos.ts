// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import {
  archivedPhotoListSchema,
  type ArchiveInput,
  type Photo,
  PHOTO_ANNOTATED_FLAG,
  PHOTO_FORM_FIELDS,
  photoEnvelopeSchema,
  photoFileHref,
  photoListSchema,
  type PhotoNodeType,
  type PhotoPatch,
  type PhotoPoint,
  photoThumbHref,
  photoTimelineSchema,
} from '../../shared/schemas/photo.ts';
import { useToast } from '../components/Toast.tsx';
import { nodeSegment } from '../navigation.ts';
import { newClientId, queuedUpload } from '../offline/queue.ts';
import { useOfflineState } from '../offline/state.ts';
import { refreshAll, useInvalidatingMutation } from './hooks.ts';
import { apiRequest, NO_CONTENT } from './http.ts';
import type { QueuedFile } from '../offline/db.ts';
import type { PreparedPhoto } from '../photos/prepare.ts';

// Photo queries and mutations follow the node hooks: reads are keyed by the
// owning node and writes invalidate everything (a photo changes the
// cascade counts of every ancestor as well as the gallery). A node has two
// lists, its current photos and its archived ones; a client has one more,
// every archived photo that ever hung beneath it.

export const photoKeys = {
  list: (nodeType: PhotoNodeType, nodeId: string, archived: boolean) =>
    ['photos', nodeType, nodeId, archived ? 'archived' : 'current'] as const,
  clientArchive: (clientId: string) => ['photos', 'client', clientId, 'archived'] as const,
  timeline: (propertyId: string) => ['photos', 'timeline', propertyId] as const,
};

/** Every current photo under a property in the order it was taken. */
export function usePhotoTimeline(propertyId: string) {
  return useQuery({
    queryKey: photoKeys.timeline(propertyId),
    queryFn: async ({ signal }) =>
      await apiRequest(`/api/properties/${propertyId}/photo-timeline`, photoTimelineSchema, {
        signal,
      }),
  });
}

/** A node's current photos, or with `archived` its archived ones (fetched only while `enabled`). */
export function usePhotos(
  nodeType: PhotoNodeType,
  nodeId: string,
  archived = false,
  enabled = true,
) {
  const query = archived ? '?archived=1' : '';
  return useQuery({
    queryKey: photoKeys.list(nodeType, nodeId, archived),
    enabled,
    queryFn: async ({ signal }) =>
      await apiRequest(`/api/${nodeSegment(nodeType)}/${nodeId}/photos${query}`, photoListSchema, {
        signal,
      }),
  });
}

/** Every archived photo under a client, newest archive first; left unfetched until `enabled`. */
export function useArchivedPhotos(clientId: string, enabled: boolean) {
  return useQuery({
    queryKey: photoKeys.clientArchive(clientId),
    enabled,
    queryFn: async ({ signal }) =>
      await apiRequest(`/api/clients/${clientId}/photos/archived`, archivedPhotoListSchema, {
        signal,
      }),
  });
}

/** A photo's key in the offline copy, and so the key of its queued upload. */
function photoEntity(id: string): string {
  return `photos/${id}`;
}

/** Where one photo's `<img>` reads its bytes from. */
export interface PhotoSource {
  readonly thumb: string;
  readonly file: string;
}

/** The server's own routes: what every photo it has stored is read from. */
function servedFrom(id: string): PhotoSource {
  return { thumb: photoThumbHref(id), file: photoFileHref(id) };
}

/** Object URLs over an upload's own bytes, or null when it carried neither part. */
function urlsFor(files: readonly QueuedFile[] | null): PhotoSource | null {
  const thumb = files?.find((file) => file.field === PHOTO_FORM_FIELDS.thumb)?.blob;
  const full = files?.find((file) => file.field === PHOTO_FORM_FIELDS.file)?.blob;
  if (thumb === undefined || full === undefined) {
    return null;
  }
  return { thumb: URL.createObjectURL(thumb), file: URL.createObjectURL(full) };
}

/**
 * Where the gallery and the viewer read one photo's picture from.
 *
 * A photo taken with no signal is in the copy at once — the gallery shows
 * its caption, tags, and date — but its bytes are still in the queue, and
 * the routes that serve a photo have never heard of it, so both would draw
 * a broken image. While the upload waits, the picture is read from those
 * very bytes through an object URL; the URL is revoked when the element
 * goes, and when the upload lands (the queue's count moves, which is what
 * brings this back to the server's routes for good).
 */
export function usePhotoSource(photo: Pick<Photo, 'id'>): PhotoSource {
  const { id } = photo;
  // Not the value itself: it is read for its changes, which say a queued
  // upload may have landed and its bytes be worth looking for again.
  const { queued } = useOfflineState();
  const [pending, setPending] = useState<PhotoSource | null>(null);
  useEffect(() => {
    let live = true;
    let made: PhotoSource | null = null;
    queuedUpload(photoEntity(id))
      .then((files) => {
        made = live ? urlsFor(files) : null;
        setPending(made);
      })
      .catch((error: unknown) => {
        console.warn('The queued upload of this photo could not be read', error);
      });
    return () => {
      live = false;
      setPending(null);
      if (made !== null) {
        URL.revokeObjectURL(made.thumb);
        URL.revokeObjectURL(made.file);
      }
    };
  }, [id, queued]);
  return pending ?? servedFrom(id);
}

export interface PhotoUpload {
  readonly prepared: PreparedPhoto;
  readonly caption: string;
  readonly tags: readonly string[];
  /** EXIF DateTimeOriginal read from the picked file; null when it carried none. */
  readonly takenAt: string | null;
  /** Where the device was at capture; null when no position was allowed or found. */
  readonly point: PhotoPoint | null;
  /** True when marks were burned into the image, which the change history says. */
  readonly annotated: boolean;
}

export function useUploadPhoto(nodeType: PhotoNodeType, nodeId: string) {
  return useInvalidatingMutation(
    async ({ prepared, caption, tags, takenAt, point, annotated }: PhotoUpload) => {
      const id = newClientId();
      const form = new FormData();
      form.set(PHOTO_FORM_FIELDS.file, prepared.file, 'photo.jpg');
      form.set(PHOTO_FORM_FIELDS.thumb, prepared.thumb, 'thumb.jpg');
      form.set(PHOTO_FORM_FIELDS.caption, caption);
      form.set(PHOTO_FORM_FIELDS.takenAt, takenAt ?? '');
      form.set(PHOTO_FORM_FIELDS.tags, JSON.stringify(tags));
      form.set(PHOTO_FORM_FIELDS.point, point === null ? '' : JSON.stringify(point));
      form.set(PHOTO_FORM_FIELDS.id, id);
      if (annotated) {
        form.set(PHOTO_FORM_FIELDS.annotated, PHOTO_ANNOTATED_FLAG);
      }
      return await apiRequest(
        `/api/${nodeSegment(nodeType)}/${nodeId}/photos`,
        photoEnvelopeSchema,
        {
          method: 'POST',
          form,
          offline: {
            effect: 'create',
            entity: photoEntity(id),
            holder: 'photo',
            // The record appears at once so the gallery shows what was
            // taken, and the bytes wait in the queue beside it — which is
            // where `usePhotoSource` reads the picture from until the
            // upload lands and the server can serve it.
            row: {
              id,
              nodeType,
              nodeId,
              contentType: 'image/jpeg',
              sizeBytes: prepared.file.size,
              width: prepared.width,
              height: prepared.height,
              caption,
              takenAt,
              tags: [...tags],
              point,
              createdAt: new Date().toISOString(),
              archivedAt: null,
              archivedBy: null,
              archivedByUsername: '',
              archivedByDisplayName: '',
              archiveReason: '',
              nodeName: '',
              path: [],
            },
            list: { entity: `${nodeSegment(nodeType)}/${nodeId}/photos`, key: 'photos' },
          },
        },
      );
    },
    { done: 'Photo added' },
  );
}

/**
 * The stored full-size bytes of one photo, for annotating a photo that was
 * uploaded earlier. Not a query: it is fetched once, on demand, when
 * someone opens the drawing tools.
 */
export async function fetchPhotoImage(id: string): Promise<Blob> {
  const response = await fetch(photoFileHref(id), { credentials: 'same-origin' });
  if (!response.ok) {
    throw new Error('The photo could not be loaded, so it cannot be annotated.');
  }
  return await response.blob();
}

export function useUpdatePhoto(id: string) {
  return useInvalidatingMutation(
    async (patch: PhotoPatch) =>
      await apiRequest(`/api/photos/${id}`, photoEnvelopeSchema, { method: 'PATCH', body: patch }),
    { done: 'Caption saved' },
  );
}

/** Archive a photo with a reason; it leaves the current list and joins the archived one. */
export function useArchivePhoto(id: string) {
  return useInvalidatingMutation(
    async (input: ArchiveInput) =>
      await apiRequest(`/api/photos/${id}/archive`, photoEnvelopeSchema, {
        method: 'POST',
        body: input,
      }),
    { done: 'Photo archived' },
  );
}

/** Bring an archived photo back; the Worker refuses when its node is gone, and the toast says so. */
export function useRestorePhoto(id: string) {
  return useInvalidatingMutation(
    async () =>
      await apiRequest(`/api/photos/${id}/restore`, photoEnvelopeSchema, { method: 'POST' }),
    { done: 'Photo restored', toastFailure: true },
  );
}

/**
 * Delete an archived photo for good (managers only). As with useDeleteNode,
 * `onDeleted` runs at the hook level before the invalidation that unmounts
 * the confirm owning the button.
 */
export function useDeletePhoto(id: string, onDeleted: () => void) {
  const queryClient = useQueryClient();
  const { notify } = useToast();
  return useMutation({
    mutationFn: async () => {
      await apiRequest(`/api/photos/${id}`, NO_CONTENT, { method: 'DELETE' });
    },
    onSuccess: async () => {
      onDeleted();
      notify('Photo deleted for good');
      await refreshAll(queryClient);
    },
  });
}
