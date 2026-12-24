// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import {
  jpegHeader,
  jpegWithoutFrame,
  pngHeader,
  webpExtendedHeader,
  webpLosslessHeader,
  webpLossyHeader,
} from '../../test/images.ts';
import { imageDimensions, shownDimensions } from './dimensions.ts';

const WIDTH = 640;
const HEIGHT = 480;
const HEADER_TOO_SHORT = 20;

describe('imageDimensions', () => {
  it('reads the PNG IHDR chunk', () => {
    expect(imageDimensions('image/png', pngHeader(WIDTH, HEIGHT))).toEqual({
      width: WIDTH,
      height: HEIGHT,
    });
  });

  it('walks JPEG segments to the start-of-frame marker', () => {
    expect(imageDimensions('image/jpeg', jpegHeader(WIDTH, HEIGHT))).toEqual({
      width: WIDTH,
      height: HEIGHT,
    });
  });

  it('skips JPEG fill bytes and standalone restart markers', () => {
    const bytes = jpegHeader(WIDTH, HEIGHT, { fillBytes: 3, restartMarkers: 2 });
    expect(imageDimensions('image/jpeg', bytes)).toEqual({ width: WIDTH, height: HEIGHT });
  });

  it('reads each WebP container variant', () => {
    expect(imageDimensions('image/webp', webpLossyHeader(WIDTH, HEIGHT))).toEqual({
      width: WIDTH,
      height: HEIGHT,
    });
    expect(imageDimensions('image/webp', webpLosslessHeader(WIDTH, HEIGHT))).toEqual({
      width: WIDTH,
      height: HEIGHT,
    });
    expect(imageDimensions('image/webp', webpExtendedHeader(WIDTH, HEIGHT))).toEqual({
      width: WIDTH,
      height: HEIGHT,
    });
  });

  it('returns null when the header is truncated, malformed, or declares an empty image', () => {
    expect(
      imageDimensions('image/png', pngHeader(WIDTH, HEIGHT).subarray(0, HEADER_TOO_SHORT)),
    ).toBeNull();
    expect(imageDimensions('image/png', pngHeader(0, HEIGHT))).toBeNull();
    expect(imageDimensions('image/jpeg', jpegWithoutFrame())).toBeNull();
    expect(
      imageDimensions('image/jpeg', jpegHeader(WIDTH, HEIGHT).subarray(0, HEADER_TOO_SHORT)),
    ).toBeNull();
    expect(imageDimensions('image/jpeg', Uint8Array.from([0xff, 0xd8, 0x00, 0x00]))).toBeNull();
    expect(
      imageDimensions('image/webp', webpLossyHeader(WIDTH, HEIGHT).subarray(0, HEADER_TOO_SHORT)),
    ).toBeNull();
    expect(
      imageDimensions(
        'image/webp',
        webpLosslessHeader(WIDTH, HEIGHT).subarray(0, HEADER_TOO_SHORT),
      ),
    ).toBeNull();
    expect(
      imageDimensions(
        'image/webp',
        webpExtendedHeader(WIDTH, HEIGHT).subarray(0, HEADER_TOO_SHORT),
      ),
    ).toBeNull();
    const unknownChunk = webpLossyHeader(WIDTH, HEIGHT);
    unknownChunk.set(new TextEncoder().encode('ALPH'), 12);
    expect(imageDimensions('image/webp', unknownChunk)).toBeNull();
  });
});

describe('shownDimensions', () => {
  it('turns a phone’s portrait shot, which is stored lying on its side', () => {
    const shown = (orientation?: number) =>
      shownDimensions(
        'image/jpeg',
        jpegHeader(WIDTH, HEIGHT, orientation === undefined ? {} : { orientation }),
      );
    expect(shown()).toEqual({ width: WIDTH, height: HEIGHT });
    // Upside down is still as wide as it was; a quarter turn is not.
    expect(shown(3)).toEqual({ width: WIDTH, height: HEIGHT });
    expect(shown(6)).toEqual({ width: HEIGHT, height: WIDTH });
    expect(shown(8)).toEqual({ width: HEIGHT, height: WIDTH });
  });

  it('takes the other formats as they are, and is null for a header it cannot read', () => {
    expect(shownDimensions('image/png', pngHeader(WIDTH, HEIGHT))).toEqual({
      width: WIDTH,
      height: HEIGHT,
    });
    expect(shownDimensions('image/jpeg', jpegWithoutFrame())).toBeNull();
  });
});
