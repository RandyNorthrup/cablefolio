// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { afterEach, describe, expect, it, vi } from 'vitest';
import { AVATAR_EDGE_PX, PHOTO_MAX_EDGE_PX, PHOTO_THUMB_EDGE_PX } from '../../shared/constants.ts';
import {
  centredSquare,
  fitWithin,
  prepareAvatar,
  preparePhoto,
  UnreadableImageError,
} from './prepare.ts';

// jsdom has no image decoder or canvas, so the browser APIs are stubbed just
// enough to prove the sizing and the two encodes; real browsers exercise the
// same path in the Playwright upload journey.

const SOURCE = { width: 4000, height: 3000 };
const SCALE_LANDSCAPE = 4 / 3;

interface CanvasStub {
  width: number;
  height: number;
  getContext: () => { drawImage: ReturnType<typeof vi.fn> } | null;
  toBlob: (callback: (blob: Blob | null) => void, type: string, quality: number) => void;
}

function stubBrowser(options: { context?: boolean; blob?: boolean } = {}): {
  canvases: CanvasStub[];
  drawImage: ReturnType<typeof vi.fn>;
  close: ReturnType<typeof vi.fn>;
} {
  const drawImage = vi.fn();
  const close = vi.fn();
  const canvases: CanvasStub[] = [];
  vi.stubGlobal(
    'createImageBitmap',
    vi.fn(async () => await Promise.resolve({ ...SOURCE, close })),
  );
  vi.spyOn(document, 'createElement').mockImplementation(() => {
    const canvas: CanvasStub = {
      width: 0,
      height: 0,
      getContext: () => (options.context === false ? null : { drawImage }),
      toBlob: (callback, type) => {
        callback(options.blob === false ? null : new Blob(['jpeg'], { type }));
      },
    };
    canvases.push(canvas);
    return canvas as unknown as HTMLElement;
  });
  return { canvases, drawImage, close };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('fitWithin', () => {
  it('scales down to the longest edge and never scales up', () => {
    expect(fitWithin(SOURCE, PHOTO_MAX_EDGE_PX)).toEqual({
      width: PHOTO_MAX_EDGE_PX,
      height: Math.round(PHOTO_MAX_EDGE_PX / SCALE_LANDSCAPE),
    });
    expect(fitWithin({ width: 300, height: 900 }, PHOTO_THUMB_EDGE_PX)).toEqual({
      width: Math.round(PHOTO_THUMB_EDGE_PX / 3),
      height: PHOTO_THUMB_EDGE_PX,
    });
    expect(fitWithin({ width: 10, height: 20 }, PHOTO_MAX_EDGE_PX)).toEqual({
      width: 10,
      height: 20,
    });
    expect(fitWithin({ width: 1, height: 100_000 }, PHOTO_THUMB_EDGE_PX).width).toBe(1);
  });
});

describe('preparePhoto', () => {
  it('encodes an oriented full-size JPEG and a thumbnail, then releases the bitmap', async () => {
    const { canvases, drawImage, close } = stubBrowser();
    const prepared = await preparePhoto(new Blob(['raw']));
    expect(vi.mocked(createImageBitmap)).toHaveBeenCalledWith(expect.any(Blob), {
      imageOrientation: 'from-image',
    });
    expect(prepared.width).toBe(PHOTO_MAX_EDGE_PX);
    expect(prepared.height).toBe(Math.round(PHOTO_MAX_EDGE_PX / SCALE_LANDSCAPE));
    expect(canvases.map((canvas) => [canvas.width, canvas.height])).toEqual([
      [PHOTO_MAX_EDGE_PX, Math.round(PHOTO_MAX_EDGE_PX / SCALE_LANDSCAPE)],
      [PHOTO_THUMB_EDGE_PX, Math.round(PHOTO_THUMB_EDGE_PX / SCALE_LANDSCAPE)],
    ]);
    expect(drawImage).toHaveBeenCalledTimes(2);
    expect(prepared.file.type).toBe('image/jpeg');
    expect(prepared.thumb.type).toBe('image/jpeg');
    expect(close).toHaveBeenCalledOnce();
  });

  it('reports an undecodable file in plain language', async () => {
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(async () => await Promise.reject(new Error('decode failed'))),
    );
    await expect(preparePhoto(new Blob(['heic']))).rejects.toBeInstanceOf(UnreadableImageError);
  });

  it('fails loudly, and still releases the bitmap, when the canvas cannot encode', async () => {
    const noContext = stubBrowser({ context: false });
    await expect(preparePhoto(new Blob(['raw']))).rejects.toThrow(/Canvas 2D/u);
    expect(noContext.close).toHaveBeenCalledOnce();
    vi.restoreAllMocks();
    const noBlob = stubBrowser({ blob: false });
    await expect(preparePhoto(new Blob(['raw']))).rejects.toThrow(/encoded as JPEG/u);
    expect(noBlob.close).toHaveBeenCalledOnce();
  });
});

describe('prepareAvatar', () => {
  it('crops the centered square and shrinks it to the avatar edge', async () => {
    const { canvases, drawImage, close } = stubBrowser();
    const blob = await prepareAvatar(new Blob(['x']));
    expect(blob.type).toBe('image/jpeg');
    expect(canvases).toHaveLength(1);
    expect(canvases[0]).toMatchObject({ width: AVATAR_EDGE_PX, height: AVATAR_EDGE_PX });
    // A 4000×3000 source: the 3000-pixel square starting 500 pixels in.
    expect(drawImage).toHaveBeenCalledWith(
      expect.anything(),
      500,
      0,
      3000,
      3000,
      0,
      0,
      AVATAR_EDGE_PX,
      AVATAR_EDGE_PX,
    );
    expect(close).toHaveBeenCalled();
  });

  it('never scales a small picture up, and reports encode failures', async () => {
    expect(centredSquare({ width: 100, height: 160 })).toEqual({ x: 0, y: 30, edge: 100 });
    stubBrowser({ blob: false });
    await expect(prepareAvatar(new Blob(['x']))).rejects.toThrow('encoded');
  });
});
