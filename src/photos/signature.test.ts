// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it, vi } from 'vitest';
import {
  SIGNATURE_HEIGHT_PX,
  SIGNATURE_INK_COLOUR,
  SIGNATURE_PAPER_COLOUR,
  SIGNATURE_STROKE_RATIO,
  SIGNATURE_WIDTH_PX,
} from '../constants.ts';
import { hasInk, paintSignature, SIGNATURE_SIZE, signatureCommands } from './signature.ts';

// The signing pad's geometry, without a canvas: strokes in fractions of the
// pad become polylines at the stored image's size, a tap is not ink, and the
// paper is filled before the ink so the picture reads on a dark page too.

describe('signature strokes', () => {
  it('counts a stroke that went somewhere as ink, and a tap or nothing as none', () => {
    expect(hasInk([])).toBe(false);
    expect(hasInk([[{ x: 0.5, y: 0.5 }]])).toBe(false);
    expect(
      hasInk([
        [
          { x: 0.1, y: 0.5 },
          { x: 0.2, y: 0.6 },
        ],
      ]),
    ).toBe(true);
  });

  it('draws each stroke as one polyline at the image’s size, in ink scaled to its height', () => {
    const commands = signatureCommands(
      [
        [
          { x: 0, y: 0 },
          { x: 0.5, y: 1 },
        ],
        [{ x: 0.9, y: 0.9 }],
      ],
      SIGNATURE_SIZE,
    );
    expect(commands).toEqual([
      {
        op: 'polyline',
        points: [
          { x: 0, y: 0 },
          { x: SIGNATURE_WIDTH_PX / 2, y: SIGNATURE_HEIGHT_PX },
        ],
        pen: { width: SIGNATURE_HEIGHT_PX * SIGNATURE_STROKE_RATIO, colour: SIGNATURE_INK_COLOUR },
      },
    ]);
    expect(SIGNATURE_SIZE.width).toBe(SIGNATURE_SIZE.height * 3);
  });

  it('fills the paper before any ink goes on it', () => {
    const calls: string[] = [];
    const context = {
      set fillStyle(value: string) {
        calls.push(`fill ${value}`);
      },
      fillRect: vi.fn(() => calls.push('paper')),
      save: vi.fn(),
      restore: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      stroke: vi.fn(() => calls.push('ink')),
    } as unknown as CanvasRenderingContext2D;
    paintSignature(
      context,
      [
        [
          { x: 0.1, y: 0.1 },
          { x: 0.9, y: 0.9 },
        ],
      ],
      SIGNATURE_SIZE,
    );
    expect(calls).toEqual([`fill ${SIGNATURE_PAPER_COLOUR}`, 'paper', 'ink']);
  });
});
