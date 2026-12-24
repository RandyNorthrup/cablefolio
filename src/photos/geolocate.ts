// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { PHOTO_LOCATION_MAX_AGE_MS, PHOTO_LOCATION_TIMEOUT_MS } from '../../shared/constants.ts';
import type { PhotoPoint } from '../../shared/schemas/photo.ts';

// Where the technician is standing, for the photo about to be taken. The
// browser's Geolocation API is asked once per session — the first time photos
// are picked or the plan's camera is used — and the answer is remembered for
// the rest of the tab's life, so a person is prompted once on a site visit
// rather than once a photo.
//
// The ask never blocks an upload, in any direction:
//   * a browser with no Geolocation API answers "no point" at once;
//   * a refusal answers "no point", and is not asked again this session,
//     because the browser would refuse again without prompting;
//   * a fix that does not arrive inside PHOTO_LOCATION_TIMEOUT_MS answers
//     "no point" as well — the timeout is the API's own, so the radio is
//     given up rather than left running.
// None of these throw: a photo with no position is a complete photo, and the
// panel says "Location not recorded" rather than pretending to a place.

/** What the ask is given: a real fix, a short deadline, and a recent one will do. */
const OPTIONS: PositionOptions = {
  enableHighAccuracy: true,
  timeout: PHOTO_LOCATION_TIMEOUT_MS,
  maximumAge: PHOTO_LOCATION_MAX_AGE_MS,
};

/**
 * One position from `geolocation`, or null when it cannot give one. Never
 * rejects: a refusal, a timeout, an unavailable position, and a browser with
 * no Geolocation API at all (an insecure origin, an embedded view — where the
 * call itself throws) are all "no point", which is what the caller would do
 * with a rejection anyway.
 */
export async function readPoint(geolocation: Geolocation): Promise<PhotoPoint | null> {
  return await new Promise<PhotoPoint | null>((resolve) => {
    try {
      geolocation.getCurrentPosition(
        (position) => {
          const { latitude, longitude, accuracy } = position.coords;
          resolve({
            latitude,
            longitude,
            // A browser that reports no accuracy gives NaN here rather than
            // omitting it, and NaN is not a radius; it reads as "unknown".
            accuracyMeters: Number.isFinite(accuracy) ? accuracy : null,
          });
        },
        () => {
          resolve(null);
        },
        OPTIONS,
      );
    } catch {
      resolve(null);
    }
  });
}

/** The session's answer, asked for once; null until something asks. */
let asked: Promise<PhotoPoint | null> | null = null;

/**
 * Where this device is, for the photos being filed now. The first caller in
 * the tab does the asking and every later one gets the same answer, so a
 * technician sees the browser's permission prompt once a session.
 *
 * A device that moves between rooms during a long visit keeps the position of
 * the first ask, which is the property rather than the room — that is what the
 * feature claims (which property a photo was taken at, drawn on its map), and
 * the accuracy shown beside the reading says how much more to read into it.
 */
export async function sessionPoint(): Promise<PhotoPoint | null> {
  asked ??= readPoint(navigator.geolocation);
  return await asked;
}
