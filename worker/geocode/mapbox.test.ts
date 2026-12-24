// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { ADDRESS_SUGGESTION_LIMIT } from '../../shared/constants.ts';
import {
  locateAddress,
  mapboxLocateUrl,
  mapboxSuggestUrl,
  parseMapboxLocation,
  parseMapboxSuggestions,
  suggestAddresses,
} from './mapbox.ts';

// A Mapbox Geocoding v6 feature, trimmed to the fields the parser reads.
function feature(overrides: {
  name?: string;
  full_address?: string;
  place_formatted?: string;
  place?: string;
  regionCode?: string;
  regionName?: string;
  postcode?: string;
  mapbox_id?: string;
}) {
  const region =
    overrides.regionCode === undefined && overrides.regionName === undefined
      ? undefined
      : { name: overrides.regionName, region_code: overrides.regionCode };
  return {
    id: 'feature-id',
    properties: {
      mapbox_id: overrides.mapbox_id ?? 'mb-1',
      name: overrides.name,
      full_address: overrides.full_address,
      place_formatted: overrides.place_formatted,
      context: {
        place: overrides.place === undefined ? undefined : { name: overrides.place },
        region,
        postcode: overrides.postcode === undefined ? undefined : { name: overrides.postcode },
      },
    },
  };
}

describe('mapboxSuggestUrl', () => {
  it('asks for autocompleting address results, encoding the query and the token', () => {
    const url = new URL(mapboxSuggestUrl('tok en', '123 Main St, Spring'));
    expect(url.origin + url.pathname).toBe('https://api.mapbox.com/search/geocode/v6/forward');
    expect(url.searchParams.get('q')).toBe('123 Main St, Spring');
    expect(url.searchParams.get('autocomplete')).toBe('true');
    expect(url.searchParams.get('types')).toBe('address');
    expect(url.searchParams.get('limit')).toBe(String(ADDRESS_SUGGESTION_LIMIT));
    expect(url.searchParams.get('access_token')).toBe('tok en');
  });
});

describe('parseMapboxSuggestions', () => {
  it('maps a feature to the four form fields, preferring the short region code', () => {
    const [suggestion] = parseMapboxSuggestions({
      features: [
        feature({
          name: '123 Main Street',
          full_address: '123 Main Street, Springfield, Illinois 62701, United States',
          place: 'Springfield',
          regionCode: 'IL',
          regionName: 'Illinois',
          postcode: '62701',
        }),
      ],
    });
    expect(suggestion).toEqual({
      id: 'mb-1',
      label: '123 Main Street, Springfield, Illinois 62701, United States',
      addressLine1: '123 Main Street',
      city: 'Springfield',
      region: 'IL',
      postalCode: '62701',
    });
  });

  it('falls back to the region name and a built label when Mapbox omits them', () => {
    const [suggestion] = parseMapboxSuggestions({
      features: [
        feature({
          name: '5 Oak Ave',
          place_formatted: 'Bend, Oregon 97701, United States',
          place: 'Bend',
          regionName: 'Oregon',
          postcode: '97701',
        }),
      ],
    });
    expect(suggestion?.region).toBe('Oregon');
    expect(suggestion?.label).toBe('5 Oak Ave, Bend, Oregon 97701, United States');
  });

  it('drops a feature with no street line and tolerates missing context', () => {
    const suggestions = parseMapboxSuggestions({
      features: [feature({ place: 'Nowhere' }), feature({ name: 'Lone Street' })],
    });
    expect(suggestions).toHaveLength(1);
    expect(suggestions[0]).toMatchObject({
      addressLine1: 'Lone Street',
      city: '',
      region: '',
      postalCode: '',
    });
  });

  it('returns an empty list for a body that is not a feature collection', () => {
    expect(parseMapboxSuggestions(null)).toEqual([]);
    expect(parseMapboxSuggestions({})).toEqual([]);
    expect(parseMapboxSuggestions({ features: 'nope' })).toEqual([]);
  });
});

