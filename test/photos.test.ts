// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  API_ERROR,
  HTTP_STATUS,
  MAP_PHOTO_MAX_PINS,
  PHOTO_ANNOTATED_REASON,
  PHOTO_ARCHIVE_REASON_MAX_LENGTH,
  PHOTO_CAPTION_MAX_LENGTH,
  PHOTO_MAX_BYTES,
  PHOTO_TAG_MAX_LENGTH,
  PHOTO_TAGS_MAX,
} from '../shared/constants.ts';
import { PHOTO_ANNOTATED_FLAG } from '../shared/schemas/photo.ts';
import { listPhotoTimeline, listPlacedPhotos } from '../worker/db/photos.ts';
import {
  addAccount,
  type ApiClient,
  apiClient,
  call,
  login,
  objectKeys,
  signInAs,
} from './helpers.ts';
import { jpegHeader, pngHeader, webpLosslessHeader } from './images.ts';
import { createSite, createUserSession, nodeHistory, photoForm } from './site.ts';
import type { CableDrop } from '../shared/schemas/cable-drop.ts';
import type { ArchivedPhoto, Photo } from '../shared/schemas/photo.ts';
import type { CascadeCounts } from '../shared/schemas/responses.ts';

// Journey 3 against the real Worker with the local D1 and R2 bindings:
// upload, list, serve, caption, archive with a reason, restore, delete for
// good (managers, archived photos only), and the cascade that archives a
// node's photos, bytes kept, with the node.

const WIDTH = 640;
const HEIGHT = 480;
const THUMB_EDGE = 160;
const USER_PASSWORD = 'photo-phrase-one-1';
/** The scoped admin the timeline scope test signs in as. */
const SCOPED_PASSWORD = 'photo-scope-phrase-2';

let cookie = '';
let api: ApiClient;
let roomId = '';
let rackId = '';
let itemId = '';
let userCookie = '';

async function upload(
  path: string,
  body: FormData,
  expected: number = HTTP_STATUS.CREATED,
): Promise<Photo> {
  const reply = await api<{ photo: Photo }>(path, { method: 'POST', body }, expected);
  return reply.photo;
}

function jpegForm(caption?: string): FormData {
  return photoForm(jpegHeader(WIDTH, HEIGHT), jpegHeader(THUMB_EDGE, THUMB_EDGE), caption);
}

async function archive(id: string, reason: string, expected: number = HTTP_STATUS.OK) {
  return await api<{ photo: Photo }>(
    `/api/photos/${id}/archive`,
    { method: 'POST', json: { reason } },
    expected,
  );
}

async function listed(path: string): Promise<string[]> {
  const { photos } = await api<{ photos: Photo[] }>(path);
  return photos.map((entry) => entry.id);
}

async function clientArchive(id: string): Promise<ArchivedPhoto[]> {
  const { photos } = await api<{ photos: ArchivedPhoto[] }>(`/api/clients/${id}/photos/archived`);
  return photos;
}

beforeAll(async () => {
  cookie = await login();
  api = apiClient(cookie);
  const site = await createSite(api);
  roomId = site.room;
  rackId = site.rack;
  itemId = site.item;
  userCookie = await createUserSession(api, 'photographer', USER_PASSWORD);
});

