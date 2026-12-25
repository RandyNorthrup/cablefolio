// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PHOTO_DEFAULT_SPAN, PHOTO_NUDGE_STEP } from '../constants.ts';
import { PhotoAnnotator } from './PhotoAnnotator.tsx';
import type { Annotation } from './annotate.ts';

// jsdom has no canvas and no layout, so both are stubbed: a 2D context that
// records what it was told to draw, and a fixed box for the canvas, so a
// drag has coordinates to be a fraction of.

const BOX = new DOMRect(0, 0, 400, 200);

function stubCanvas(withContext = true): { readonly strokes: number } {
  const state = { strokes: 0 };
  vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockReturnValue(BOX);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() =>
    withContext
      ? ({
          save: vi.fn(),
          restore: vi.fn(),
          clearRect: vi.fn(),
          beginPath: vi.fn(),
          moveTo: vi.fn(),
          lineTo: vi.fn(),
          stroke: vi.fn(() => {
            state.strokes += 1;
          }),
          strokeRect: vi.fn(() => {
            state.strokes += 1;
          }),
          strokeText: vi.fn(),
          fillText: vi.fn(),
        } as unknown as CanvasRenderingContext2D)
      : null,
  );
  return state;
}

function renderAnnotator(withContext = true) {
  const state = stubCanvas(withContext);
  const onDone = vi.fn();
  const onCancel = vi.fn();
  render(
    <PhotoAnnotator
      title="Annotate rack.jpg"
      source={new Blob(['jpeg'], { type: 'image/jpeg' })}
      onDone={onDone}
      onCancel={onCancel}
    />,
  );
  // The picture's own size arrives with its load event.
  fireEvent.load(screen.getByAltText('What the marks are drawn on'));
  return { onDone, onCancel, state };
}

function canvas(): HTMLElement {
  return screen.getByLabelText(/^Marks on the photo:/u);
}

