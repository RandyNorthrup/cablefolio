// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { jpegHeader, jpegWithoutFrame, pngHeader } from '../../test/images.ts';
import { AppError } from '../http/errors.ts';
import { inspectImage } from './inspect.ts';

const LIMIT = 1024;
const WIDTH = 32;
const HEIGHT = 16;

async function failure(part: Blob, what = 'photo'): Promise<AppError> {
  try {
    await inspectImage(part, LIMIT, what);
  } catch (error) {
    if (error instanceof AppError) {
      return error;
    }
    throw error;
  }
  throw new Error('expected inspectImage to reject');
}

describe('inspectImage', () => {
  it('returns the bytes, the sniffed type, and the header size for a valid image', async () => {
    const bytes = jpegHeader(WIDTH, HEIGHT);
    const result = await inspectImage(new Blob([bytes], { type: 'text/plain' }), LIMIT, 'photo');
    expect(result.contentType).toBe('image/jpeg');
    expect(result.width).toBe(WIDTH);
    expect(result.height).toBe(HEIGHT);
    expect(result.bytes).toEqual(bytes);
  });

  it('rejects an empty part as a validation error', async () => {
    const error = await failure(new Blob([]));
    expect(error.status).toBe(HTTP_STATUS.BAD_REQUEST);
    expect(error.message).toBe('The photo is empty');
  });

  it('rejects a part over the ceiling with 413 before reading it', async () => {
    const error = await failure(new Blob([new Uint8Array(LIMIT + 1)]), 'thumbnail');
    expect(error.status).toBe(HTTP_STATUS.PAYLOAD_TOO_LARGE);
    expect(error.message).toMatch(/thumbnail is larger than/u);
  });

  it('rejects bytes that are not an accepted image with 415', async () => {
    const error = await failure(new Blob(['<html>'], { type: 'image/png' }));
    expect(error.status).toBe(HTTP_STATUS.UNSUPPORTED_MEDIA_TYPE);
    expect(error.message).toMatch(/JPEG, PNG, or WebP/u);
  });

  it('rejects an image whose header cannot be read with 415', async () => {
    const error = await failure(new Blob([jpegWithoutFrame()]));
    expect(error.status).toBe(HTTP_STATUS.UNSUPPORTED_MEDIA_TYPE);
    expect(error.message).toMatch(/header could not be read/u);
    const truncated = await failure(new Blob([pngHeader(WIDTH, HEIGHT).subarray(0, 12)]));
    expect(truncated.status).toBe(HTTP_STATUS.UNSUPPORTED_MEDIA_TYPE);
  });
});

describe('inspectImage pixel ceiling', () => {
  // A header can declare any size in a few bytes: 60000 × 60000 is 3.6
  // gigapixels in a file under a kilobyte, a decompression bomb for whatever
  // draws it. The ceiling is on what the header declares.
  it('refuses an image whose header declares more than the pixel ceiling, with 413', async () => {
    const error = await failure(new Blob([pngHeader(60_000, 60_000)]), 'signature');
    expect(error.status).toBe(HTTP_STATUS.PAYLOAD_TOO_LARGE);
    expect(error.message).toBe(
      'The signature is 60000 × 60000 pixels; the most this app takes is 40 megapixels',
    );
  });

  it('takes an image right at the ceiling', async () => {
    const result = await inspectImage(new Blob([pngHeader(8000, 5000)]), LIMIT, 'photo');
    expect(result.width * result.height).toBe(40_000_000);
  });
});
