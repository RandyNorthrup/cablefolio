// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import {
  API_ERROR,
  HTTP_STATUS,
  MAP_IMAGE_HEIGHT_PX,
  MAP_IMAGE_MAX_AGE_SECONDS,
  MAP_IMAGE_WIDTH_PX,
  MAP_IMAGES_PER_HOUR,
  MAP_OVERVIEW_HEIGHT_PX,
  MAP_OVERVIEW_MAX_PINS,
  MAP_OVERVIEW_PADDING_PX,
  MAP_OVERVIEW_WIDTH_PX,
  MAP_PHOTO_MAX_PINS,
  MAP_STYLES,
  MAP_ZOOM,
  MAPBOX_STYLES_URL,
  MILLISECONDS_PER_SECOND,
  PHOTO_TIMELINE_LIMIT,
  PLACE_RETRY_SECONDS,
  QUOTA_WINDOW_SECONDS,
} from '../../shared/constants.ts';
import { addressText, hasLocation } from '../../shared/directions.ts';
import { type GeoPoint, planPointToGeo } from '../../shared/plan-geometry.ts';
import { listPlacedPhotos } from '../db/photos.ts';
import { listFloors, listShapes } from '../db/plan-floors.ts';
import { getProperty, listAllProperties, NOWHERE, type Place, setPlace } from '../db/properties.ts';
import { nowIso } from '../db/time.ts';
import { locateAddress } from '../geocode/mapbox.ts';
import { estateScope } from '../http/client-scope.ts';
import { AppError, notFound } from '../http/errors.ts';
import { perAccountQuota } from '../http/quota.ts';
import { describeError, logEvent } from '../log.ts';
import type { Property, PropertyInput, PropertyPatch } from '../../shared/schemas/property.ts';
import type { AppEnv } from '../app-env.ts';
import type { Context } from 'hono';

// Where a property is. When the Worker has a Mapbox token, a property's
// address is geocoded as it is saved, or on the first read after it was
// saved without a point (rows from before 0025, a lookup that failed), and
// the point is kept with the row; the property page then shows a map
// picture (Mapbox Static Images, proxied here so the token never reaches
// the browser) and offers directions. Without a token nothing is looked
// up, the map says so, and directions still work from the address text. A
// failed lookup never stops a save, and is retried after PLACE_RETRY_SECONDS
// rather than on every read.

/** Where the address geocodes to, or nowhere: never a thrown error. */
export async function placeOf(
  c: Context<AppEnv>,
  address: Pick<PropertyInput, 'addressLine1' | 'addressLine2' | 'city' | 'region' | 'postalCode'>,
): Promise<Place> {
  const token = c.get('config').mapboxToken;
  const text = addressText(address);
  if (token === null || text === '') {
    return NOWHERE;
  }
  const attempted: Place = { ...NOWHERE, placedAt: nowIso() };
  try {
    const found = await locateAddress(token, address);
    return found === null ? attempted : { ...found, placedAt: attempted.placedAt };
  } catch (error: unknown) {
    logEvent({
      level: 'warn',
      event: 'geocode',
      requestId: c.get('requestId'),
      message: 'address lookup failed; the property is saved without a location',
      detail: describeError(error).message,
    });
    return attempted;
  }
}

/** Whether a lookup is worth (re)trying now: never placed, or placed long enough ago. */
function lookupDue(property: Property, now: number): boolean {
  return (
    property.placedAt === null ||
    Date.parse(property.placedAt) + PLACE_RETRY_SECONDS * MILLISECONDS_PER_SECOND <= now
  );
}

/**
 * The property with its point filled in when it was missing and the address
 * can be looked up: the Worker geocodes it now and keeps the answer, so the
 * page that asked shows the map at once and later reads cost nothing.
 */
export async function ensurePlaced(c: Context<AppEnv>, property: Property): Promise<Property> {
  if (
    hasLocation(property) ||
    c.get('config').mapboxToken === null ||
    addressText(property) === '' ||
    !lookupDue(property, Date.now())
  ) {
    return property;
  }
  const place = await placeOf(c, property);
  await setPlace(c.env.DB, property.id, place);
  return { ...property, ...place };
}

/** Whether a patch touched any part of the address, so the point must be redone. */
export function addressChanged(patch: PropertyPatch): boolean {
  return ['addressLine1', 'addressLine2', 'city', 'region', 'postalCode'].some(
    (key) => key in patch,
  );
}

export const placeRoutes = new Hono<AppEnv>();

const MAP_PATH = '/properties/:id/map';
/**
 * The map of every placed property across every client, and the list beneath
 * it; for an account limited to one client, that client's alone.
 */