describe('photo upload', () => {
  it('stores the image and its thumbnail in R2 with metadata read from the bytes', async () => {
    const bytes = jpegHeader(WIDTH, HEIGHT);
    const photo = await upload(
      `/api/rooms/${roomId}/photos`,
      photoForm(bytes, jpegHeader(THUMB_EDGE, THUMB_EDGE), '  Patch panel  '),
    );
    expect(photo).toMatchObject({
      nodeType: 'room',
      nodeId: roomId,
      contentType: 'image/jpeg',
      sizeBytes: bytes.byteLength,
      width: WIDTH,
      height: HEIGHT,
      caption: 'Patch panel',
      // An upload that sends neither field: no date, no tags, never null tags.
      takenAt: null,
      tags: [],
      // Nor a position: a photo filed with no reading says so rather than
      // claiming a place.
      point: null,
      archivedAt: null,
      archivedBy: null,
      archivedByUsername: '',
      archiveReason: '',
      nodeName: '',
      path: [],
    });
    const keys = await objectKeys(`photos/room/${roomId}/${photo.id}`);
    expect(keys).toEqual([
      `photos/room/${roomId}/${photo.id}.jpg`,
      `photos/room/${roomId}/${photo.id}.thumb.jpg`,
    ]);
    expect(await listed(`/api/rooms/${roomId}/photos`)).toContain(photo.id);
  });

  it('trusts the bytes, not the declared type, and names the stored format', async () => {
    const photo = await upload(
      `/api/racks/${rackId}/photos`,
      photoForm(
        pngHeader(WIDTH, HEIGHT),
        webpLosslessHeader(THUMB_EDGE, THUMB_EDGE),
        undefined,
        'text/html',
      ),
    );
    expect(photo.contentType).toBe('image/png');
    expect(photo.caption).toBe('');
    expect(await objectKeys(`photos/rack/${rackId}/${photo.id}`)).toEqual([
      `photos/rack/${rackId}/${photo.id}.png`,
      `photos/rack/${rackId}/${photo.id}.thumb.webp`,
    ]);
  });

  it('refuses an oversized photo with 413 and a non-image with 415', async () => {
    const huge = new Uint8Array(PHOTO_MAX_BYTES + 1);
    huge.set(jpegHeader(WIDTH, HEIGHT));
    const tooLarge = await call(`/api/items/${itemId}/photos`, {
      method: 'POST',
      body: photoForm(huge, jpegHeader(THUMB_EDGE, THUMB_EDGE)),
      cookie,
    });
    expect(tooLarge.status).toBe(HTTP_STATUS.PAYLOAD_TOO_LARGE);
    expect(await tooLarge.json()).toMatchObject({ error: 'payload_too_large' });

    const notImage = await call(`/api/items/${itemId}/photos`, {
      method: 'POST',
      body: photoForm(
        new TextEncoder().encode('<svg onload=alert(1)>'),
        jpegHeader(THUMB_EDGE, THUMB_EDGE),
      ),
      cookie,
    });
    expect(notImage.status).toBe(HTTP_STATUS.UNSUPPORTED_MEDIA_TYPE);
    expect(await notImage.json()).toMatchObject({ error: 'unsupported_media_type' });
    expect(await objectKeys(`photos/item/${itemId}/`)).toEqual([]);
  });

  it('rejects a missing thumbnail, a non-multipart body, and an unknown node', async () => {
    const noThumb = await call(`/api/rooms/${roomId}/photos`, {
      method: 'POST',
      body: photoForm(jpegHeader(WIDTH, HEIGHT), null),
      cookie,
    });
    expect(noThumb.status).toBe(HTTP_STATUS.BAD_REQUEST);
    expect(await noThumb.json()).toMatchObject({ message: 'The thumbnail is missing' });

    const json = await call(`/api/rooms/${roomId}/photos`, {
      method: 'POST',
      json: { file: 'nope' },
      cookie,
    });
    expect(json.status).toBe(HTTP_STATUS.BAD_REQUEST);

    const missing = await call(`/api/rooms/${crypto.randomUUID()}/photos`, {
      method: 'POST',
      body: jpegForm(),
      cookie,
    });
    expect(missing.status).toBe(HTTP_STATUS.NOT_FOUND);

    const wrongKind = await call(`/api/clients/${roomId}/photos`, { cookie });
    expect(wrongKind.status).toBe(HTTP_STATUS.NOT_FOUND);
  });
});

const TAKEN_AT = '2026-09-03T14:12:07.000Z';

/** An upload carrying the fields the browser reads and types beside the image. */
function taggedForm(extra: Readonly<Record<string, string>>, caption = ''): FormData {
  return photoForm(
    jpegHeader(WIDTH, HEIGHT),
    jpegHeader(THUMB_EDGE, THUMB_EDGE),
    caption,
    'image/jpeg',
    extra,
  );
}

