// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it, vi } from 'vitest';
import {
  ANNOTATION_COLOUR,
  ANNOTATION_HALO_COLOUR,
  ANNOTATION_MIN_DRAG,
  ANNOTATION_STROKE_RATIO,
  PHOTO_DEFAULT_SPAN,
} from '../constants.ts';
import {
  type Annotation,
  annotationCommands,
  burnIn,
  defaultAnnotation,
  drawCommands,
  isDrag,
  normalisedPoint,
  nudgeAnnotation,
  stretchAnnotation,
} from './annotate.ts';

// The command list is pure, so the geometry is asserted directly; the
// drawing pass is checked against a recording context, because jsdom has no
// canvas of its own.

const SIZE = { width: 2000, height: 1000 };
const THUMB = { width: 200, height: 100 };

const arrow: Annotation = { tool: 'arrow', from: { x: 0.1, y: 0.2 }, to: { x: 0.6, y: 0.4 } };
const box: Annotation = { tool: 'rectangle', from: { x: 0.8, y: 0.9 }, to: { x: 0.3, y: 0.4 } };
const label: Annotation = { tool: 'text', at: { x: 0.5, y: 0.5 }, text: 'Port 12' };

function rect(width: number, height: number): DOMRect {
  return new DOMRect(100, 50, width, height);
}

interface Recorded {
  readonly calls: string[];
  readonly context: CanvasRenderingContext2D;
}

/** A 2D context that records what it was asked to do, and nothing more. */
function recordingContext(): Recorded {
  const calls: string[] = [];
  const record =
    (name: string) =>
    (...args: unknown[]) => {
      calls.push(`${name}(${args.map(String).join(',')})`);
    };
  const recorder = {
    save: record('save'),
    restore: record('restore'),
    beginPath: record('beginPath'),
    moveTo: record('moveTo'),
    lineTo: record('lineTo'),
    stroke: record('stroke'),
    strokeRect: record('strokeRect'),
    strokeText: record('strokeText'),
    fillText: record('fillText'),
    set lineWidth(value: number) {
      calls.push(`lineWidth=${String(Math.round(value))}`);
    },
    set strokeStyle(value: string) {
      calls.push(`strokeStyle=${value}`);
    },
    set fillStyle(value: string) {
      calls.push(`fillStyle=${value}`);
    },
    set font(value: string) {
      calls.push(`font=${value}`);
    },
    set lineCap(value: string) {
      calls.push(`lineCap=${value}`);
    },
    set lineJoin(value: string) {
      calls.push(`lineJoin=${value}`);
    },
    set textBaseline(value: string) {
      calls.push(`textBaseline=${value}`);
    },
  };
  const context = recorder as unknown as CanvasRenderingContext2D;
  return { calls, context };
}

describe('normalisedPoint', () => {
  it('turns a pointer position into a fraction of each edge, clamped to the picture', () => {
    expect(normalisedPoint(rect(400, 200), 300, 150)).toEqual({ x: 0.5, y: 0.5 });
    expect(normalisedPoint(rect(400, 200), 0, 0)).toEqual({ x: 0, y: 0 });
    expect(normalisedPoint(rect(400, 200), 9000, 9000)).toEqual({ x: 1, y: 1 });
  });

  it('reads as the corner when the element has not been laid out', () => {
    expect(normalisedPoint(rect(0, 0), 300, 150)).toEqual({ x: 0, y: 0 });
  });
});

describe('isDrag', () => {
  it('separates a drag from a tap by the minimum movement', () => {
    expect(isDrag({ x: 0, y: 0 }, { x: ANNOTATION_MIN_DRAG * 2, y: 0 })).toBe(true);
    expect(isDrag({ x: 0, y: 0 }, { x: ANNOTATION_MIN_DRAG / 2, y: 0 })).toBe(false);
    expect(isDrag({ x: 0.1, y: 0.1 }, { x: 0.1, y: 0.1 })).toBe(false);
  });
});

describe('annotationCommands', () => {
  it('draws every mark twice: a wide halo, then the bright stroke over it', () => {
    const commands = annotationCommands([arrow], SIZE);
    expect(commands).toHaveLength(2);
    const [halo, stroke] = commands;
    expect(halo?.pen?.colour).toBe(ANNOTATION_HALO_COLOUR);
    expect(stroke?.pen?.colour).toBe(ANNOTATION_COLOUR);
    expect(halo?.pen?.width).toBeGreaterThan(stroke?.pen?.width ?? 0);
    expect(stroke?.pen?.width).toBeCloseTo(SIZE.width * ANNOTATION_STROKE_RATIO);
  });

  it('places an arrow shaft in pixels and hangs two barbs off its head', () => {
    const [first] = annotationCommands([arrow], SIZE);
    expect(first?.op).toBe('polyline');
    const points = first?.op === 'polyline' ? first.points : [];
    expect(points[0]).toEqual({ x: 200, y: 200 });
    expect(points[1]).toEqual({ x: 1200, y: 400 });
    // Head, barb, head again, barb: one stroke for the whole arrow.
    expect(points).toHaveLength(5);
    expect(points[3]).toEqual(points[1]);
    expect(points[2]).not.toEqual(points[4]);
  });

  it('normalizes a box dragged from any corner into a positive rectangle', () => {
    const [first] = annotationCommands([box], SIZE);
    expect(first).toMatchObject({ op: 'rectangle', x: 600, y: 400, width: 1000, height: 500 });
  });

  it('strokes text for its halo and fills it for the bright pass', () => {
    const [halo, fill] = annotationCommands([label], SIZE);
    expect(halo).toMatchObject({ op: 'text', text: 'Port 12', x: 1000, y: 500, fill: null });
    expect(fill).toMatchObject({ op: 'text', pen: null, fill: ANNOTATION_COLOUR });
    expect(halo?.op === 'text' ? halo.font : '').toMatch(/^\d+px /u);
  });

  it('scales the same marks down with the thumbnail, so both show the same thing', () => {
    const full = annotationCommands([box], SIZE)[0];
    const small = annotationCommands([box], THUMB)[0];
    expect(full?.op === 'rectangle' ? full.width : 0).toBe(1000);
    expect(small?.op === 'rectangle' ? small.width : 0).toBe(100);
    expect(small?.pen?.width ?? 0).toBeLessThan(full?.pen?.width ?? 0);
  });

  it('draws nothing at all when nothing was marked', () => {
    expect(annotationCommands([], SIZE)).toEqual([]);
  });
});