const OVERVIEW_MAP_PATH = '/map';
const OVERVIEW_LIST_PATH = '/map/properties';
/** Mapbox's marker: a small pin in the app's accent red. */
const MAP_PIN = 'pin-s+d33';
/** A placed photo's marker color: the same small pin, in blue. */
const MAP_PHOTO_PIN_COLOR = '2563eb';
/** `?photos=1` draws the property's placed photos beside its own pin. */
const PHOTOS_QUERY = 'photos';
/** `?devices=1` draws the devices pinned on an aligned floor. */
const DEVICES_QUERY = 'devices';
/** A placed device's marker color: the same small pin, in green. */
const MAP_DEVICE_PIN_COLOR = '15803d';
/**
 * `?theme=dark` draws the picture in Mapbox's dark style, for a page in the
 * dark theme; anything else, or nothing, draws the streets style it always
 * drew.
 */
const THEME_QUERY = 'theme';

/** The Mapbox style the request's theme asks for. */
function mapStyle(c: Context<AppEnv>): string {
  return c.req.query(THEME_QUERY) === 'dark' ? MAP_STYLES.dark : MAP_STYLES.light;
}

/**
 * A numbered photo marker, `pin-s-3+2563eb`. A static marker's label is a
 * single character, which is why MAP_PHOTO_MAX_PINS stops at nine.
 */
function photoPin(number: number): string {
  return `pin-s-${String(number)}+${MAP_PHOTO_PIN_COLOR}`;
}

/** A numbered device marker, `pin-s-3+15803d`; the same one-character label rule. */
function devicePin(number: number): string {
  return `pin-s-${String(number)}+${MAP_DEVICE_PIN_COLOR}`;
}

/**
 * The devices pinned on this property's aligned floors, as places on the earth.
 * A floor with no alignment contributes nothing — the feature is optional and a
 * floor without it is not guessed at — and so does a marker that names no
 * device. Capped at MAP_PHOTO_MAX_PINS for the same reason the photo pins are:
 * a static marker's label is a single character.
 */
async function placedDevices(
  db: D1Database,
  propertyId: string,
): Promise<{ readonly name: string; readonly point: GeoPoint }[]> {
  const placed: { name: string; point: GeoPoint }[] = [];
  for (const floor of await listFloors(db, propertyId)) {
    if (floor.alignment === null) {
      continue;
    }
    for (const shape of await listShapes(db, floor.id)) {
      const point = shape.points[0];
      if (shape.kind !== 'marker' || shape.nodeType !== 'item' || point === undefined) {
        continue;
      }
      const geo = planPointToGeo(floor.alignment, point);
      if (geo !== null && placed.length < MAP_PHOTO_MAX_PINS) {
        placed.push({ name: shape.nodeName, point: geo });
      }
    }
  }
  return placed;
}

/** Both map pictures spend the same per-account allowance: each is one Mapbox request. */
const MAP_QUOTA = {
  kind: 'map',
  max: MAP_IMAGES_PER_HOUR,
  windowSeconds: QUOTA_WINDOW_SECONDS,
  what: 'map pictures',
} as const;

placeRoutes.use(MAP_PATH, perAccountQuota(MAP_QUOTA));
placeRoutes.use(OVERVIEW_MAP_PATH, perAccountQuota(MAP_QUOTA));

/** The Mapbox token, or the 503 that says maps are off. */
function mapboxToken(c: Context<AppEnv>): string {
  const token = c.get('config').mapboxToken;
  if (token === null) {
    throw new AppError(
      HTTP_STATUS.SERVICE_UNAVAILABLE,
      API_ERROR.ADDRESS_LOOKUP_UNAVAILABLE,
      'Maps are not configured: set MAPBOX_TOKEN on the Worker',
    );
  }
  return token;
}

/** "lng,lat" as Mapbox writes a point. */
function pointOf(place: { readonly latitude: number; readonly longitude: number }): string {
  return `${String(place.longitude)},${String(place.latitude)}`;
}

