// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import * as z from 'zod/mini';
import {
  PHOTO_ARCHIVE_REASON_MAX_LENGTH,
  PHOTO_TAG_MAX_LENGTH,
  PHOTO_TAGS_MAX,
} from '../constants.ts';
import { formatClock } from '../date-format.ts';
import {
  archivedPhotoSchema,
  archiveInputSchema,
  formatPhotoPoint,
  formatTakenAt,
  photoPointLinks,
  photoSchema,
  pointFieldSchema,
  takenAtFieldSchema,
} from './photo.ts';

const current = {
  id: crypto.randomUUID(),
  nodeType: 'room',
  nodeId: crypto.randomUUID(),
  contentType: 'image/jpeg',
  sizeBytes: 1234,
  width: 640,
  height: 480,
  caption: '',
  takenAt: null,
  tags: [],
  point: null,
  createdAt: '2026-09-04T00:00:00.000Z',
  archivedAt: null,
  archivedBy: null,
  archivedByUsername: '',
  archiveReason: '',
  nodeName: '',
  path: [],
};

describe('archiveInputSchema', () => {
  it('trims the reason and refuses a blank or overlong one', () => {
    expect(z.parse(archiveInputSchema, { reason: '  Replaced  ' })).toEqual({
      reason: 'Replaced',
    });
    expect(z.safeParse(archiveInputSchema, { reason: ' '.repeat(3) }).success).toBe(false);
    expect(z.safeParse(archiveInputSchema, {}).success).toBe(false);
    expect(
      z.safeParse(archiveInputSchema, { reason: 'x'.repeat(PHOTO_ARCHIVE_REASON_MAX_LENGTH + 1) })
        .success,
    ).toBe(false);
    expect(z.safeParse(archiveInputSchema, { reason: 'ok', extra: 1 }).success).toBe(false);
  });
});

describe('photoSchema', () => {
  it('carries the archive record with the node path, current or archived', () => {
    expect(z.safeParse(photoSchema, current).success).toBe(true);
    const archived = {
      ...current,
      archivedAt: '2026-09-04T01:00:00.000Z',
      archivedBy: crypto.randomUUID(),
      archivedByUsername: 'randy',
      archiveReason: 'Panel replaced',
      nodeName: 'Closet',
      path: [{ type: 'client', id: crypto.randomUUID(), name: 'Acme' }],
    };
    expect(z.safeParse(photoSchema, archived).success).toBe(true);
    expect(z.safeParse(photoSchema, { ...archived, path: [{ type: 'client' }] }).success).toBe(
      false,
    );
    const { archivedAt: _archivedAt, ...withoutRecord } = current;
    expect(z.safeParse(photoSchema, withoutRecord).success).toBe(false);
  });

  it('lists a client’s archive with whether each node still exists', () => {
    expect(z.safeParse(archivedPhotoSchema, { ...current, nodeExists: false }).success).toBe(true);
    expect(z.safeParse(archivedPhotoSchema, current).success).toBe(false);
  });

  it('carries the taken-at date and the tags, and refuses too many or too long', () => {
    const tagged = { ...current, takenAt: '2026-09-03T14:12:07.000Z', tags: ['before', 'damage'] };
    expect(z.safeParse(photoSchema, tagged).success).toBe(true);
    expect(
      z.safeParse(photoSchema, {
        ...current,
        tags: Array.from({ length: PHOTO_TAGS_MAX }, () => 'x'),
      }).success,
    ).toBe(true);
    expect(
      z.safeParse(photoSchema, {
        ...current,
        tags: Array.from({ length: PHOTO_TAGS_MAX + 1 }, () => 'x'),
      }).success,
    ).toBe(false);
    expect(
      z.safeParse(photoSchema, { ...current, tags: ['x'.repeat(PHOTO_TAG_MAX_LENGTH + 1)] })
        .success,
    ).toBe(false);
    expect(z.safeParse(photoSchema, { ...current, tags: [' '] }).success).toBe(false);
    expect(z.safeParse(photoSchema, { ...current, tags: 'before' }).success).toBe(false);
  });
});

