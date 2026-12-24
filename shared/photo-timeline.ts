// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { PHOTO_TIMELINE_DAY_LENGTH } from './constants.ts';
import type { PhotoTimelineEntry } from './schemas/photo.ts';

// The property photo timeline: every photo under a property in the order it was
// taken, what can be filtered on, and the before/after pair of any two of them.
// Pure, so the page can be read without a server and the Worker can order the
// rows the same way.
//
// "In time order" means the moment the camera recorded (EXIF DateTimeOriginal,
// migration 0039), falling back to the moment the photo was filed when the
// file carried no date — a screenshot, a re-saved image, a camera with no
// clock. That fallback is what `at` on each entry holds, so every consumer
// sorts, groups, and pairs on one value rather than each deciding again.

/** The filters the timeline offers; an empty string in either means "everything". */
export interface TimelineFilter {
  /** The room the photo hangs off or sits under; '' for every room. */
  readonly roomId: string;
  /** One tag the photo carries; '' for every tag. */
  readonly tag: string;
}

/** Nothing filtered out: what the page opens on. */
export const ALL_PHOTOS: TimelineFilter = { roomId: '', tag: '' };

/** The entries that match a filter, in the order they were given. */
export function filterTimeline(
  entries: readonly PhotoTimelineEntry[],
  filter: TimelineFilter,
): PhotoTimelineEntry[] {
  return entries.filter(
    (entry) =>
      (filter.roomId === '' || entry.roomId === filter.roomId) &&
      (filter.tag === '' || entry.photo.tags.includes(filter.tag)),
  );
}

/** One room the timeline can be narrowed to, named as the room is named. */
export interface TimelineRoom {
  readonly id: string;
  readonly name: string;
}

/**
 * The rooms the timeline's photos actually sit in, in the order they first
 * appear, so the filter offers only rooms with something to show. A photo on
 * the property itself belongs to no room and offers none.
 */
export function timelineRooms(entries: readonly PhotoTimelineEntry[]): TimelineRoom[] {
  const rooms = new Map<string, string>();
  for (const entry of entries) {
    if (entry.roomId !== null && !rooms.has(entry.roomId)) {
      rooms.set(entry.roomId, entry.roomName);
    }
  }
  return [...rooms].map(([id, name]) => ({ id, name }));
}

/**
 * What follows the name of the place a photo hangs off: its room, as
 * " · Riser", when it sits under one by another name. A photo on the room
 * itself, or on the property, which sits under none, adds nothing.
 */
export function timelineRoomSuffix(
  entry: Pick<PhotoTimelineEntry, 'placeName' | 'roomName'>,
): string {
  return entry.roomName === '' || entry.roomName === entry.placeName ? '' : ` · ${entry.roomName}`;
}

/** Every tag the timeline's photos carry, once each, alphabetically. */
export function timelineTags(entries: readonly PhotoTimelineEntry[]): string[] {
  return [...new Set(entries.flatMap((entry) => entry.photo.tags))].toSorted((a, b) =>
    a.localeCompare(b),
  );
}

/** One day of the timeline: its date and the photos taken on it, oldest first. */
export interface TimelineDay {
  /** The calendar day as the instants carry it, `YYYY-MM-DD`. */
  readonly day: string;
  readonly entries: readonly PhotoTimelineEntry[];
}

/**
 * The entries cut into days, oldest day first and oldest photo first inside
 * each, so a visit reads down the page the way it happened. The day is taken
 * off the stored instant as it is written, not shifted into the reader's zone:
 * the camera's own wall clock is what a site record means by "the day of the
 * visit" (see TAKEN_AT_DISPLAY_LENGTH).
 */
export function timelineDays(entries: readonly PhotoTimelineEntry[]): TimelineDay[] {
  const days: TimelineDay[] = [];
  for (const entry of [...entries].toSorted((a, b) => a.at.localeCompare(b.at))) {
    const day = entry.at.slice(0, PHOTO_TIMELINE_DAY_LENGTH);
    const last = days.at(-1);
    if (last?.day === day) {
      days[days.length - 1] = { day, entries: [...last.entries, entry] };
    } else {
      days.push({ day, entries: [entry] });
    }
  }
  return days;
}

/** Two photos set against each other, the earlier one first. */
export interface BeforeAfter {
  readonly before: PhotoTimelineEntry;
  readonly after: PhotoTimelineEntry;
}

/**
 * Two chosen photos as a before/after pair. Which is which is decided by when
 * they were taken, never by the order they were tapped, so the pair reads the
 * same however it was picked. Two photos of the same instant keep the order
 * they were given, since neither is the later one.
 */
export function pairForCompare(first: PhotoTimelineEntry, second: PhotoTimelineEntry): BeforeAfter {
  return second.at < first.at ? { before: second, after: first } : { before: first, after: second };
}

/** The entries that recorded where they were taken, in the order they were given. */
export function placedEntries(entries: readonly PhotoTimelineEntry[]): PhotoTimelineEntry[] {
  return entries.filter((entry) => entry.photo.point !== null);
}
