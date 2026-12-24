// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

// Leaving the app for another site, or for a fresh load of this one: a
// provider's sign-in page (worker/routes/oidc.ts answers where it is), and the
// start of the app after the session moves to another organization, so nothing
// read in the old one is still held. One function, so the tests can stand in
// for the browser's navigation.

export function leaveFor(url: string): void {
  window.location.assign(url);
}
