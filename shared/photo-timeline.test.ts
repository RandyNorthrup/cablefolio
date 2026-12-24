// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import {
  ALL_PHOTOS,
  filterTimeline,
  pairForCompare,
  placedEntries,
  timelineDays,
  timelineRooms,
  timelineRoomSuffix,
  timelineTags,
} from './photo-timeline.ts';
import type { Photo, PhotoTimelineEntry } from './schemas/photo.ts';

// The property photo timeline. Every case has its negative: a filter that keeps
// nothing, a day that is not the same day, a pair chosen backwards, a photo
// with no position.

const BASE: Photo = {
  id: 'p0',
  nodeType: 'room',
  nodeId: 'room-1',
  contentType: 'image/jpeg',
  sizeBytes: 10,
  width: 4,
  height: 3,
  caption: '',
  takenAt: null,
  tags: [],
  point: null,
  createdAt: '2026-09-01T00:00:00.000Z',
  archivedAt: null,
  archivedBy: null,
  archivedByUsername: '',
  archivedByDisplayName: '',
  archiveReason: '',
  nodeName: '',
  path: [],
};

interface EntryOver {
  readonly placeName?: string;
  readonly roomId?: string | null;
  readonly roomName?: string;
  readonly photo?: Partial<Photo>;
}

function entry(id: string, at: string, over: EntryOver = {}): PhotoTimelineEntry {
  return {
    photo: { ...BASE, id, ...over.photo },
    placeName: over.placeName ?? 'Closet',
    roomId: over.roomId === undefined ? 'room-1' : over.roomId,
    roomName: over.roomName ?? 'Closet',
    at,
  };
}

const RISER = entry('a', '2026-09-01T09:00:00.000Z', {
  placeName: 'Riser',
  roomId: 'room-2',
  roomName: 'Riser',
  photo: { tags: ['before'] },
});
const CLOSET_MORNING = entry('b', '2026-09-01T11:00:00.000Z', { photo: { tags: ['before'] } });
const CLOSET_LATER = entry('c', '2026-09-03T08:00:00.000Z', { photo: { tags: ['after'] } });
const ENTRIES = [RISER, CLOSET_MORNING, CLOSET_LATER];

describe('filterTimeline', () => {
  it('keeps everything by default, and narrows by room and by tag', () => {
    expect(filterTimeline(ENTRIES, ALL_PHOTOS)).toEqual(ENTRIES);
    expect(filterTimeline(ENTRIES, { roomId: 'room-2', tag: '' })).toEqual([RISER]);
    expect(filterTimeline(ENTRIES, { roomId: '', tag: 'after' })).toEqual([CLOSET_LATER]);
    expect(filterTimeline(ENTRIES, { roomId: 'room-1', tag: 'before' })).toEqual([CLOSET_MORNING]);
  });

  it('keeps nothing when the room and the tag do not meet', () => {
    expect(filterTimeline(ENTRIES, { roomId: 'room-2', tag: 'after' })).toEqual([]);
    expect(filterTimeline(ENTRIES, { roomId: 'room-9', tag: '' })).toEqual([]);
    expect(filterTimeline(ENTRIES, { roomId: '', tag: 'damage' })).toEqual([]);
  });
});

describe('timelineRooms and timelineTags', () => {
  it('offers only the rooms and tags the photos actually carry', () => {
    expect(timelineRooms(ENTRIES)).toEqual([
      { id: 'room-2', name: 'Riser' },
      { id: 'room-1', name: 'Closet' },
    ]);
    expect(timelineTags(ENTRIES)).toEqual(['after', 'before']);
  });

  it('offers no room for a photo on the property itself, and no tag when none are used', () => {
    const onProperty = entry('d', '2026-09-02T00:00:00.000Z', {
      placeName: 'Main site',
      roomId: null,
      roomName: '',
    });
    expect(timelineRooms([onProperty])).toEqual([]);
    expect(timelineTags([onProperty])).toEqual([]);
  });
});

describe('timelineRoomSuffix', () => {
  it('names the room a device or rack photo sits under', () => {
    expect(timelineRoomSuffix({ placeName: 'Core switch', roomName: 'Riser' })).toBe(' · Riser');
  });

  it('adds nothing for a photo on the room itself or on the property', () => {
    expect(timelineRoomSuffix({ placeName: 'Riser', roomName: 'Riser' })).toBe('');
    expect(timelineRoomSuffix({ placeName: 'Main site', roomName: '' })).toBe('');
  });
});

describe('timelineDays', () => {
  it('cuts the photos into days, oldest first inside each', () => {
    expect(timelineDays(ENTRIES)).toEqual([
      { day: '2026-09-01', entries: [RISER, CLOSET_MORNING] },
      { day: '2026-09-03', entries: [CLOSET_LATER] },
    ]);
  });

  it('orders by the instant given, whatever order the entries arrive in', () => {
    const days = timelineDays([CLOSET_LATER, CLOSET_MORNING, RISER]);
    expect(days.map((day) => day.day)).toEqual(['2026-09-01', '2026-09-03']);
    expect(days[0]?.entries.map((each) => each.photo.id)).toEqual(['a', 'b']);
  });

  it('has no days at all when there are no photos', () => {
    expect(timelineDays([])).toEqual([]);
  });
});

describe('pairForCompare', () => {
  it('names the earlier photo the before, however the two were chosen', () => {
    expect(pairForCompare(CLOSET_MORNING, CLOSET_LATER)).toEqual({
      before: CLOSET_MORNING,
      after: CLOSET_LATER,
    });
    expect(pairForCompare(CLOSET_LATER, CLOSET_MORNING)).toEqual({
      before: CLOSET_MORNING,
      after: CLOSET_LATER,
    });
  });

  it('keeps the order it was given when both were taken at the same instant', () => {
    const twin = entry('twin', CLOSET_MORNING.at);
    expect(pairForCompare(CLOSET_MORNING, twin)).toEqual({
      before: CLOSET_MORNING,
      after: twin,
    });
  });
});

describe('placedEntries', () => {
  it('keeps the photos that recorded a position and drops the ones that did not', () => {
    const placed = entry('e', '2026-09-04T00:00:00.000Z', {
      photo: { point: { latitude: 1, longitude: 2, accuracyMeters: null } },
    });
    expect(placedEntries([...ENTRIES, placed])).toEqual([placed]);
    expect(placedEntries(ENTRIES)).toEqual([]);
  });
});