/** A pointer gesture across the canvas, in client coordinates. */
function drag(from: readonly [number, number], to: readonly [number, number]): void {
  const target = canvas();
  fireEvent.pointerDown(target, { clientX: from[0], clientY: from[1] });
  fireEvent.pointerMove(target, { clientX: to[0], clientY: to[1] });
  fireEvent.pointerUp(target, { clientX: to[0], clientY: to[1] });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('PhotoAnnotator', () => {
  it('makes an arrow and a box from drags and hands them over on Done', () => {
    const { onDone } = renderAnnotator();
    expect(screen.getByRole('button', { name: 'Arrow' })).toHaveAttribute('aria-pressed', 'true');
    drag([40, 20], [200, 100]);
    expect(canvas()).toHaveAccessibleName('Marks on the photo: 1');

    fireEvent.click(screen.getByRole('button', { name: 'Box' }));
    drag([100, 40], [300, 160]);
    expect(canvas()).toHaveAccessibleName('Marks on the photo: 2');

    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    const shapes = onDone.mock.calls[0]?.[0] as readonly Annotation[];
    expect(shapes.map((shape) => shape.tool)).toEqual(['arrow', 'rectangle']);
    expect(shapes[0]).toEqual({
      tool: 'arrow',
      from: { x: 0.1, y: 0.1 },
      to: { x: 0.5, y: 0.5 },
    });
  });

  it('draws the marks on the canvas as they are made', () => {
    const { state } = renderAnnotator();
    expect(state.strokes).toBe(0);
    drag([40, 20], [200, 100]);
    // A halo pass and a stroke pass for the one arrow.
    expect(state.strokes).toBeGreaterThanOrEqual(2);
  });

  it('makes nothing from a tap that did not move, and nothing from empty text', () => {
    const { onDone } = renderAnnotator();
    drag([40, 20], [41, 20]);
    expect(canvas()).toHaveAccessibleName('Marks on the photo: 0');

    fireEvent.click(screen.getByRole('button', { name: 'Text' }));
    fireEvent.pointerDown(canvas(), { clientX: 40, clientY: 20 });
    expect(canvas()).toHaveAccessibleName('Marks on the photo: 0');
    // Words first, then the tap places them.
    fireEvent.change(screen.getByLabelText('Text to place'), { target: { value: '  Port 12 ' } });
    fireEvent.pointerDown(canvas(), { clientX: 40, clientY: 20 });
    expect(canvas()).toHaveAccessibleName('Marks on the photo: 1');
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect((onDone.mock.calls[0]?.[0] as readonly Annotation[])[0]).toEqual({
      tool: 'text',
      at: { x: 0.1, y: 0.1 },
      text: 'Port 12',
    });
  });

  it('undoes the last mark and clears them all', () => {
    const { onDone } = renderAnnotator();
    expect(screen.getByRole('button', { name: 'Undo' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Clear' })).toBeDisabled();
    drag([40, 20], [200, 100]);
    drag([60, 30], [260, 120]);
    expect(canvas()).toHaveAccessibleName('Marks on the photo: 2');
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(canvas()).toHaveAccessibleName('Marks on the photo: 1');
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(canvas()).toHaveAccessibleName('Marks on the photo: 0');
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(onDone).toHaveBeenCalledWith([]);
  });

  it('leaves the photo alone on Cancel', () => {
    const { onDone, onCancel } = renderAnnotator();
    drag([40, 20], [200, 100]);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();
  });

  it('places and nudges marks with buttons alone (WCAG 2.5.7)', () => {
    const { onDone } = renderAnnotator();
    expect(screen.queryByRole('group', { name: 'Move last mark' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Place mark' }));
    expect(canvas()).toHaveAccessibleName('Marks on the photo: 1');

    const pad = screen.getByRole('group', { name: 'Move last mark' });
    fireEvent.click(within(pad).getByRole('button', { name: 'Move right' }));
    fireEvent.click(within(pad).getByRole('button', { name: 'Move up' }));

    // Blank text disables Place mark so empty annotations cannot be added.
    fireEvent.click(screen.getByRole('button', { name: 'Text' }));
    expect(screen.getByRole('button', { name: 'Place mark' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Text to place'), { target: { value: 'Uplink' } });
    expect(screen.getByRole('button', { name: 'Place mark' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Place mark' }));

    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    const shapes = onDone.mock.calls[0]?.[0] as readonly Annotation[];
    expect(shapes).toHaveLength(2);
    const first = shapes[0];
    expect(first?.tool).toBe('arrow');
    expect(first?.tool === 'arrow' ? first.from.x : 0).toBeGreaterThan(0.4);
    expect(first?.tool === 'arrow' ? first.from.y : 1).toBeLessThan(0.4);
    expect(shapes[1]).toEqual({ tool: 'text', at: { x: 0.5, y: 0.5 }, text: 'Uplink' });
  });

  it('resizes the last mark with buttons alone, and offers no size for a word', () => {
    const { onDone } = renderAnnotator();
    fireEvent.click(screen.getByRole('button', { name: 'Place mark' }));
    const point = screen.getByRole('group', { name: 'Move the arrow’s point' });
    fireEvent.click(within(point).getByRole('button', { name: 'Move left' }));

    fireEvent.click(screen.getByRole('button', { name: 'Box' }));
    fireEvent.click(screen.getByRole('button', { name: 'Place mark' }));
    const corner = screen.getByRole('group', { name: 'Move the box’s corner' });
    fireEvent.click(within(corner).getByRole('button', { name: 'Move down' }));

    fireEvent.click(screen.getByRole('button', { name: 'Text' }));
    fireEvent.change(screen.getByLabelText('Text to place'), { target: { value: 'Uplink' } });
    fireEvent.click(screen.getByRole('button', { name: 'Place mark' }));
    expect(screen.queryByRole('group', { name: 'Move the box’s corner' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    const [arrow, box] = onDone.mock.calls[0]?.[0] as readonly Annotation[];
    const half = PHOTO_DEFAULT_SPAN / 2;
    expect(arrow).toMatchObject({ from: { x: 0.5 - half, y: 0.5 - half } });
    expect(arrow?.tool === 'arrow' ? arrow.to.x : 0).toBeCloseTo(0.5 + half - PHOTO_NUDGE_STEP);
    expect(box?.tool === 'rectangle' ? box.to.y : 0).toBeCloseTo(0.5 + half + PHOTO_NUDGE_STEP);
  });

  it('says so where the browser cannot draw on a photo at all', async () => {
    renderAnnotator(false);
    expect(await screen.findByRole('alert')).toHaveTextContent('cannot draw on a photo');
  });

  it('forgets the preview it made when it closes', async () => {
    const revokeObjectURL = vi.fn();
    vi.stubGlobal(
      'URL',
      Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:preview'), revokeObjectURL }),
    );
    const { unmount } = render(
      <PhotoAnnotator
        title="Annotate rack.jpg"
        source={new Blob(['jpeg'], { type: 'image/jpeg' })}
        onDone={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    unmount();
    await waitFor(() => {
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:preview');
    });
    vi.unstubAllGlobals();
  });
});
