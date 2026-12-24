// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { binarise, cropBetween, cropPixels, frameCrop, otsuThreshold } from './ocr-image.ts';

// Getting a label ready for OCR: the crop the technician drew is mapped onto
// the camera's own frame, and the pixels cut to black and white at the level
// that best splits ink from label.

describe('cropBetween', () => {
  it('makes a rectangle from a drag in either direction, kept inside the frame', () => {
    const drawn = cropBetween({ x: 0.2, y: 0.3 }, { x: 0.6, y: 0.5 });
    expect([drawn?.x, drawn?.y]).toEqual([0.2, 0.3]);
    expect(drawn?.width).toBeCloseTo(0.4);
    expect(drawn?.height).toBeCloseTo(0.2);
    const backwards = cropBetween({ x: 1.2, y: 0.5 }, { x: 0.5, y: -0.1 });
    expect(backwards?.x).toBe(0.5);
    expect(backwards?.y).toBe(0);
    expect(backwards?.width).toBeCloseTo(0.5);
    expect(backwards?.height).toBeCloseTo(0.5);
  });

  it('reads a tap, or a sliver, as no rectangle at all', () => {
    expect(cropBetween({ x: 0.5, y: 0.5 }, { x: 0.5, y: 0.5 })).toBeNull();
    expect(cropBetween({ x: 0.1, y: 0.5 }, { x: 0.9, y: 0.52 })).toBeNull();
  });
});

describe('frameCrop and cropPixels', () => {
  it('maps a crop on a covering preview onto the frame it crops', () => {
    // A 4:3 frame shown in a square box: the frame's sides are cut off.
    const whole = frameCrop(
      { x: 0, y: 0, width: 1, height: 1 },
      { width: 300, height: 300 },
      { width: 400, height: 300 },
    );
    expect(whole.x).toBeCloseTo(0.125);
    expect(whole.width).toBeCloseTo(0.75);
    expect(whole.y).toBeCloseTo(0);
    expect(whole.height).toBeCloseTo(1);
    // Where the shapes match, the fractions carry over unchanged.
    expect(
      frameCrop(
        { x: 0.1, y: 0.4, width: 0.8, height: 0.2 },
        { width: 400, height: 300 },
        { width: 1280, height: 960 },
      ),
    ).toEqual({ x: 0.1, y: 0.4, width: 0.8, height: 0.2 });
  });

  it('turns fractions into whole pixels that stay inside the frame', () => {
    expect(cropPixels({ x: 0.1, y: 0.4, width: 0.8, height: 0.2 }, 1280, 720)).toEqual({
      sx: 128,
      sy: 288,
      sw: 1024,
      sh: 144,
    });
    expect(cropPixels({ x: 0.9, y: 0.9, width: 0.5, height: 0.5 }, 100, 100)).toEqual({
      sx: 90,
      sy: 90,
      sw: 10,
      sh: 10,
    });
  });
});

describe('otsuThreshold and binarise', () => {
  it('splits two groups of gray between them', () => {
    const histogram = Array.from({ length: 256 }, () => 0);
    histogram[40] = 100;
    histogram[200] = 300;
    const threshold = otsuThreshold(histogram);
    expect(threshold).toBeGreaterThanOrEqual(40);
    expect(threshold).toBeLessThan(200);
  });

  it('turns dark ink black and the label white, whatever the color', () => {
    // Two pixels of dark blue ink, two of a pale yellow label.
    const pixels = new Uint8ClampedArray([
      20, 30, 90, 255, 25, 35, 95, 255, 240, 230, 160, 255, 235, 225, 150, 128,
    ]);
    binarise(pixels);
    expect([...pixels]).toEqual([
      0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 255, 255, 255, 255, 255, 255,
    ]);
  });
});
