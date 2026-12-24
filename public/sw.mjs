// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

/* global self, caches, fetch, Request, URL */

// The service worker that makes the app installable and lets the shell open
// with no signal. It caches three things only: the app shell (index.html,
// refreshed from the network on every visit that has one), the hashed,
// immutable files under /assets/, and the label reader's OCR engine under
// /ocr/, whose directory is named for its version and so never changes: once it
// has read one label, the reader works with no signal. Nothing under /api/ is
// ever cached — the client data is private, changes under the technician's
// hands, and the Worker answers 401 when the session is gone; a cached copy
// would show stale sites or outlive a sign-out. Offline editing (2026-09-06)
// did not change that: the site record a device keeps lives in IndexedDB under
// the signed-in account's id (src/offline/), where signing out can delete it
// and a 401 does, which a shared HTTP cache could not offer.
//
// /share/ is left alone entirely. It is the anonymous read-only report of
// one property, served as HTML by the Worker to someone with no account and
// no app; answering it from this cache would hand them the app shell, and
// caching it would leave a client's report on the device of whoever opened
// the link.

// The name predates the per-deployment app name (2026-11-13) and stays: no
// one sees it, and a new one would only make every device fetch the shell again.
const CACHE_NAME = 'project-map-shell-v1';
const SHELL_URL = '/';
const ASSETS_PREFIX = '/assets/';
const OCR_PREFIX = '/ocr/';
const API_PREFIX = '/api/';
const SHARE_PREFIX = '/share/';

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.add(new Request(SHELL_URL, { cache: 'reload' })))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) =>
        Promise.all(names.filter((name) => name !== CACHE_NAME).map((name) => caches.delete(name))),
      )
      .then(() => self.clients.claim()),
  );
});

/** The shell from the network, kept for next time; the kept copy when offline. */
async function shellNetworkFirst(request) {
  const cache = await caches.open(CACHE_NAME);
  try {
    const response = await fetch(request);
    if (response.ok) {
      await cache.put(SHELL_URL, response.clone());
    }
    return response;
  } catch (error) {
    const cached = await cache.match(SHELL_URL);
    if (cached !== undefined) {
      return cached;
    }
    throw error;
  }
}

/** A hashed asset from the cache, or the network once and then the cache. */
async function assetCacheFirst(request) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(request);
  if (cached !== undefined) {
    return cached;
  }
  const response = await fetch(request);
  if (response.ok) {
    await cache.put(request, response.clone());
  }
  return response;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') {
    return;
  }
  const url = new URL(request.url);
  if (
    url.origin !== self.location.origin ||
    url.pathname.startsWith(API_PREFIX) ||
    url.pathname.startsWith(SHARE_PREFIX)
  ) {
    return;
  }
  if (request.mode === 'navigate') {
    event.respondWith(shellNetworkFirst(request));
    return;
  }
  if (url.pathname.startsWith(ASSETS_PREFIX) || url.pathname.startsWith(OCR_PREFIX)) {
    event.respondWith(assetCacheFirst(request));
  }
});
