// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import {
  ADDRESS_SUGGESTION_LIMIT,
  GEOCODE_TIMEOUT_MS,
  MAPBOX_GEOCODE_URL,
} from '../../shared/constants.ts';
import type { Addressed } from '../../shared/directions.ts';
import type { AddressSuggestion } from '../../shared/schemas/address.ts';

// Address suggestions from Mapbox Geocoding v6 (forward), proxied by the
// Worker so the token never reaches the browser. The URL builder and the
// response parser are pure and unit-tested in the `node` project; only
// `suggestAddresses` touches the network, and it takes an injectable fetch so
// that layer is testable too. A non-2xx from Mapbox throws, becoming a 500 to
// the client rather than an empty list that reads like "no matches".

/** The fetch surface this module needs; the global `fetch` satisfies it. */
export type FetchLike = (url: string) => Promise<Response>;

/**
 * Forward-geocoding URL for `query`, limited to addresses. `autocomplete=true`
 * asks Mapbox to treat a partial last word as a prefix, which is what typing
 * into a field is.
 */
export function mapboxSuggestUrl(token: string, query: string): string {
  const url = new URL(MAPBOX_GEOCODE_URL);
  url.searchParams.set('q', query);
  url.searchParams.set('autocomplete', 'true');
  url.searchParams.set('types', 'address');
  url.searchParams.set('limit', String(ADDRESS_SUGGESTION_LIMIT));
  url.searchParams.set('access_token', token);
  return url.toString();
}

// Only the parts of a Mapbox v6 feature the property form needs. Everything is
// optional: a feature missing its street line is dropped, not guessed.
const contextEntrySchema = z.object({
  name: z.optional(z.string()),
  region_code: z.optional(z.string()),
});
const featureSchema = z.object({
  id: z.optional(z.string()),
  properties: z.optional(
    z.object({
      mapbox_id: z.optional(z.string()),
      name: z.optional(z.string()),
      full_address: z.optional(z.string()),
      place_formatted: z.optional(z.string()),
      context: z.optional(
        z.object({
          place: z.optional(contextEntrySchema),
          region: z.optional(contextEntrySchema),
          postcode: z.optional(contextEntrySchema),
        }),
      ),
    }),
  ),
});
const responseSchema = z.object({
  features: z.optional(z.array(featureSchema)),
});

type Feature = z.infer<typeof featureSchema>;

/** One suggestion from a feature, or null when it has no usable street line. */
function toSuggestion(feature: Feature, index: number): AddressSuggestion | null {
  const properties = feature.properties;
  const addressLine1 = properties?.name ?? '';
  if (addressLine1 === '') {
    return null;
  }
  const context = properties?.context;
  const city = context?.place?.name ?? '';
  const region = context?.region?.region_code ?? context?.region?.name ?? '';
  const postalCode = context?.postcode?.name ?? '';
  const label =
    properties?.full_address ??
    (properties?.place_formatted === undefined
      ? addressLine1
      : `${addressLine1}, ${properties.place_formatted}`);
  const id = properties?.mapbox_id ?? feature.id ?? `suggestion-${String(index)}`;
  return { id, label, addressLine1, city, region, postalCode };
}

/** Map a Mapbox v6 response body to the suggestions the form understands. */
export function parseMapboxSuggestions(body: unknown): AddressSuggestion[] {
  const parsed = z.safeParse(responseSchema, body);
  if (!parsed.success) {
    return [];
  }
  const features = parsed.data.features ?? [];
  const suggestions: AddressSuggestion[] = [];
  for (const [index, feature] of features.entries()) {
    const suggestion = toSuggestion(feature, index);
    if (suggestion !== null) {
      suggestions.push(suggestion);
    }
  }
  return suggestions;
}

/**
 * Ask Mapbox for address suggestions matching `query`. Throws when Mapbox
 * answers non-2xx so the route reports a failure instead of silence.
 */
export async function suggestAddresses(
  token: string,
  query: string,
  fetchImpl: FetchLike = fetch,
): Promise<AddressSuggestion[]> {
  const response = await fetchImpl(mapboxSuggestUrl(token, query));
  if (!response.ok) {
    throw new Error(`The address provider answered ${String(response.status)}`);
  }
  return parseMapboxSuggestions(await response.json());
}