describe('photo taken-at and tags', () => {
  it('keeps the date the camera recorded and the tags that were typed', async () => {
    const photo = await upload(
      `/api/rooms/${roomId}/photos`,
      taggedForm({ takenAt: TAKEN_AT, tags: '["before"," rack rear "]' }, 'Closet'),
    );
    expect(photo).toMatchObject({ takenAt: TAKEN_AT, tags: ['before', 'rack rear'] });
    // And reads back the same way from the node's list, not only the reply.
    const { photos } = await api<{ photos: Photo[] }>(`/api/rooms/${roomId}/photos`);
    expect(photos.find((entry) => entry.id === photo.id)).toMatchObject({
      takenAt: TAKEN_AT,
      tags: ['before', 'rack rear'],
    });
  });

  it('names the tags in the change history, and says when a copy was annotated', async () => {
    const photo = await upload(
      `/api/items/${itemId}/photos`,
      taggedForm({ tags: '["damage"]' }, 'Bent ear'),
    );
    expect(await nodeHistory(api, 'items', itemId)).toContain(
      'photo_added: Photo added: Bent ear tagged damage',
    );
    await api(`/api/photos/${photo.id}/archive`, {
      method: 'POST',
      json: { reason: PHOTO_ANNOTATED_REASON },
    });
    await upload(
      `/api/items/${itemId}/photos`,
      taggedForm({ tags: '["damage"]', annotated: PHOTO_ANNOTATED_FLAG }, 'Bent ear'),
    );
    const history = await nodeHistory(api, 'items', itemId);
    expect(history).toContain('photo_added: Annotated photo added: Bent ear tagged damage');
    expect(history).toContain(
      `photo_archived: Photo archived (Bent ear): ${PHOTO_ANNOTATED_REASON}`,
    );
  });

  it('refuses more tags than a photo may carry, and a tag longer than one', async () => {
    const many = JSON.stringify(Array.from({ length: PHOTO_TAGS_MAX + 1 }, () => 'x'));
    const long = JSON.stringify(['x'.repeat(PHOTO_TAG_MAX_LENGTH + 1)]);
    for (const tags of [many, long, '["  "]', '{"tag":"before"}', 'before']) {
      const reply = await call(`/api/rooms/${roomId}/photos`, {
        cookie,
        method: 'POST',
        body: taggedForm({ tags }),
      });
      expect(reply.status).toBe(HTTP_STATUS.BAD_REQUEST);
    }
    // The most it may carry is still accepted.
    const most = JSON.stringify(
      Array.from({ length: PHOTO_TAGS_MAX }, (_, at) => `t${String(at)}`),
    );
    const photo = await upload(`/api/rooms/${roomId}/photos`, taggedForm({ tags: most }));
    expect(photo.tags).toHaveLength(PHOTO_TAGS_MAX);
  });

  it('refuses a taken-at that is not an instant, and takes an empty one as unknown', async () => {
    for (const takenAt of ['2026-09-03T14:12:07', '2026:09:03 14:12:07', 'yesterday']) {
      const reply = await call(`/api/rooms/${roomId}/photos`, {
        cookie,
        method: 'POST',
        body: taggedForm({ takenAt }),
      });
      expect(reply.status).toBe(HTTP_STATUS.BAD_REQUEST);
    }
    const photo = await upload(`/api/rooms/${roomId}/photos`, taggedForm({ takenAt: '' }));
    expect(photo.takenAt).toBeNull();
  });
});

describe('photo location', () => {
  const POINT = { latitude: 37.77493, longitude: -122.41942, accuracyMeters: 12.5 };

  it('keeps where the photo was taken and names it in the change history', async () => {
    const photo = await upload(
      `/api/rooms/${roomId}/photos`,
      taggedForm({ point: JSON.stringify(POINT) }, 'Riser'),
    );
    expect(photo.point).toEqual(POINT);
    const { photos } = await api<{ photos: Photo[] }>(`/api/rooms/${roomId}/photos`);
    expect(photos.find((entry) => entry.id === photo.id)?.point).toEqual(POINT);
    expect(await nodeHistory(api, 'rooms', roomId)).toContain(
      'photo_added: Photo added: Riser at 37.77493, -122.41942 ±13 m',
    );
  });

  it('takes an empty field as no position rather than as a place', async () => {
    const photo = await upload(`/api/rooms/${roomId}/photos`, taggedForm({ point: '' }));
    expect(photo.point).toBeNull();
  });

  it('keeps a reading the browser gave without an accuracy', async () => {
    const photo = await upload(
      `/api/rooms/${roomId}/photos`,
      taggedForm({ point: JSON.stringify({ ...POINT, accuracyMeters: null }) }),
    );
    expect(photo.point).toEqual({ ...POINT, accuracyMeters: null });
  });

  it('refuses half a position, one off the globe, and one that is not JSON', async () => {
    const refused = [
      JSON.stringify({ latitude: 37.77493 }),
      JSON.stringify({ ...POINT, latitude: 91 }),
      JSON.stringify({ ...POINT, longitude: -181 }),
      JSON.stringify({ ...POINT, accuracyMeters: -1 }),
      '37.77,-122.41',
    ];
    for (const point of refused) {
      const reply = await call(`/api/rooms/${roomId}/photos`, {
        cookie,
        method: 'POST',
        body: taggedForm({ point }),
      });
      expect({ point, status: reply.status }).toEqual({
        point,
        status: HTTP_STATUS.BAD_REQUEST,
      });
    }
  });
});

