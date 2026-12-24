// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

// A short description of a browser from its User-Agent header, for the
// session list ("Safari on iPhone", "Chrome on Windows"). Only the
// families a person recognizes are named; anything else is "Unknown
// browser", never the raw string, which is long and reads as a fault.

const BROWSERS: readonly (readonly [RegExp, string])[] = [
  [/Edg\//u, 'Edge'],
  [/OPR\/|Opera/u, 'Opera'],
  [/SamsungBrowser\//u, 'Samsung Internet'],
  [/Firefox\//u, 'Firefox'],
  [/Chrome\/|CriOS\//u, 'Chrome'],
  [/Safari\//u, 'Safari'],
];

const DEVICES: readonly (readonly [RegExp, string])[] = [
  [/iPhone/u, 'iPhone'],
  [/iPad/u, 'iPad'],
  [/Android/u, 'Android'],
  [/Windows/u, 'Windows'],
  [/Mac OS X|Macintosh/u, 'Mac'],
  [/CrOS/u, 'ChromeOS'],
  [/Linux/u, 'Linux'],
];

function first(table: readonly (readonly [RegExp, string])[], userAgent: string): string | null {
  return table.find(([pattern]) => pattern.test(userAgent))?.[1] ?? null;
}

/** "Chrome on Android", "Safari on iPhone", "Firefox", or "Unknown browser". */
export function describeUserAgent(userAgent: string): string {
  const browser = first(BROWSERS, userAgent);
  const device = first(DEVICES, userAgent);
  if (browser === null) {
    return device === null ? 'Unknown browser' : `Browser on ${device}`;
  }
  return device === null ? browser : `${browser} on ${device}`;
}
