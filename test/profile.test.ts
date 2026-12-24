// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import * as z from 'zod/mini';
import {
  AVATAR_MAX_BYTES,
  DISPLAY_NAME_MAX_LENGTH,
  HTTP_STATUS,
  PHONE_MAX_LENGTH,
} from '../shared/constants.ts';
import { avatarHref, shownName, userEnvelopeSchema } from '../shared/schemas/user.ts';
import { type ApiClient, apiClient, call, login, sessionTokenFrom } from './helpers.ts';
import { jpegHeader, pngHeader } from './images.ts';
import { photoForm } from './site.ts';
import type { AuditEvent } from '../shared/schemas/audit.ts';
import type { User } from '../shared/schemas/user.ts';

// Profiles (migration 0024): a display name, a title, a phone number, and a
// picture kept in the photos bucket and served only with a session.

const PASSWORD = 'profile-account-phrase-77';
const SIDE = 64;

let owner: ApiClient;
let me: ApiClient;
let memberCookie = '';
let member: User;

async function objectsUnder(prefix: string): Promise<string[]> {
  const listed = await env.PHOTOS.list({ prefix });
  return listed.objects.map((object) => object.key);
}

beforeAll(async () => {
  owner = apiClient(await login());
  ({ user: member } = await owner<{ user: User }>(
    '/api/users',
    {
      method: 'POST',
      json: {
        username: 'profile-user',
        email: '',
        role: 'user',
        password: PASSWORD,
        mustChangePassword: false,
      },
    },
    HTTP_STATUS.CREATED,
  ));
  const signedIn = await call('/api/auth/login', {
    method: 'POST',
    json: { username: 'profile-user', password: PASSWORD },
  });
  memberCookie = sessionTokenFrom(signedIn);
  me = apiClient(memberCookie);
});

describe('profile fields', () => {
  it('start blank, are set by the account, trimmed, and bounded', async () => {
    expect(member).toMatchObject({ displayName: '', title: '', phone: '', avatarUpdatedAt: null });
    expect(shownName(member)).toBe('profile-user');
    const { user } = await me<{ user: User }>('/api/users/me', {
      method: 'PATCH',
      json: { displayName: '  Pat Example ', title: 'Field technician', phone: '+1 555 0100' },
    });
    expect(user).toMatchObject({
      displayName: 'Pat Example',
      title: 'Field technician',
      phone: '+1 555 0100',
      email: '',
    });
    expect(shownName(user)).toBe('Pat Example');
    // A partial patch leaves the rest alone; the audit row names what changed.
    const { user: emailed } = await me<{ user: User }>('/api/users/me', {
      method: 'PATCH',
      json: { email: 'pat@example.com', currentPassword: PASSWORD },
    });
    expect(emailed).toMatchObject({ displayName: 'Pat Example', email: 'pat@example.com' });
    await me(
      '/api/users/me',
      { method: 'PATCH', json: { displayName: 'x'.repeat(DISPLAY_NAME_MAX_LENGTH + 1) } },
      HTTP_STATUS.BAD_REQUEST,
    );
    await me(
      '/api/users/me',
      { method: 'PATCH', json: { phone: '1'.repeat(PHONE_MAX_LENGTH + 1) } },
      HTTP_STATUS.BAD_REQUEST,
    );
    await me(
      '/api/users/me',
      { method: 'PATCH', json: { role: 'admin' } },
      HTTP_STATUS.BAD_REQUEST,
    );
    const { events } = await owner<{ events: AuditEvent[] }>('/api/audit');
    const mine = events.filter(
      (event) => event.actorId === member.id && event.action === 'user_updated',
    );
    expect(mine.map((event) => event.detail)).toEqual(['email', 'display name, title, phone']);
    // Managers see the profile in the account list.
    const { users } = await owner<{ users: User[] }>('/api/users');
    expect(users.find((entry) => entry.id === member.id)).toMatchObject({
      displayName: 'Pat Example',
      title: 'Field technician',
    });
  });
});