describe('property photo timeline', () => {
  it('lists every photo under the property in taken-at order, naming where each hangs', async () => {
    const site = await createSite(api, { client: 'Timeline Co', property: 'Depot', room: 'Riser' });
    // Filed newest first on purpose: the timeline must order by the camera's
    // date, not by the order the photos were uploaded.
    await upload(
      `/api/items/${site.item}/photos`,
      taggedForm({ takenAt: '2026-09-05T16:00:00.000Z', tags: '["after"]' }, 'Switch in'),
    );
    await upload(
      `/api/rooms/${site.room}/photos`,
      taggedForm({ takenAt: '2026-09-05T08:00:00.000Z', tags: '["before"]' }, 'Empty riser'),
    );
    // No EXIF date: it falls back to when it was filed, which is now, so it
    // sorts last rather than being dropped from the order.
    const undated = await upload(`/api/properties/${site.property}/photos`, jpegForm('Front door'));

    const timeline = await api<{
      entries: {
        photo: Photo;
        placeName: string;
        roomId: string | null;
        roomName: string;
        at: string;
      }[];
      omitted: number;
    }>(`/api/properties/${site.property}/photo-timeline`);
    expect(timeline.omitted).toBe(0);
    expect(timeline.entries.map((entry) => entry.photo.caption)).toEqual([
      'Empty riser',
      'Switch in',
      'Front door',
    ]);
    expect(timeline.entries.map((entry) => entry.at)).toEqual([
      '2026-09-05T08:00:00.000Z',
      '2026-09-05T16:00:00.000Z',
      timeline.entries[2]?.photo.createdAt,
    ]);
    // Each photo names the node it hangs off, and the room it sits under; a
    // device in a rack takes the rack's room, and the property itself has none.
    expect(timeline.entries[0]).toMatchObject({ placeName: 'Riser', roomName: 'Riser' });
    expect(timeline.entries[1]).toMatchObject({
      placeName: 'Core switch',
      roomId: site.room,
      roomName: 'Riser',
    });
    expect(timeline.entries[2]).toMatchObject({
      placeName: 'Depot',
      roomId: null,
      roomName: '',
    });

    // An archived photo leaves the timeline, as it leaves every other list.
    await archive(undated.id, 'Wrong door');
    const after = await api<{ entries: { photo: Photo }[] }>(
      `/api/properties/${site.property}/photo-timeline`,
    );
    expect(after.entries.map((entry) => entry.photo.id)).not.toContain(undated.id);
  });

  it('keeps the newest photos past its cap, in time order, and pins the map from those', async () => {
    const site = await createSite(api, { client: 'Timeline Cap Co', property: 'Yard' });
    const here = JSON.stringify({ latitude: 37.77, longitude: -122.41, accuracyMeters: 5 });
    // Filed out of order on purpose: the cap follows the camera's dates.
    await upload(
      `/api/rooms/${site.room}/photos`,
      taggedForm({ takenAt: '2026-09-05T16:00:00.000Z', point: here }, 'Newest'),
    );
    await upload(
      `/api/rooms/${site.room}/photos`,
      taggedForm({ takenAt: '2026-09-05T08:00:00.000Z', point: here }, 'Oldest'),
    );
    await upload(
      `/api/rooms/${site.room}/photos`,
      taggedForm({ takenAt: '2026-09-05T12:00:00.000Z' }, 'Middle'),
    );
    const capped = await listPhotoTimeline(env.DB, site.property, 2);
    expect(capped.map((row) => row.photo.caption)).toEqual(['Middle', 'Newest']);
    // The map's numbered pins come from the same two, so the oldest is not one.
    const pinned = await listPlacedPhotos(env.DB, site.property, MAP_PHOTO_MAX_PINS, 2);
    expect(pinned.map((photo) => photo.caption)).toEqual(['Newest']);
    const all = await listPlacedPhotos(env.DB, site.property, MAP_PHOTO_MAX_PINS, 3);
    expect(all.map((photo) => photo.caption)).toEqual(['Oldest', 'Newest']);
  });

  it('answers 404 for a property that does not exist', async () => {
    const missing = await call(`/api/properties/${crypto.randomUUID()}/photo-timeline`, { cookie });
    expect(missing.status).toBe(HTTP_STATUS.NOT_FOUND);
  });

  it('refuses a scoped account another client’s timeline', async () => {
    const own = await createSite(api, { client: 'Timeline Scoped Co' });
    const foreign = await createSite(api, { client: 'Timeline Other Co' });
    const account = await addAccount(api, 'timelinescoped', SCOPED_PASSWORD, 'admin');
    await env.DB.prepare('UPDATE memberships SET client_scope = ?2 WHERE user_id = ?1')
      .bind(account.id, own.client)
      .run();
    const scoped = apiClient(await signInAs('timelinescoped', SCOPED_PASSWORD));
    const mine = await scoped<{ entries: unknown[] }>(
      `/api/properties/${own.property}/photo-timeline`,
    );
    expect(mine.entries).toEqual([]);
    // Another client's property answers the same 404 a missing one would, so
    // a scoped account cannot even tell its ids apart.
    await scoped(`/api/properties/${foreign.property}/photo-timeline`, {}, HTTP_STATUS.NOT_FOUND);
    expect(await nodeHistory(api, 'properties', own.property)).toBeDefined();
  });
});