describe('suggestAddresses', () => {
  it('parses the body when Mapbox answers 200', async () => {
    const fetchImpl = (url: string) => {
      expect(url).toContain('access_token=tok');
      return Promise.resolve(
        Response.json({ features: [feature({ name: '1 First St', place: 'Town' })] }),
      );
    };
    const suggestions = await suggestAddresses('tok', '1 First', fetchImpl);
    expect(suggestions).toEqual([
      {
        id: 'mb-1',
        label: '1 First St',
        addressLine1: '1 First St',
        city: 'Town',
        region: '',
        postalCode: '',
      },
    ]);
  });

  it('throws when Mapbox answers non-2xx, so the route reports a failure', async () => {
    await expect(
      suggestAddresses('tok', 'x', () => Promise.resolve(new Response('nope', { status: 401 }))),
    ).rejects.toThrow('401');
  });
});

/** A property's address as the form saves it. */
const HARBOR = {
  addressLine1: '418 Harbor Street',
  addressLine2: 'Suite 200',
  city: 'Portland',
  region: 'OR',
  postalCode: '97209',
};

/** A Mapbox v6 match at `coordinates`, rated `confidence` (its `match_code`). */
function located(coordinates: number[], confidence?: string) {
  return {
    geometry: { coordinates },
    properties: confidence === undefined ? {} : { match_code: { confidence } },
  };
}

describe('locateAddress', () => {
  it('asks for the best match only and reads its point', async () => {
    const fetchImpl = (url: string) => {
      expect(url).toContain('limit=1');
      expect(url).toContain('access_token=tok');
      return Promise.resolve(Response.json({ features: [located([-123.02, 44.05], 'exact')] }));
    };
    expect(await locateAddress('tok', HARBOR, fetchImpl)).toEqual({
      latitude: 44.05,
      longitude: -123.02,
    });
  });

  it('answers null for no match or a body without a point, and throws on non-2xx', async () => {
    expect(
      await locateAddress('tok', HARBOR, () => Promise.resolve(Response.json({ features: [] }))),
    ).toBeNull();
    expect(parseMapboxLocation({ features: [{ geometry: { coordinates: [1] } }] })).toBeNull();
    expect(parseMapboxLocation('nope')).toBeNull();
    await expect(
      locateAddress('tok', HARBOR, () => Promise.resolve(new Response('nope', { status: 500 }))),
    ).rejects.toThrow('500');
  });
});

describe('placing an address Mapbox may not know', () => {
  it('sends the street, city, region, and postcode as structured parts, without the unit line', () => {
    const url = new URL(mapboxLocateUrl('tok', HARBOR) ?? '');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      address_line1: '418 Harbor Street',
      place: 'Portland',
      region: 'OR',
      postcode: '97209',
      autocomplete: 'false',
      limit: '1',
      access_token: 'tok',
    });
    // The suite is nowhere in the request, and there is no free-text query.
    expect(url.search).not.toContain('Suite');
    expect(url.searchParams.has('q')).toBe(false);
    // A blank part is left out rather than sent empty; no parts at all asks nothing.
    const noCity = new URL(mapboxLocateUrl('tok', { ...HARBOR, city: ' ' }) ?? '');
    expect(noCity.searchParams.has('place')).toBe(false);
    expect(noCity.searchParams.get('postcode')).toBe('97209');
    const blank = {
      addressLine1: '',
      addressLine2: 'Suite 2',
      city: '',
      region: '',
      postalCode: '',
    };
    expect(mapboxLocateUrl('tok', blank)).toBeNull();
  });

  it('places nothing for a match Mapbox rates low, and places a match it stands behind', async () => {
    // Mapbox's nearest guess for an address it does not know: Warrenton, 90 miles off.
    const warrenton = located([-123.918948, 46.16469], 'low');
    expect(parseMapboxLocation({ features: [warrenton] })).toBeNull();
    const asked: string[] = [];
    const guess = (url: string) => {
      asked.push(url);
      return Promise.resolve(Response.json({ features: [warrenton] }));
    };
    expect(await locateAddress('tok', HARBOR, guess)).toBeNull();
    expect(asked).toHaveLength(1);
    // Nothing to look up: nothing is asked.
    const blank = { addressLine1: '', addressLine2: '', city: '', region: '', postalCode: '' };
    expect(await locateAddress('tok', blank, guess)).toBeNull();
    expect(asked).toHaveLength(1);
    // Every rating Mapbox stands behind places the pin, as does a match it did not rate.
    for (const confidence of ['exact', 'high', 'medium', undefined]) {
      expect(parseMapboxLocation({ features: [located([-122.68, 45.52], confidence)] })).toEqual({
        latitude: 45.52,
        longitude: -122.68,
      });
    }
  });
});
