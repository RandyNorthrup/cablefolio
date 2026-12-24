// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { HTTP_STATUS } from '../../shared/constants.ts';
import { TEST_MAPBOX_TOKEN } from '../fixtures.ts';

// A stand-in for Mapbox, reached through the test Worker's outbound service
// (test/fake-outbound.ts; the `worker-maps` project lends the token) so the
// real geocoder and map proxy run end to end without the network. It runs
// in Node, outside workerd. What it answers depends on the address, so a
// test picks the outcome by the street it names:
//
//   "Nowhere"  — a well-formed answer with no match (features: [])
//   "Broken"   — 502, the provider is down
//   "Faraway"  — Mapbox's guess for an address it does not know: one match at
//                FARAWAY_POINT that it rates low (`match_code.confidence`)
//   anything else — one match at FAKE_POINT, rated exact
//
// The street is read from `q` (the form's suggestions) or, for a whole
// address being placed, from the structured `address_line1`.

export const FAKE_POINT = { latitude: 44.0521, longitude: -123.0868 };
export const NOWHERE_STREET = 'Nowhere';
export const BROKEN_STREET = 'Broken';
export const FARAWAY_STREET = 'Faraway';
/** Where the low-rated guess for FARAWAY_STREET lands: another town entirely. */
export const FARAWAY_POINT = { latitude: 46.16469, longitude: -123.918948 };
export const FAKE_MAP_BYTES = 'png-bytes';
/**
 * The picture a static-image request answers with: the stand-in bytes, then the
 * map style asked for, then whether Mapbox was asked to print its attribution
 * in the picture, then the path, each after this separator. The proxy passes
 * the body through untouched and rewrites the headers, so the body is the only
 * way a test can read what was drawn — the style and the attribution, the
 * property's pin, and the numbered photo pins.
 */
export const FAKE_MAP_PATH_SEPARATOR = '|';
/** Where each part sits in the body, after the stand-in bytes. */
const BODY_STYLE = 1;
const BODY_ATTRIBUTION = 2;
const BODY_PATH = 3;

/** The overlay path a proxied map picture was drawn from (see FAKE_MAP_PATH_SEPARATOR). */
export function mapPathOf(body: string): string {
  return body.split(FAKE_MAP_PATH_SEPARATOR).slice(BODY_PATH).join(FAKE_MAP_PATH_SEPARATOR);
}

/** The Mapbox style a proxied map picture was drawn in (see FAKE_MAP_PATH_SEPARATOR). */
export function mapStyleOf(body: string): string {
  return body.split(FAKE_MAP_PATH_SEPARATOR)[BODY_STYLE] ?? '';
}

/**
 * Whether Mapbox would print its attribution in the picture: "true", its own
 * default, unless the request said otherwise.
 */
export function mapAttributionOf(body: string): string {
  return body.split(FAKE_MAP_PATH_SEPARATOR)[BODY_ATTRIBUTION] ?? '';
}

export const MAPBOX_HOST = 'api.mapbox.com';
const GEOCODE_PATH = '/search/geocode/v6/forward';
/** A static picture in one of Mapbox's own styles: the style, then the overlays and view. */
const STATIC_PATH = /^\/styles\/v1\/mapbox\/(?<style>[\w-]+)\/static\/(?<drawn>.*)$/u;

/** One match at `point`, rated as Mapbox v6 rates it. */
function match(point: { latitude: number; longitude: number }, confidence: string) {
  return {
    geometry: { coordinates: [point.longitude, point.latitude] },
    properties: { match_code: { confidence } },
  };
}

function geocode(url: URL): Response {
  const query = url.searchParams.get('q') ?? url.searchParams.get('address_line1') ?? '';
  if (query.includes(BROKEN_STREET)) {
    return new Response('bad gateway', { status: HTTP_STATUS.BAD_GATEWAY });
  }
  if (query.includes(NOWHERE_STREET)) {
    return Response.json({ features: [] });
  }
  const features = query.includes(FARAWAY_STREET)
    ? [match(FARAWAY_POINT, 'low')]
    : [match(FAKE_POINT, 'exact')];
  return Response.json({ features });
}

export function fakeMapbox(request: Request): Response {
  const url = new URL(request.url);
  if (url.searchParams.get('access_token') !== TEST_MAPBOX_TOKEN) {
    return new Response('bad token', { status: HTTP_STATUS.UNAUTHORIZED });
  }
  if (url.pathname === GEOCODE_PATH) {
    return geocode(url);
  }
  const picture = STATIC_PATH.exec(url.pathname);
  if (picture !== null) {
    const style = picture.groups?.['style'] ?? '';
    const drawn = decodeURIComponent(picture.groups?.['drawn'] ?? '');
    const attribution = url.searchParams.get('attribution') ?? 'true';
    return new Response([FAKE_MAP_BYTES, style, attribution, drawn].join(FAKE_MAP_PATH_SEPARATOR), {
      headers: { 'Content-Type': 'image/png' },
    });
  }
  return new Response('not found', { status: HTTP_STATUS.NOT_FOUND });
}
