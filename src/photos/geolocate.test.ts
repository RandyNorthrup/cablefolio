// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it, vi } from 'vitest';
import { readPoint, sessionPoint } from './geolocate.ts';

// The position a photo is stamped with. What matters is that a refusal is an
// answer rather than a failure: every path below must resolve, because the
// upload goes on either way.

function geolocationThat(
  behave: (
    success: PositionCallback,
    failure: PositionErrorCallback,
    options?: PositionOptions,
  ) => void,
): Geolocation {
  const watching = vi.fn(() => 0);
  return { getCurrentPosition: behave, watchPosition: watching, clearWatch: watching };
}

function coordsOf(latitude: number, longitude: number, accuracy: number): GeolocationPosition {
  const coords = { latitude, longitude, accuracy };
  const position = { coords, timestamp: 0 };
  // Only the three coordinates the reader touches are real; the rest of the
  // browser's interface is not built, because nothing here reads it.
  return position as unknown as GeolocationPosition;
}

describe('readPoint', () => {
  it('reports the browser position with its accuracy', async () => {
    const geolocation = geolocationThat((success) => {
      success(coordsOf(37.77493, -122.41942, 12.5));
    });
    await expect(readPoint(geolocation)).resolves.toEqual({
      latitude: 37.77493,
      longitude: -122.41942,
      accuracyMeters: 12.5,
    });
  });

  it('reads an accuracy the browser could not give as unknown rather than as a number', async () => {
    const geolocation = geolocationThat((success) => {
      success(coordsOf(1, 2, Number.NaN));
    });
    await expect(readPoint(geolocation)).resolves.toEqual({
      latitude: 1,
      longitude: 2,
      accuracyMeters: null,
    });
  });

  it('answers no point when the person refuses, rather than rejecting', async () => {
    const refusal: Pick<GeolocationPositionError, 'code' | 'message'> = {
      code: 1,
      message: 'User denied Geolocation',
    };
    const geolocation = geolocationThat((_success, failure) => {
      failure(refusal as GeolocationPositionError);
    });
    await expect(readPoint(geolocation)).resolves.toBeNull();
  });

  it('answers no point when the browser has no Geolocation API at all', async () => {
    const missing = {
      getCurrentPosition: () => {
        throw new TypeError('geolocation is undefined');
      },
    };
    await expect(readPoint(missing as unknown as Geolocation)).resolves.toBeNull();
  });

  it('asks for a fresh, bounded fix rather than waiting indefinitely', async () => {
    let asked: PositionOptions | undefined;
    const geolocation = geolocationThat((success, _failure, options) => {
      asked = options;
      success(coordsOf(0, 0, 1));
    });
    await readPoint(geolocation);
    expect(asked?.timeout).toBeGreaterThan(0);
    expect(asked?.enableHighAccuracy).toBe(true);
  });
});

describe('sessionPoint', () => {
  it('asks the browser once and answers every later caller from that one ask', async () => {
    const getCurrentPosition = vi.fn((success: PositionCallback) => {
      success(coordsOf(51.5, -0.12, 8));
    });
    vi.stubGlobal('navigator', { geolocation: { getCurrentPosition } });
    const first = await sessionPoint();
    const second = await sessionPoint();
    expect(first).toEqual({ latitude: 51.5, longitude: -0.12, accuracyMeters: 8 });
    expect(second).toEqual(first);
    expect(getCurrentPosition).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });
});
