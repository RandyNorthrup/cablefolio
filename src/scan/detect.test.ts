// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  closeCamera,
  createDetector,
  openCamera,
  SCAN_FORMATS,
  scanFrame,
  scanningSupported,
} from './detect.ts';

// jsdom has neither a camera nor a decoder, which is exactly the state the
// unsupported branch has to handle; both are stubbed on the global for the
// supported one.

const FRAME: CanvasImageSource = document.createElement('canvas');

function fakeDetector(...results: DetectedBarcode[][]): BarcodeDetectorLike {
  const queue = [...results];
  return {
    detect: vi.fn(async () => await Promise.resolve(queue.shift() ?? [])),
  };
}

function code(rawValue: string): DetectedBarcode {
  return { rawValue, format: 'code_128' };
}

function stubCamera(stream: unknown): ReturnType<typeof vi.fn> {
  const getUserMedia = vi.fn(async () => await Promise.resolve(stream));
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
  return getUserMedia;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('scanFrame', () => {
  it('returns the first value a frame holds, trimmed', async () => {
    expect(await scanFrame(fakeDetector([code('  SN-4471 ')]), FRAME)).toBe('SN-4471');
  });

  it('returns nothing for a frame with no code, and skips a code with no text', async () => {
    expect(await scanFrame(fakeDetector([]), FRAME)).toBeNull();
    expect(await scanFrame(fakeDetector([code(' '.repeat(3)), code('AA:BB')]), FRAME)).toBe(
      'AA:BB',
    );
    expect(await scanFrame(fakeDetector([code('')]), FRAME)).toBeNull();
  });

  it('reports a decoder that fails on a frame rather than reading it as empty', async () => {
    const detector: BarcodeDetectorLike = {
      detect: vi.fn(async () => await Promise.reject(new Error('video not ready'))),
    };
    await expect(scanFrame(detector, FRAME)).rejects.toThrow('video not ready');
  });
});

describe('scanningSupported and createDetector', () => {
  it('are false and null where the browser has no decoder', () => {
    stubCamera({});
    expect(scanningSupported()).toBe(false);
    expect(createDetector()).toBeNull();
  });

  it('is false where the browser has a decoder but no camera', () => {
    vi.stubGlobal('navigator', { mediaDevices: undefined });
    vi.stubGlobal(
      'BarcodeDetector',
      class {
        detect = vi.fn();
      },
    );
    expect(scanningSupported()).toBe(false);
  });

  it('builds a detector for the label formats when the browser has both', () => {
    stubCamera({});
    const constructed: unknown[] = [];
    vi.stubGlobal(
      'BarcodeDetector',
      class {
        constructor(options?: BarcodeDetectorOptions) {
          constructed.push(options);
        }
        detect = vi.fn();
      },
    );
    expect(scanningSupported()).toBe(true);
    expect(createDetector()).not.toBeNull();
    expect(constructed).toEqual([{ formats: SCAN_FORMATS }]);
  });
});

describe('openCamera and closeCamera', () => {
  it('asks for the rear camera and stops every track afterwards', async () => {
    const stop = vi.fn();
    const stream = { getTracks: () => [{ stop }, { stop }] };
    const getUserMedia = stubCamera(stream);
    const opened = await openCamera();
    expect(getUserMedia).toHaveBeenCalledWith({ video: { facingMode: 'environment' } });
    closeCamera(opened);
    expect(stop).toHaveBeenCalledTimes(2);
  });

  it('says so rather than returning an empty stream where there is no camera API', async () => {
    vi.stubGlobal('navigator', { mediaDevices: undefined });
    await expect(openCamera()).rejects.toThrow('no camera API');
  });
});
