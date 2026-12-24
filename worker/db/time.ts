// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { MILLISECONDS_PER_SECOND } from '../../shared/constants.ts';

/** Current time as ISO-8601 UTC, the format every timestamp column uses. */
export function nowIso(): string {
  return new Date().toISOString();
}

/** Current time in whole Unix seconds, the unit session tokens use. */
export function nowSeconds(): number {
  return Math.floor(Date.now() / MILLISECONDS_PER_SECOND);
}

/** A moment in Unix seconds as the ISO-8601 text the columns hold. */
export function isoAt(seconds: number): string {
  return new Date(seconds * MILLISECONDS_PER_SECOND).toISOString();
}

/** The length of the day part of an ISO-8601 timestamp. */
const ISO_DAY_LENGTH = 'YYYY-MM-DD'.length;

/** Today in UTC as YYYY-MM-DD, the day an import is as of when its file does not say. */
export function todayIso(): string {
  return nowIso().slice(0, ISO_DAY_LENGTH);
}
