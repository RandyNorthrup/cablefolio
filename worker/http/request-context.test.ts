// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { loggedPath } from './request-context.ts';

// What the request log line keeps of a path: everything but a link's secret,
// which is cut to the prefix the audit log and the manager's list use.

const SECRET = `${'abcDEF0123456789'.repeat(2)}abcDEF01234`;

describe('loggedPath', () => {
  it('cuts a share link and a one-time link to the first characters of the secret', () => {
    expect(loggedPath(`/share/${SECRET}`)).toBe('/share/abcDEF01…');
    expect(loggedPath(`/share/${SECRET}/photos`)).toBe('/share/abcDEF01…/photos');
    expect(loggedPath(`/share/once/${SECRET}`)).toBe('/share/once/abcDEF01…');
    expect(loggedPath(`/share/once/${SECRET}`)).not.toContain(SECRET);
  });

  it.each(['', '/note', '/photo', '/drop', '/file'])(
    'cuts a guest pass to the first characters of its secret (%s)',
    (rest) => {
      const logged = loggedPath(`/share/guest/${SECRET}${rest}`);
      expect(logged).toBe(`/share/guest/abcDEF01…${rest}`);
      expect(logged).not.toContain(SECRET);
    },
  );

  it('cuts an unsubscribe link to the first characters of its token', () => {
    const logged = loggedPath(`/share/unsubscribe/${SECRET}.${SECRET}`);
    expect(logged).toBe('/share/unsubscribe/abcDEF01…');
    expect(logged).not.toContain(SECRET);
  });

  it('cuts the secret of a link kind it does not know, and one behind a doubled or encoded part', () => {
    for (const path of [
      `/share/upload/${SECRET}`,
      `/share/upload/${SECRET}/confirm/${SECRET}`,
      `/share//${SECRET}`,
      `/share/%67uest/${SECRET}`,
    ]) {
      expect(loggedPath(path)).not.toContain(SECRET);
    }
  });

  it('keeps a printed tag whole: it names a record, and opens nothing by itself', () => {
    const tag = '/share/tag/items/4b1f7c1e-6a52-4c1c-9a52-0d2f3a4b5c6d';
    expect(loggedPath(tag)).toBe(tag);
  });

  it('leaves every other path as it is', () => {
    expect(loggedPath('/api/clients/abc')).toBe('/api/clients/abc');
    expect(loggedPath('/api/shares/abc')).toBe('/api/shares/abc');
    expect(loggedPath('/sharecropper')).toBe('/sharecropper');
  });
});