/**
 * The address as Mapbox's structured input names its parts, the parts the
 * person left blank omitted. The unit line (a suite, a floor) is not sent: a
 * geocoder places the building, and Mapbox reads "Suite 200" as a secondary
 * address it will match on another street.
 */
function structuredAddress(address: Addressed): [string, string][] {
  const parts: [string, string][] = [
    ['address_line1', address.addressLine1],
    ['place', address.city],
    ['region', address.region],
    ['postcode', address.postalCode],
  ];
  return parts
    .map(([name, value]): [string, string] => [name, value.trim()])
    .filter(([, value]) => value !== '');
}

/**
 * Forward-geocoding URL for one whole address, best match only: structured
 * input, so the street, city, region, and postcode are each weighed as what
 * they are, and no autocomplete, since a saved address is not a prefix being
 * typed. Null when the address has none of those parts to look up.
 */
export function mapboxLocateUrl(token: string, address: Addressed): string | null {
  const parts = structuredAddress(address);
  if (parts.length === 0) {
    return null;
  }
  const url = new URL(MAPBOX_GEOCODE_URL);
  for (const [name, value] of parts) {
    url.searchParams.set(name, value);
  }
  url.searchParams.set('autocomplete', 'false');
  url.searchParams.set('limit', '1');
  url.searchParams.set('access_token', token);
  return url.toString();
}

/**
 * Mapbox's own verdict on a match (`properties.match_code.confidence`): a
 * "low" match is one it says should not be used without checking — for an
 * address that is not on its map it still answers its nearest guess, and
 * "418 Harbor Street, Portland, OR 97209" came back as 418 East Harbor
 * Street in Warrenton, 90 miles off, with the street, city, and postcode all
 * unmatched. Such a match places nothing; the property says it could not be
 * placed rather than show a pin in the wrong town.
 */
const UNUSABLE_CONFIDENCE = 'low';

const locatedSchema = z.object({
  features: z.optional(
    z.array(
      z.object({
        geometry: z.optional(z.object({ coordinates: z.optional(z.array(z.number())) })),
        properties: z.optional(
          z.object({
            match_code: z.optional(z.object({ confidence: z.optional(z.string()) })),
          }),
        ),
      }),
    ),
  ),
});

export interface Coordinates {
  readonly latitude: number;
  readonly longitude: number;
}

/** The best match's point from a Mapbox v6 response body, or null (none, or one Mapbox rates low). */
export function parseMapboxLocation(body: unknown): Coordinates | null {
  const parsed = z.safeParse(locatedSchema, body);
  const best = parsed.success ? parsed.data.features?.[0] : undefined;
  if (best?.properties?.match_code?.confidence === UNUSABLE_CONFIDENCE) {
    return null;
  }
  const [longitude, latitude] = best?.geometry?.coordinates ?? [];
  return longitude === undefined || latitude === undefined ? null : { latitude, longitude };
}

/** The global fetch with a deadline: a slow provider must not hold a save. */
function fetchWithDeadline(url: string): Promise<Response> {
  return fetch(url, { signal: AbortSignal.timeout(GEOCODE_TIMEOUT_MS) });
}

/**
 * Where an address is, or null when Mapbox has no match it stands behind (or
 * the address has nothing to look up). Throws when Mapbox answers non-2xx or
 * not within GEOCODE_TIMEOUT_MS, like `suggestAddresses`; the caller decides
 * whether a failed lookup should stop a save (it should not).
 */
export async function locateAddress(
  token: string,
  address: Addressed,
  fetchImpl: FetchLike = fetchWithDeadline,
): Promise<Coordinates | null> {
  const url = mapboxLocateUrl(token, address);
  if (url === null) {
    return null;
  }
  const response = await fetchImpl(url);
  if (!response.ok) {
    throw new Error(`The address provider answered ${String(response.status)}`);
  }
  return parseMapboxLocation(await response.json());
}