describe('pointFieldSchema', () => {
  const point = { latitude: 37.77493, longitude: -122.41942, accuracyMeters: 12 };

  it('accepts a whole position, with or without an accuracy, and null for none', () => {
    expect(z.parse(pointFieldSchema, point)).toEqual(point);
    expect(z.parse(pointFieldSchema, { ...point, accuracyMeters: null })).toEqual({
      ...point,
      accuracyMeters: null,
    });
    expect(z.parse(pointFieldSchema, null)).toBeNull();
  });

  it('refuses half a position, a coordinate off the globe, or a negative accuracy', () => {
    const { longitude: _longitude, ...half } = point;
    expect(z.safeParse(pointFieldSchema, half).success).toBe(false);
    expect(z.safeParse(pointFieldSchema, { ...point, latitude: 90.1 }).success).toBe(false);
    expect(z.safeParse(pointFieldSchema, { ...point, latitude: -90.1 }).success).toBe(false);
    expect(z.safeParse(pointFieldSchema, { ...point, longitude: 180.1 }).success).toBe(false);
    expect(z.safeParse(pointFieldSchema, { ...point, longitude: -180.1 }).success).toBe(false);
    expect(z.safeParse(pointFieldSchema, { ...point, accuracyMeters: -1 }).success).toBe(false);
    expect(z.safeParse(pointFieldSchema, { ...point, latitude: '37' }).success).toBe(false);
  });

  it('carries the position on a photo, and lets a photo have none', () => {
    expect(z.safeParse(photoSchema, { ...current, point }).success).toBe(true);
    expect(z.safeParse(photoSchema, { ...current, point: { latitude: 1 } }).success).toBe(false);
    const { point: _point, ...withoutPoint } = current;
    expect(z.safeParse(photoSchema, withoutPoint).success).toBe(false);
  });
});

describe('formatPhotoPoint', () => {
  it('writes the reading with its accuracy, and says when none was recorded', () => {
    expect(
      formatPhotoPoint({ latitude: 37.77493, longitude: -122.41942, accuracyMeters: 12.4 }),
    ).toBe('37.77493, -122.41942 ±12 m');
    expect(formatPhotoPoint({ latitude: 0, longitude: 0, accuracyMeters: null })).toBe(
      '0.00000, 0.00000',
    );
    expect(formatPhotoPoint(null)).toBe('Location not recorded');
  });
});

describe('photoPointLinks', () => {
  it('opens the coordinates in a maps app, carrying no address text', () => {
    const links = photoPointLinks({ latitude: 51.5, longitude: -0.12, accuracyMeters: null });
    expect(links.map((link) => link.label)).toEqual(['Google Maps', 'Apple Maps']);
    for (const link of links) {
      expect(link.href).toContain('51.5%2C-0.12');
    }
  });
});

describe('takenAtFieldSchema', () => {
  it('accepts an ISO instant or an empty field, and nothing in between', () => {
    expect(z.parse(takenAtFieldSchema, '2026-09-03T14:12:07.000Z')).toBe(
      '2026-09-03T14:12:07.000Z',
    );
    expect(z.parse(takenAtFieldSchema, '')).toBe('');
    // A local time, a date alone, a shape the Date constructor cannot
    // round-trip, and text: each is a client that got it wrong.
    expect(z.safeParse(takenAtFieldSchema, '2026-09-03T14:12:07').success).toBe(false);
    expect(z.safeParse(takenAtFieldSchema, '2026-09-03').success).toBe(false);
    expect(z.safeParse(takenAtFieldSchema, '2026:09:03 14:12:07').success).toBe(false);
    expect(z.safeParse(takenAtFieldSchema, 'yesterday').success).toBe(false);
  });
});

describe('formatTakenAt', () => {
  it('shows the camera’s reading to the minute, and says so when there is none', () => {
    expect(formatTakenAt('2026-09-03T14:12:07.000Z')).toBe('Taken 2026-09-03 14:12');
    expect(formatTakenAt(null)).toBe('Date unknown');
  });

  it('writes the reading as a page’s reader’s locale does when the page asks, as the camera showed it', () => {
    const shown = formatClock('2026-09-03T14:12:07.000Z');
    expect(formatTakenAt('2026-09-03T14:12:07.000Z', formatClock)).toBe(`Taken ${shown}`);
    expect(shown).not.toContain('2026-09-03');
    expect(formatTakenAt(null, formatClock)).toBe('Date unknown');
  });
});
