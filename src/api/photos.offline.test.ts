// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import 'fake-indexeddb/auto';
import { act, renderHook, type RenderHookResult, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { PHOTO_FORM_FIELDS } from '../../shared/schemas/photo.ts';
import { queuedUpload, queueWrite } from '../offline/queue.ts';
import { setOfflineState } from '../offline/state.ts';
import { dequeue, listQueue } from '../offline/store.ts';
import { withOfflineCopy } from '../test-utils/offline.ts';
import { type PhotoSource, usePhotoSource } from './photos.ts';
import type * as OfflineQueue from '../offline/queue.ts';

// The queue is the real one except where a test makes reading it fail, which
// is the one thing a store cannot be asked to do on demand.
vi.mock('../offline/queue.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof OfflineQueue>();
  return { ...actual, queuedUpload: vi.fn(actual.queuedUpload) };
});

// Where a photo's picture comes from while its upload is still in the
// queue. The record is in the copy the moment the photo is taken, but its
// bytes are only in the queue, and the routes that serve a photo have never
// heard of it — so the gallery and the viewer read those bytes directly
// until the upload lands, and the server's routes take over unchanged.

const PHOTO = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const THUMB_HREF = `/api/photos/${PHOTO}/thumb`;
const FILE_HREF = `/api/photos/${PHOTO}/file`;

/** Queue the upload of one photo, bytes and all, as `useUploadPhoto` does. */
async function queueUpload(id: string, parts: readonly string[]): Promise<void> {
  const form = new FormData();
  for (const part of parts) {
    form.set(part, new Blob([part], { type: 'image/jpeg' }), `${part}.jpg`);
  }
  form.set(PHOTO_FORM_FIELDS.caption, 'Taken offline');
  await queueWrite(
    { method: 'POST', path: '/api/rooms/r1/photos', body: undefined, form },
    { effect: 'create', entity: `photos/${id}`, holder: 'photo', row: { id } },
  );
}

/** Every object URL made and every one revoked, which is how a leak is caught. */
function watchUrls(): { readonly made: string[]; readonly revoked: string[] } {
  const made: string[] = [];
  const revoked: string[] = [];
  vi.stubGlobal(
    'URL',
    Object.assign(URL, {
      createObjectURL: vi.fn(() => {
        const url = `blob:queued-${String(made.length + 1)}`;
        made.push(url);
        return url;
      }),
      revokeObjectURL: vi.fn((url: string) => {
        revoked.push(url);
      }),
    }),
  );
  return { made, revoked };
}

/**
 * Let the store round trip the hook makes settle before judging that it did
 * nothing: two of the hook's own read, made after it, cannot finish first.
 */
async function settle(): Promise<void> {
  await act(async () => {
    await queuedUpload(`photos/${PHOTO}`);
    await queuedUpload(`photos/${PHOTO}`);
  });
}

/**
 * One photo whose whole upload is still waiting, rendered, with its bytes
 * already on screen: what the three tests about a pending photo start from.
 */
async function pendingPhoto(): Promise<{
  readonly urls: ReturnType<typeof watchUrls>;
  readonly view: RenderHookResult<PhotoSource, unknown>;
}> {
  await queueUpload(PHOTO, [PHOTO_FORM_FIELDS.thumb, PHOTO_FORM_FIELDS.file]);
  const urls = watchUrls();
  const view = renderHook(() => usePhotoSource({ id: PHOTO }));
  await waitFor(() => {
    expect(view.result.current.thumb).toMatch(/^blob:/u);
  });
  return { urls, view };
}

withOfflineCopy();

describe('usePhotoSource', () => {
  it('reads a photo the server already has from the server’s own routes', async () => {
    const urls = watchUrls();
    const { result } = renderHook(() => usePhotoSource({ id: PHOTO }));

    await settle();

    expect(result.current).toEqual({ thumb: THUMB_HREF, file: FILE_HREF });
    expect(urls.made).toEqual([]);
  });

  it('reads a photo whose upload is still waiting from the bytes in the queue', async () => {
    const {
      urls,
      view: { result },
    } = await pendingPhoto();

    expect(result.current.file).toMatch(/^blob:/u);
    // The thumbnail and the full image are separate parts of the upload,
    // not the same blob served twice.
    expect(result.current.thumb).not.toBe(result.current.file);
    expect(urls.made).toHaveLength(2);
    // Neither is the server's route, which would 404 for a photo it has
    // never been sent.
    expect(result.current.thumb).not.toBe(THUMB_HREF);
    expect(result.current.file).not.toBe(FILE_HREF);
  });

  it('revokes what it made when the element goes', async () => {
    const {
      urls,
      view: { unmount },
    } = await pendingPhoto();
    // Not before: an element still showing the picture must keep it.
    expect(urls.revoked).toEqual([]);

    unmount();

    expect(urls.revoked.toSorted()).toEqual(urls.made.toSorted());
  });

  it('goes back to the server’s routes, revoking the bytes, once the upload lands', async () => {
    const {
      urls,
      view: { result },
    } = await pendingPhoto();

    // What a drain leaves behind: the write gone from the queue, and the
    // count the banner reads moved, which is what says to look again.
    const [queued] = await listQueue();
    await dequeue(queued?.id ?? 0);
    act(() => {
      setOfflineState({ queued: 0 });
    });

    await waitFor(() => {
      expect(result.current.thumb).toBe(THUMB_HREF);
    });
    expect(result.current.file).toBe(FILE_HREF);
    expect(urls.revoked.toSorted()).toEqual(urls.made.toSorted());
  });

  it('says so and falls back to the server when the queue cannot be read', async () => {
    await queueUpload(PHOTO, [PHOTO_FORM_FIELDS.thumb, PHOTO_FORM_FIELDS.file]);
    const urls = watchUrls();
    const warn = vi.spyOn(console, 'warn').mockImplementation(vi.fn());
    vi.mocked(queuedUpload).mockRejectedValueOnce(new Error('The offline copy could not be read'));
    const { result } = renderHook(() => usePhotoSource({ id: PHOTO }));

    await settle();

    // Not silently: a copy that cannot be read is worth a line in the log,
    // and the server's route is the only other place the bytes could be.
    expect(warn).toHaveBeenCalledWith(
      'The queued upload of this photo could not be read',
      expect.any(Error),
    );
    expect(urls.made).toEqual([]);
    expect(result.current).toEqual({ thumb: THUMB_HREF, file: FILE_HREF });
    warn.mockRestore();
  });

  it('leaves the server’s routes standing when the queued upload carries no picture', async () => {
    await queueUpload(PHOTO, [PHOTO_FORM_FIELDS.thumb]);
    const urls = watchUrls();
    const { result } = renderHook(() => usePhotoSource({ id: PHOTO }));

    await settle();

    // Half an upload is not a picture: showing the thumbnail while the
    // viewer had nothing to open would be worse than the server's 404.
    expect(urls.made).toEqual([]);
    expect(result.current).toEqual({ thumb: THUMB_HREF, file: FILE_HREF });
  });
});
