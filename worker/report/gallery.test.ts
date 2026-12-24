// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { buildGalleryHtml, type GalleryInput, type GalleryPhoto } from './gallery.ts';

// The shared photo gallery's HTML. Everything a viewer typed — a caption, a
// tag, the name of the node the photo hangs off — is theirs, so every case
// below has its escaped negative.

const PHOTO: GalleryPhoto = {
  caption: 'Front "view"',
  placeName: 'Server closet',
  takenAt: '2026-09-03T14:12:07.000Z',
  point: { latitude: 37.77493, longitude: -122.41942, accuracyMeters: 12 },
  tags: ['before', 'rack rear'],
  dataUri: 'data:image/jpeg;base64,AAAA',
  width: 320,
  height: 240,
};

function input(over: Partial<GalleryInput> = {}): GalleryInput {
  return {
    appName: 'Northwind Docs',
    title: 'Clinic',
    banner: 'Shared read-only copy · expires 2026-10-01 00:00',
    photos: [PHOTO],
    omitted: 0,
    reportHref: '/share/abc123',
    ...over,
  };
}

describe('buildGalleryHtml', () => {
  it('prints each photo with its caption, place, date, position, and tags', () => {
    const html = buildGalleryHtml(input());
    expect(html).toContain('<h1>Clinic — photos</h1>');
    expect(html).toContain('Shared read-only copy');
    expect(html).toContain('<img src="data:image/jpeg;base64,AAAA"');
    expect(html).toContain('<p class="place">Server closet</p>');
    expect(html).toContain('Taken 2026-09-03 14:12');
    expect(html).toContain('37.77493, -122.41942 ±12 m');
    expect(html).toContain('before · rack rear');
    expect(html).toContain('1 photo');
    expect(html).toContain('<a href="/share/abc123">Back to the report</a>');
    // A shared copy names what the app records about its viewer, and how it is built for everyone.
    expect(html).toContain('<a href="/privacy">Privacy notice</a>');
    expect(html).toContain('<a href="/accessibility">Accessibility</a>');
    expect(buildGalleryHtml(input({ banner: '' }))).not.toContain('href="/privacy"');
  });

  it('paints with the report’s palette: light on paper, dark only on a dark screen', () => {
    const html = buildGalleryHtml(input());
    expect(html).toContain('@media screen and (prefers-color-scheme: dark)');
    expect(html).toContain('color: var(--text); background: var(--bg); }');
    expect(html).not.toContain('color: #1c2430');
  });

  it('escapes every value a person typed, in the caption, the place, and the tags', () => {
    const html = buildGalleryHtml(
      input({
        title: 'Acme <Dental>',
        photos: [
          {
            ...PHOTO,
            caption: '<script>alert(1)</script>',
            placeName: 'Closet & "store"',
            tags: ['<b>bold</b>'],
          },
        ],
      }),
    );
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('Closet &amp; &quot;store&quot;');
    expect(html).toContain('&lt;b&gt;bold&lt;/b&gt;');
    expect(html).toContain('Acme &lt;Dental&gt;');
  });

  it('names the place as the alt text when a photo has no caption, and leaves the caption off', () => {
    const html = buildGalleryHtml(input({ photos: [{ ...PHOTO, caption: '' }] }));
    expect(html).not.toContain('<figcaption>');
    expect(html).toContain('alt="Server closet"');
  });

  it('leaves the position and the tags off a photo that carries none', () => {
    const html = buildGalleryHtml(input({ photos: [{ ...PHOTO, point: null, tags: [] }] }));
    expect(html).not.toContain('class="where"');
    expect(html).not.toContain('class="tags"');
    // The date is always said, even when the file carried none.
    expect(html).toContain('class="when"');
  });

  it('says how many more the property holds, and says so when it holds none', () => {
    expect(buildGalleryHtml(input({ omitted: 7 }))).toContain(
      '7 more are in the app but not in this gallery',
    );
    expect(buildGalleryHtml(input())).not.toContain('more are in the app');
    const empty = buildGalleryHtml(input({ photos: [], omitted: 0 }));
    expect(empty).toContain('No photos have been filed at this property yet.');
    expect(empty).toContain('0 photos');
  });

  it('fetches nothing: every picture is a data URI and there is no script', () => {
    const html = buildGalleryHtml(input());
    expect(html).not.toContain('<script');
    expect(html).not.toContain('src="http');
    expect(html).toContain('noindex, nofollow');
  });
});