describe('drawCommands', () => {
  it('puts a polyline, a box, and text on the context and leaves its settings as they were', () => {
    const { calls, context } = recordingContext();
    drawCommands(context, annotationCommands([arrow, box, label], SIZE));
    expect(calls[0]).toBe('save()');
    expect(calls.at(-1)).toBe('restore()');
    expect(calls).toContain('moveTo(200,200)');
    expect(calls).toContain('lineTo(1200,400)');
    expect(calls).toContain('strokeRect(600,400,1000,500)');
    expect(calls).toContain('strokeText(Port 12,1000,500)');
    expect(calls).toContain('fillText(Port 12,1000,500)');
    expect(calls).toContain(`strokeStyle=${ANNOTATION_HALO_COLOUR}`);
    expect(calls).toContain(`fillStyle=${ANNOTATION_COLOUR}`);
  });

  it('touches the context only to save and restore when there is nothing to draw', () => {
    const { calls, context } = recordingContext();
    drawCommands(context, []);
    expect(calls.filter((call) => call.startsWith('stroke'))).toEqual([]);
    expect(calls.filter((call) => call.startsWith('fillText'))).toEqual([]);
  });
});

describe('burnIn', () => {
  it('gives preparePhoto a hook that draws the marks at whatever size it is encoding', () => {
    const { calls, context } = recordingContext();
    const draw = vi.fn(burnIn([box]));
    draw(context, THUMB);
    expect(draw).toHaveBeenCalledTimes(1);
    expect(calls).toContain('strokeRect(60,40,100,50)');
  });
});

describe('defaultAnnotation and nudgeAnnotation (WCAG 2.5.7)', () => {
  it('places centered arrows, rectangles, and trimmed text without dragging, and rejects blank text', () => {
    const half = PHOTO_DEFAULT_SPAN / 2;
    expect(defaultAnnotation('arrow', '')).toEqual({
      tool: 'arrow',
      from: { x: 0.5 - half, y: 0.5 - half },
      to: { x: 0.5 + half, y: 0.5 + half },
    });
    expect(defaultAnnotation('rectangle', '')).toEqual({
      tool: 'rectangle',
      from: { x: 0.5 - half, y: 0.5 - half },
      to: { x: 0.5 + half, y: 0.5 + half },
    });
    expect(defaultAnnotation('text', '  Patch 4  ')).toEqual({
      tool: 'text',
      at: { x: 0.5, y: 0.5 },
      text: 'Patch 4',
    });
    expect(defaultAnnotation('text', ' '.repeat(3))).toBeNull();
  });

  it('nudges marks and stops at photo edges without squashing multi-point geometry', () => {
    const movedText = nudgeAnnotation(label, 0.8, -0.9);
    expect(movedText).toEqual({ tool: 'text', at: { x: 1, y: 0 }, text: 'Port 12' });

    const pushedArrow = nudgeAnnotation(arrow, -0.5, 0.9);
    expect(pushedArrow.tool).toBe('arrow');
    const moved = pushedArrow.tool === 'arrow' ? pushedArrow : null;
    expect(moved?.from.x).toBeCloseTo(0);
    expect(moved?.to.x).toBeCloseTo(0.5);
    expect(moved?.from.y).toBeCloseTo(0.8);
    expect(moved?.to.y).toBeCloseTo(1);
  });

  it('resizes an arrow and a box by the end they were dragged to, never to nothing', () => {
    const start = { x: 0.4, y: 0.4 };
    const box = { tool: 'rectangle', from: start, to: { x: 0.6, y: 0.6 } } as const;
    const wider = stretchAnnotation(box, 0.1, 0);
    expect(wider.tool === 'rectangle' ? wider.from : null).toEqual(start);
    expect(wider.tool === 'rectangle' ? wider.to.x : 0).toBeCloseTo(0.7);
    expect(stretchAnnotation(box, 0.9, 0)).toMatchObject({ to: { x: 1, y: 0.6 } });
    // Onto its own start it would be a mark nobody could see.
    expect(stretchAnnotation(box, -0.2, -0.2)).toBe(box);
    expect(stretchAnnotation(label, 0.1, 0.1)).toBe(label);
  });
});