describe('the picture', () => {
  it('is uploaded, served with a session, replaced (the old object goes), and removed', async () => {
    const uploaded = await call('/api/users/me/avatar', {
      method: 'PUT',
      cookie: memberCookie,
      body: photoForm(jpegHeader(SIDE, SIDE), null),
    });
    expect(uploaded.status).toBe(HTTP_STATUS.OK);
    const { user: withPicture } = z.parse(userEnvelopeSchema, await uploaded.json());
    expect(withPicture.avatarUpdatedAt).not.toBeNull();
    const href = avatarHref(withPicture) ?? '';
    expect(href).toBe(
      `/api/users/${member.id}/avatar?v=${encodeURIComponent(withPicture.avatarUpdatedAt ?? '')}`,
    );
    const keys = await objectsUnder(`avatars/${member.id}/`);
    expect(keys).toHaveLength(1);

    const anonymous = await call(href);
    expect(anonymous.status).toBe(HTTP_STATUS.UNAUTHORIZED);
    const served = await call(href, { cookie: await login() });
    expect(served.status).toBe(HTTP_STATUS.OK);
    expect(served.headers.get('Content-Type')).toBe('image/jpeg');
    expect(served.headers.get('Cache-Control')).toContain('immutable');
    expect(served.headers.get('Content-Disposition')).toBe('inline');
    expect(new Uint8Array(await served.arrayBuffer())).toEqual(jpegHeader(SIDE, SIDE));

    const replaced = await call('/api/users/me/avatar', {
      method: 'PUT',
      cookie: memberCookie,
      body: photoForm(pngHeader(SIDE, SIDE), null, undefined, 'image/png'),
    });
    expect(replaced.status).toBe(HTTP_STATUS.OK);
    const { user: withPng } = z.parse(userEnvelopeSchema, await replaced.json());
    expect(withPng.avatarUpdatedAt).not.toBe(withPicture.avatarUpdatedAt);
    const after = await objectsUnder(`avatars/${member.id}/`);
    expect(after).toHaveLength(1);
    expect(after).not.toEqual(keys);
    const png = await call(avatarHref(withPng) ?? '', { cookie: memberCookie });
    expect(png.headers.get('Content-Type')).toBe('image/png');

    const removed = await me<{ user: User }>('/api/users/me/avatar', { method: 'DELETE' });
    expect(removed.user.avatarUpdatedAt).toBeNull();
    expect(avatarHref(removed.user)).toBeNull();
    expect(await objectsUnder(`avatars/${member.id}/`)).toEqual([]);
    const gone = await call(`/api/users/${member.id}/avatar`, { cookie: memberCookie });
    expect(gone.status).toBe(HTTP_STATUS.NOT_FOUND);
    await me('/api/users/me/avatar', { method: 'DELETE' }, HTTP_STATUS.NOT_FOUND);
  });

  it('refuses a missing part, a non-image, and an oversized one', async () => {
    const missing = await call('/api/users/me/avatar', {
      method: 'PUT',
      cookie: memberCookie,
      body: photoForm(null, null),
    });
    expect(missing.status).toBe(HTTP_STATUS.BAD_REQUEST);
    const text = await call('/api/users/me/avatar', {
      method: 'PUT',
      cookie: memberCookie,
      body: photoForm(new TextEncoder().encode('<svg onload=alert(1)>'), null),
    });
    expect(text.status).toBe(HTTP_STATUS.UNSUPPORTED_MEDIA_TYPE);
    const huge = await call('/api/users/me/avatar', {
      method: 'PUT',
      cookie: memberCookie,
      body: photoForm(new Uint8Array(AVATAR_MAX_BYTES + 1), null),
    });
    expect(huge.status).toBe(HTTP_STATUS.PAYLOAD_TOO_LARGE);
  });

  it('goes with the account when a manager removes it', async () => {
    const { user: temp } = await owner<{ user: User }>(
      '/api/users',
      {
        method: 'POST',
        json: {
          username: 'profile-temp',
          email: '',
          role: 'user',
          password: PASSWORD,
          mustChangePassword: false,
        },
      },
      HTTP_STATUS.CREATED,
    );
    const tempCookie = sessionTokenFrom(
      await call('/api/auth/login', {
        method: 'POST',
        json: { username: 'profile-temp', password: PASSWORD },
      }),
    );
    await call('/api/users/me/avatar', {
      method: 'PUT',
      cookie: tempCookie,
      body: photoForm(jpegHeader(SIDE, SIDE), null),
    });
    expect(await objectsUnder(`avatars/${temp.id}/`)).toHaveLength(1);
    await owner(`/api/users/${temp.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    expect(await objectsUnder(`avatars/${temp.id}/`)).toEqual([]);
  });
});
