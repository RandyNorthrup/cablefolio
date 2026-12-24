// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useCallback, useMemo, useSyncExternalStore } from 'react';
import * as z from 'zod/mini';
import { idSchema, nodeTypeSchema, type NodeType } from '../shared/schemas/common.ts';
import { useSession } from './auth/session.ts';
import { RECENT_PLACES_LIMIT } from './constants.ts';
import { safeStorage } from './theme/theme.ts';

// Starred places and recently viewed ones: the five or ten sites a technician
// keeps going back to, one tap away on the home page and first in the command
// palette.
//
// Kept on this device, per account, in localStorage. There is no server-side
// store of an account's preferences to put them in (the saved Resources
// questions live on the device the same way, src/pages/saved-views.ts), and
// the device is where they are wanted: they work with no signal. Every read
// and write is in a try/catch: a browser with storage blocked keeps the
// places for this session and says nothing, because losing a shortcut is not
// worth an error. A place keeps the name it had when it was last seen, and
// a visit refreshes it.

const placeSchema = z.object({
  type: nodeTypeSchema,
  id: idSchema,
  name: z.string(),
  /** Where it sits, as its ancestors' names: "Acme Dental › Main Clinic". */
  where: z.string(),
});
export type Place = z.infer<typeof placeSchema>;
const placesSchema = z.array(placeSchema);

type ListName = 'starred' | 'recent';

/** The localStorage key of one account's list. */
export function placesKey(userId: string, list: ListName): string {
  // The `project-map.` prefix predates the per-deployment name (2026-11-13) and
  // stays: renaming it would forget what every device already saved.
  return `project-map.${list}-places.${userId}`;
}

/** The key while no account is known yet: nothing is read or kept under it. */
const NO_ACCOUNT = '';

/** Everyone who keeps the lists open on this page, told when one changes. */
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  // Another tab of the app changing the lists changes them here too.
  globalThis.addEventListener('storage', listener);
  return () => {
    listeners.delete(listener);
    globalThis.removeEventListener('storage', listener);
  };
}

/** The raw text of a list, or '' when there is none or storage cannot be read. */
function readRaw(key: string): string {
  try {
    return safeStorage()?.getItem(key) ?? '';
  } catch {
    // Blocked storage reads as an empty list.
    return '';
  }
}

/** Parsed lists by their raw text, so a snapshot stays the same object until it changes. */
const parsed = new Map<string, readonly Place[]>();
const NO_PLACES: readonly Place[] = [];

function parse(raw: string): readonly Place[] {
  if (raw === '') {
    return NO_PLACES;
  }
  const known = parsed.get(raw);
  if (known !== undefined) {
    return known;
  }
  let places: readonly Place[] = NO_PLACES;
  try {
    const result = z.safeParse(placesSchema, JSON.parse(raw));
    places = result.success ? result.data : NO_PLACES;
  } catch {
    // A corrupt value is no list rather than a crash.
  }
  parsed.set(raw, places);
  return places;
}

function readPlaces(key: string): readonly Place[] {
  return key === NO_ACCOUNT ? NO_PLACES : parse(readRaw(key));
}

/** Store a list and tell every reader; a blocked store keeps nothing and says nothing. */
function writePlaces(key: string, places: readonly Place[]): void {
  if (key === NO_ACCOUNT) {
    return;
  }
  try {
    safeStorage()?.setItem(key, JSON.stringify(places));
  } catch {
    // Private mode or disabled site data: the list is simply not remembered.
  }
  notify();
}

function same(a: Pick<Place, 'type' | 'id'>, b: Pick<Place, 'type' | 'id'>): boolean {
  return a.type === b.type && a.id === b.id;
}

/** The recents after a visit: this place first, once, and no more than the limit. */
export function afterVisit(recent: readonly Place[], place: Place): Place[] {
  return [place, ...recent.filter((entry) => !same(entry, place))].slice(0, RECENT_PLACES_LIMIT);
}

export interface Places {
  readonly starred: readonly Place[];
  readonly recent: readonly Place[];
  readonly isStarred: (type: NodeType, id: string) => boolean;
  readonly toggleStar: (place: Place) => void;
  readonly unstar: (place: Pick<Place, 'type' | 'id'>) => void;
  readonly recordVisit: (place: Place) => void;
  readonly clearRecent: () => void;
}

/** The signed-in account's starred and recent places on this device. */
export function usePlaces(): Places {
  const session = useSession();
  // Until the session says whose they are, there are no places and nothing is kept.
  const userId = session.data?.authenticated === true ? (session.data.userId ?? null) : null;
  const starredKey = userId === null ? NO_ACCOUNT : placesKey(userId, 'starred');
  const recentKey = userId === null ? NO_ACCOUNT : placesKey(userId, 'recent');
  const starred = useSyncExternalStore(subscribe, () => readPlaces(starredKey));
  const recent = useSyncExternalStore(subscribe, () => readPlaces(recentKey));
  const isStarred = useCallback(
    (type: NodeType, id: string) => starred.some((entry) => same(entry, { type, id })),
    [starred],
  );
  const toggleStar = useCallback(
    (place: Place) => {
      const current = readPlaces(starredKey);
      writePlaces(
        starredKey,
        current.some((entry) => same(entry, place))
          ? current.filter((entry) => !same(entry, place))
          : [...current, place],
      );
    },
    [starredKey],
  );
  const unstar = useCallback(
    (place: Pick<Place, 'type' | 'id'>) => {
      writePlaces(
        starredKey,
        readPlaces(starredKey).filter((entry) => !same(entry, place)),
      );
    },
    [starredKey],
  );
  const recordVisit = useCallback(
    (place: Place) => {
      const current = readPlaces(recentKey);
      const next = afterVisit(current, place);
      if (JSON.stringify(next) !== JSON.stringify(current)) {
        writePlaces(recentKey, next);
      }
      // A starred place keeps the name it was last seen with.
      const stars = readPlaces(starredKey);
      const star = stars.find((entry) => same(entry, place));
      if (star !== undefined && (star.name !== place.name || star.where !== place.where)) {
        writePlaces(
          starredKey,
          stars.map((entry) => (same(entry, place) ? place : entry)),
        );
      }
    },
    [recentKey, starredKey],
  );
  const clearRecent = useCallback(() => {
    writePlaces(recentKey, []);
  }, [recentKey]);
  return useMemo(
    () => ({ starred, recent, isStarred, toggleStar, unstar, recordVisit, clearRecent }),
    [starred, recent, isStarred, toggleStar, unstar, recordVisit, clearRecent],
  );
}