placeRoutes.get(MAP_PATH, async (c) => {
  const token = mapboxToken(c);
  const property = await getProperty(c.env.DB, c.req.param('id'));
  if (property === null) {
    throw notFound('Property');
  }
  if (property.latitude === null || property.longitude === null) {
    throw notFound('A location for this property');
  }
  const point = pointOf({ latitude: property.latitude, longitude: property.longitude });
  // `?photos=1` draws the property's placed photos beside it, from the photos
  // the timeline lists, in its order and numbered to match its legend. A photo
  // that recorded no position draws nothing, and a property whose photos all
  // lack one draws exactly the picture it drew before.
  const photos =
    c.req.query(PHOTOS_QUERY) === '1'
      ? await listPlacedPhotos(c.env.DB, property.id, MAP_PHOTO_MAX_PINS, PHOTO_TIMELINE_LIMIT)
      : [];
  // `?devices=1` draws the devices pinned on an aligned floor. A property with
  // no aligned floor draws exactly the picture it drew before.
  const devices =
    c.req.query(DEVICES_QUERY) === '1' ? await placedDevices(c.env.DB, property.id) : [];
  const overlays = [
    `${MAP_PIN}(${point})`,
    ...photos.map((photo, index) => `${photoPin(index + 1)}(${pointOf(photo.point)})`),
    ...devices.map((device, index) => `${devicePin(index + 1)}(${pointOf(device.point)})`),
  ].join(',');
  // One pin is shown at street level; anything drawn beside it is fitted
  // together instead, the way the estate overview fits its properties.
  const spread = photos.length + devices.length;
  const view = spread === 0 ? `${point},${String(MAP_ZOOM)},0` : 'auto';
  return await mapPicture(
    c,
    token,
    `${overlays}/${view}/${String(MAP_IMAGE_WIDTH_PX)}x${String(MAP_IMAGE_HEIGHT_PX)}@2x`,
    spread === 0 ? {} : { padding: String(MAP_OVERVIEW_PADDING_PX) },
  );
});

/** A placed property: the two coordinates known. */
function placed(
  property: Property,
): property is Property & { latitude: number; longitude: number } {
  return hasLocation(property);
}

placeRoutes.get(OVERVIEW_MAP_PATH, async (c) => {
  const token = mapboxToken(c);
  // A limited account's map draws its own client's properties alone, from the
  // same narrowed list the page lists beneath the picture.
  const properties = await listAllProperties(c.env.DB, estateScope(c));
  const points = properties
    .filter((property) => placed(property))
    .slice(0, MAP_OVERVIEW_MAX_PINS)
    .map((property) => pointOf(property));
  const first = points[0];
  if (first === undefined) {
    throw notFound('A placed property');
  }
  // One property is shown at street level like its own page; several are
  // fitted together, with room around the outermost pins.
  const view = points.length === 1 ? `${first},${String(MAP_ZOOM)},0` : 'auto';
  const pins = points.map((point) => `${MAP_PIN}(${point})`).join(',');
  return await mapPicture(
    c,
    token,
    `${pins}/${view}/${String(MAP_OVERVIEW_WIDTH_PX)}x${String(MAP_OVERVIEW_HEIGHT_PX)}@2x`,
    points.length === 1 ? {} : { padding: String(MAP_OVERVIEW_PADDING_PX) },
  );
});

placeRoutes.get(OVERVIEW_LIST_PATH, async (c) => {
  return c.json({ properties: await listAllProperties(c.env.DB, estateScope(c)) });
});

/** Fetch a Mapbox Static Images picture and pass it on, cached privately for a day. */
async function mapPicture(
  c: Context<AppEnv>,
  token: string,
  path: string,
  query: Readonly<Record<string, string>> = {},
): Promise<Response> {
  const url = new URL(`${MAPBOX_STYLES_URL}/${mapStyle(c)}/static/${path}`);
  for (const [name, value] of Object.entries(query)) {
    url.searchParams.set(name, value);
  }
  // The license's words go in a caption beside the picture rather than in its
  // corner: drawn at a phone's width, Mapbox's own line shrank to three pixels,
  // and the pages printed the caption as well. Mapbox's terms allow it so long
  // as the page attributes the map, which both pages do (MAP_ATTRIBUTION); its
  // logo stays in the picture.
  url.searchParams.set('attribution', 'false');
  url.searchParams.set('access_token', token);
  const upstream = await fetch(url.toString());
  if (!upstream.ok) {
    logEvent({
      level: 'error',
      event: 'geocode',
      requestId: c.get('requestId'),
      name: 'MapImageError',
      message: `the map provider answered ${String(upstream.status)}`,
    });
    throw new AppError(
      HTTP_STATUS.SERVICE_UNAVAILABLE,
      API_ERROR.ADDRESS_LOOKUP_UNAVAILABLE,
      'The map could not be drawn right now',
    );
  }
  return new Response(upstream.body, {
    headers: {
      'Content-Type': upstream.headers.get('Content-Type') ?? 'image/png',
      'Cache-Control': `private, max-age=${String(MAP_IMAGE_MAX_AGE_SECONDS)}`,
      'Content-Disposition': 'inline',
    },
  });
}