describe('photo bytes', () => {
  it('serves the image and thumbnail privately, with an ETag that yields 304', async () => {
    const bytes = jpegHeader(WIDTH, HEIGHT);
    const thumbBytes = jpegHeader(THUMB_EDGE, THUMB_EDGE);
    const photo = await upload(`/api/items/${itemId}/photos`, photoForm(bytes, thumbBytes));

    const file = await call(`/api/photos/${photo.id}/file`, { cookie });
    expect(file.status).toBe(HTTP_STATUS.OK);
    expect(file.headers.get('Content-Type')).toBe('image/jpeg');
    expect(file.headers.get('Cache-Control')).toBe('private, max-age=31536000, immutable');
    expect(file.headers.get('Content-Disposition')).toBe('inline');
    expect(file.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(bytes);

    const thumb = await call(`/api/photos/${photo.id}/thumb`, { cookie });
    expect(thumb.status).toBe(HTTP_STATUS.OK);
    expect(new Uint8Array(await thumb.arrayBuffer())).toEqual(thumbBytes);

    const etag = file.headers.get('ETag');
    expect(etag).not.toBeNull();
    const again = await call(`/api/photos/${photo.id}/file`, {
      cookie,
      headers: { 'If-None-Match': etag ?? '' },
    });
    expect(again.status).toBe(HTTP_STATUS.NOT_MODIFIED);
  });

  it('requires the session for the bytes, and 404s an unknown photo', async () => {
    const photo = await upload(`/api/items/${itemId}/photos`, jpegForm());
    const anonymous = await call(`/api/photos/${photo.id}/file`);
    expect(anonymous.status).toBe(HTTP_STATUS.UNAUTHORIZED);
    const unknown = await call(`/api/photos/${crypto.randomUUID()}/thumb`, { cookie });
    expect(unknown.status).toBe(HTTP_STATUS.NOT_FOUND);
  });

  it('keeps serving an archived photo, with the session', async () => {
    const bytes = jpegHeader(WIDTH, HEIGHT);
    const photo = await upload(
      `/api/items/${itemId}/photos`,
      photoForm(bytes, jpegHeader(THUMB_EDGE, THUMB_EDGE)),
    );
    await archive(photo.id, 'Replaced by the newer switch');
    const file = await call(`/api/photos/${photo.id}/file`, { cookie });
    expect(file.status).toBe(HTTP_STATUS.OK);
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(bytes);
    const anonymous = await call(`/api/photos/${photo.id}/thumb`);
    expect(anonymous.status).toBe(HTTP_STATUS.UNAUTHORIZED);
  });
});

describe('photo caption', () => {
  it('updates the caption within its limit', async () => {
    const photo = await upload(`/api/rooms/${roomId}/photos`, jpegForm());
    const updated = await api<{ photo: Photo }>(`/api/photos/${photo.id}`, {
      method: 'PATCH',
      json: { caption: 'Rear of rack' },
    });
    expect(updated.photo.caption).toBe('Rear of rack');
    await api(
      `/api/photos/${photo.id}`,
      { method: 'PATCH', json: { caption: 'x'.repeat(PHOTO_CAPTION_MAX_LENGTH + 1) } },
      HTTP_STATUS.BAD_REQUEST,
    );
    await api(
      `/api/photos/${crypto.randomUUID()}`,
      { method: 'PATCH', json: { caption: 'gone' } },
      HTTP_STATUS.NOT_FOUND,
    );
  });
});

describe('photo archive', () => {
  it('records who, when, why, and the node with its path; the photo moves to the archived list', async () => {
    const site = await createSite(api, { client: 'Archive Co', room: 'Comms room' });
    const photo = await upload(`/api/rooms/${site.room}/photos`, jpegForm('Old panel'));
    const before = Date.now();
    const { photo: archived } = await archive(photo.id, '  Panel replaced in May  ');
    expect(archived).toMatchObject({
      id: photo.id,
      archivedByUsername: 'tester',
      archiveReason: 'Panel replaced in May',
      nodeName: 'Comms room',
      path: [
        { type: 'client', id: site.client, name: 'Archive Co' },
        { type: 'property', id: site.property, name: 'Studio' },
        { type: 'room', id: site.room, name: 'Comms room' },
      ],
    });
    expect(archived.archivedBy).not.toBeNull();
    expect(Date.parse(archived.archivedAt ?? '')).toBeGreaterThanOrEqual(before - 1000);

    expect(await listed(`/api/rooms/${site.room}/photos`)).toEqual([]);
    expect(await listed(`/api/rooms/${site.room}/photos?archived=1`)).toEqual([photo.id]);
    expect(await objectKeys(`photos/room/${site.room}/${photo.id}`)).toHaveLength(2);
    expect(await nodeHistory(api, 'rooms', site.room)).toContain(
      'photo_archived: Photo archived (Old panel): Panel replaced in May',
    );
    // The report shows current photos only.
    await upload(`/api/rooms/${site.room}/photos`, jpegForm('Still here'));
    const reply = await call(`/api/properties/${site.property}/report`, { cookie });
    const report = await reply.text();
    expect(report).toContain('Still here');
    expect(report).not.toContain('Old panel');
    // Archiving twice, or without a reason, is refused.
    await archive(photo.id, 'Again', HTTP_STATUS.CONFLICT);
    const second = await upload(`/api/rooms/${site.room}/photos`, jpegForm());
    await archive(second.id, ' '.repeat(3), HTTP_STATUS.BAD_REQUEST);
    await archive(
      second.id,
      'x'.repeat(PHOTO_ARCHIVE_REASON_MAX_LENGTH + 1),
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(await listed(`/api/rooms/${site.room}/photos`)).toContain(second.id);
    await archive(crypto.randomUUID(), 'Nothing there', HTTP_STATUS.NOT_FOUND);
  });

  it('lists a client’s archive newest first with whether each node still exists', async () => {
    const site = await createSite(api, { client: 'Listing Co' });
    const first = await upload(`/api/racks/${site.rack}/photos`, jpegForm('First'));
    const second = await upload(`/api/items/${site.item}/photos`, jpegForm('Second'));
    await archive(first.id, 'One');
    await archive(second.id, 'Two');
    const entries = await clientArchive(site.client);
    expect(entries.map((entry) => [entry.id, entry.nodeExists])).toEqual([
      [second.id, true],
      [first.id, true],
    ]);
    await api(`/api/items/${site.item}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    const afterDelete = await clientArchive(site.client);
    expect(afterDelete.map((entry) => entry.nodeExists)).toEqual([false, true]);
    // A current photo is not in the archive; an unknown client is not found.
    const current = await upload(`/api/racks/${site.rack}/photos`, jpegForm());
    const withCurrent = await clientArchive(site.client);
    expect(withCurrent.map((entry) => entry.id)).not.toContain(current.id);
    await api(`/api/clients/${crypto.randomUUID()}/photos/archived`, {}, HTTP_STATUS.NOT_FOUND);
  });

  it('restores an archived photo while its node exists, and refuses once it is gone', async () => {
    const site = await createSite(api, { client: 'Restore Co' });
    const photo = await upload(`/api/racks/${site.rack}/photos`, jpegForm('Front'));
    await api(`/api/photos/${photo.id}/restore`, { method: 'POST' }, HTTP_STATUS.CONFLICT);
    await archive(photo.id, 'Mistake');
    const { photo: restored } = await api<{ photo: Photo }>(`/api/photos/${photo.id}/restore`, {
      method: 'POST',
    });
    expect(restored).toMatchObject({
      archivedAt: null,
      archivedBy: null,
      archivedByUsername: '',
      archiveReason: '',
      nodeName: '',
      path: [],
    });
    expect(await listed(`/api/racks/${site.rack}/photos`)).toEqual([photo.id]);
    expect(await listed(`/api/racks/${site.rack}/photos?archived=1`)).toEqual([]);
    expect(await nodeHistory(api, 'racks', site.rack)).toContain(
      'photo_restored: Photo restored (Front)',
    );

    await api(`/api/racks/${site.rack}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    const gone = await call(`/api/photos/${photo.id}/restore`, { method: 'POST', cookie });
    expect(gone.status).toBe(HTTP_STATUS.CONFLICT);
    const body = await gone.json<{ error: string; message: string }>();
    expect(body.error).toBe(API_ERROR.CONFLICT);
    expect(body.message).toContain('no longer exists');
    await api(
      `/api/photos/${crypto.randomUUID()}/restore`,
      { method: 'POST' },
      HTTP_STATUS.NOT_FOUND,
    );
  });

  it('deletes for good only an archived photo, and only for a manager', async () => {
    const photo = await upload(`/api/rooms/${roomId}/photos`, jpegForm());
    const current = await call(`/api/photos/${photo.id}`, { method: 'DELETE', cookie });
    expect(current.status).toBe(HTTP_STATUS.CONFLICT);
    expect(await current.json()).toMatchObject({ error: API_ERROR.CONFLICT });

    await archive(photo.id, 'Blurry');
    const asUser = await call(`/api/photos/${photo.id}`, { method: 'DELETE', cookie: userCookie });
    expect(asUser.status).toBe(HTTP_STATUS.FORBIDDEN);
    expect(await asUser.json()).toMatchObject({ error: API_ERROR.FORBIDDEN });
    expect(await objectKeys(`photos/room/${roomId}/${photo.id}`)).toHaveLength(2);

    await api(`/api/photos/${photo.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    expect(await objectKeys(`photos/room/${roomId}/${photo.id}`)).toEqual([]);
    expect(await listed(`/api/rooms/${roomId}/photos?archived=1`)).not.toContain(photo.id);
    expect(await nodeHistory(api, 'rooms', roomId)).toContain(
      'photo_removed: Photo deleted for good',
    );
    await api(`/api/photos/${photo.id}`, { method: 'DELETE' }, HTTP_STATUS.NOT_FOUND);
  });

  it('lets a user archive and restore, which needs no special role', async () => {
    const photo = await upload(`/api/rooms/${roomId}/photos`, jpegForm());
    const asUser = apiClient(userCookie);
    const { photo: archived } = await asUser<{ photo: Photo }>(`/api/photos/${photo.id}/archive`, {
      method: 'POST',
      json: { reason: 'Superseded' },
    });
    expect(archived.archivedByUsername).toBe('photographer');
    await asUser(`/api/photos/${photo.id}/restore`, { method: 'POST' });
    expect(await listed(`/api/rooms/${roomId}/photos`)).toContain(photo.id);
  });
});

describe('property photos', () => {
  it('hang off a property, appear in its report, and are archived with the property', async () => {
    const site = await createSite(api, { client: 'Property Co', property: 'Photographed' });
    const photo = await upload(`/api/properties/${site.property}/photos`, jpegForm('Street front'));
    expect(photo.nodeType).toBe('property');
    expect(await listed(`/api/properties/${site.property}/photos`)).toEqual([photo.id]);
    expect(await api<CascadeCounts>(`/api/properties/${site.property}/counts`)).toMatchObject({
      photos: 1,
    });
    expect(await api<CascadeCounts>(`/api/clients/${site.client}/counts`)).toMatchObject({
      photos: 1,
    });
    const report = await call(`/api/properties/${site.property}/report`, { cookie });
    expect(await report.text()).toContain('Street front');
    await api(`/api/properties/${site.property}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    expect(await objectKeys(`photos/property/${site.property}/`)).toHaveLength(2);
    expect(await clientArchive(site.client)).toMatchObject([
      {
        id: photo.id,
        nodeExists: false,
        nodeName: 'Photographed',
        archivedByUsername: 'tester',
        archiveReason: 'Property "Photographed" deleted',
        path: [
          { type: 'client', id: site.client, name: 'Property Co' },
          { type: 'property', id: site.property, name: 'Photographed' },
        ],
      },
    ]);
  });
});

describe('photos on cable runs and clients', () => {
  it('hang off a drop, show in the report under its label, and are archived when the drop goes', async () => {
    const site = await createSite(api, { client: 'Drop Photo Co' });
    const { drop } = await api<{ drop: CableDrop }>(
      `/api/rooms/${site.room}/drops`,
      {
        method: 'POST',
        json: {
          label: 'D-05',
          lengthValue: null,
          lengthUnit: 'ft',
          cableType: 'cat6',
          terminationType: 'rj45_keystone',
          fromLocationText: '',
          fromNode: null,
        },
      },
      HTTP_STATUS.CREATED,
    );
    const photo = await upload(`/api/drops/${drop.id}/photos`, jpegForm('Jack as terminated'));
    expect(photo.nodeType).toBe('drop');
    expect(await listed(`/api/drops/${drop.id}/photos`)).toEqual([photo.id]);
    expect(await objectKeys(`photos/drop/${drop.id}/${photo.id}`)).toHaveLength(2);
    expect(await api<CascadeCounts>(`/api/rooms/${site.room}/counts`)).toMatchObject({
      drops: 1,
      photos: 1,
    });
    expect(await nodeHistory(api, 'drops', drop.id)).toContain(
      'photo_added: Photo added: Jack as terminated',
    );
    const reply = await call(`/api/properties/${site.property}/report`, { cookie });
    const report = await reply.text();
    expect(report).toContain('Photos: D-05');
    expect(report).toContain('Jack as terminated');

    await api(`/api/drops/${drop.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    expect(await objectKeys(`photos/drop/${drop.id}/${photo.id}`)).toHaveLength(2);
    expect(await clientArchive(site.client)).toMatchObject([
      {
        id: photo.id,
        nodeExists: false,
        nodeName: 'D-05',
        archiveReason: 'Cable run "D-05" deleted',
        path: [
          { type: 'client', id: site.client },
          { type: 'property', id: site.property },
          { type: 'room', id: site.room },
          { type: 'drop', id: drop.id, name: 'D-05' },
        ],
      },
    ]);
    await api(`/api/photos/${photo.id}/restore`, { method: 'POST' }, HTTP_STATUS.CONFLICT);
  });

  it('hang off a client, head its report, and are archived with the client', async () => {
    const site = await createSite(api, { client: 'Client Photo Co' });
    const photo = await upload(`/api/clients/${site.client}/photos`, jpegForm('Signed contract'));
    expect(photo.nodeType).toBe('client');
    expect(await listed(`/api/clients/${site.client}/photos`)).toEqual([photo.id]);
    expect(await api<CascadeCounts>(`/api/clients/${site.client}/counts`)).toMatchObject({
      photos: 1,
    });
    // The property's own report reaches no higher than the property.
    const clientReply = await call(`/api/clients/${site.client}/report`, { cookie });
    expect(await clientReply.text()).toContain('Signed contract');
    const propertyReply = await call(`/api/properties/${site.property}/report`, { cookie });
    expect(await propertyReply.text()).not.toContain('Signed contract');
    await archive(photo.id, 'Renewed');
    expect(await clientArchive(site.client)).toMatchObject([{ id: photo.id, nodeExists: true }]);
    await api(`/api/photos/${photo.id}/restore`, { method: 'POST' });

    await api(`/api/clients/${site.client}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    const row = await env.DB.prepare(
      'SELECT archive_reason, node_name, client_id FROM photos WHERE id = ?1',
    )
      .bind(photo.id)
      .first<{ archive_reason: string; node_name: string; client_id: string }>();
    expect(row).toEqual({
      archive_reason: 'Client "Client Photo Co" deleted',
      node_name: 'Client Photo Co',
      client_id: site.client,
    });
  });
});

describe('cascade', () => {
  it('counts current photos beneath a node and archives them, bytes kept, with the node', async () => {
    const site = await createSite(api, { client: 'Cascade Co', item: 'Core switch' });
    await upload(`/api/rooms/${site.room}/photos`, jpegForm('Room'));
    const rackPhoto = await upload(`/api/racks/${site.rack}/photos`, jpegForm('Rack'));
    const itemPhoto = await upload(`/api/items/${site.item}/photos`, jpegForm('Item'));
    const already = await upload(`/api/items/${site.item}/photos`, jpegForm('Already'));
    await archive(already.id, 'Earlier');

    expect(await api<CascadeCounts>(`/api/rooms/${site.room}/counts`)).toMatchObject({
      racks: 1,
      items: 1,
      photos: 3,
    });
    expect(await api<CascadeCounts>(`/api/racks/${site.rack}/counts`)).toMatchObject({
      items: 1,
      photos: 2,
    });
    expect(await api<CascadeCounts>(`/api/items/${site.item}/counts`)).toMatchObject({
      photos: 1,
    });

    await api(`/api/items/${site.item}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    expect(await objectKeys(`photos/item/${site.item}/`)).toHaveLength(4);
    expect(await api<CascadeCounts>(`/api/racks/${site.rack}/counts`)).toMatchObject({
      items: 0,
      photos: 1,
    });
    const afterItem = await clientArchive(site.client);
    expect(afterItem.find((entry) => entry.id === itemPhoto.id)).toMatchObject({
      nodeExists: false,
      nodeName: 'Core switch',
      archivedByUsername: 'tester',
      archiveReason: 'Device "Core switch" deleted',
      path: [
        { type: 'client', id: site.client },
        { type: 'property', id: site.property },
        { type: 'room', id: site.room },
        { type: 'rack', id: site.rack },
        { type: 'item', id: site.item, name: 'Core switch' },
      ],
    });
    // The photo archived earlier keeps its own record.
    expect(afterItem.find((entry) => entry.id === already.id)).toMatchObject({
      archiveReason: 'Earlier',
    });

    await api(`/api/rooms/${site.room}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    expect(await objectKeys(`photos/room/${site.room}/`)).toHaveLength(2);
    expect(await objectKeys(`photos/rack/${site.rack}/`)).toHaveLength(2);
    await api(`/api/racks/${site.rack}/photos`, {}, HTTP_STATUS.NOT_FOUND);
    const afterRoom = await clientArchive(site.client);
    expect(afterRoom).toHaveLength(4);
    expect(afterRoom.find((entry) => entry.id === rackPhoto.id)).toMatchObject({
      nodeName: 'Rack A',
      archiveReason: 'Room "Closet" deleted',
    });
    expect(await nodeHistory(api, 'clients', site.client)).toContain(
      'deleted: Removed with 1 rack, 2 photos',
    );
  });

  it('archives every photo under a client when the client itself goes; the rows keep the client id', async () => {
    const site = await createSite(api, { client: 'Whole Co' });
    const photo = await upload(`/api/rooms/${site.room}/photos`, jpegForm());
    await api(`/api/clients/${site.client}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    expect(await objectKeys(`photos/room/${site.room}/${photo.id}`)).toHaveLength(2);
    // The client is gone, so its archive list is too; the row stays for a manager's DELETE.
    await api(`/api/clients/${site.client}/photos/archived`, {}, HTTP_STATUS.NOT_FOUND);
    const row = await env.DB.prepare(
      'SELECT client_id, archive_reason, node_name FROM photos WHERE id = ?1',
    )
      .bind(photo.id)
      .first<{ client_id: string; archive_reason: string; node_name: string }>();
    expect(row).toEqual({
      client_id: site.client,
      archive_reason: 'Client "Whole Co" deleted',
      node_name: 'Closet',
    });
    await api(`/api/photos/${photo.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    expect(await objectKeys(`photos/room/${site.room}/${photo.id}`)).toEqual([]);
  });
});
