// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { placeTooltip, TooltipLayer, tooltipText } from './TooltipLayer.tsx';

/** The tooltip is hidden from assistive technology (its words reach it another way). */
const HIDDEN = { hidden: true } as const;

function Controls() {
  return (
    <>
      <TooltipLayer />
      <button type="button" aria-label="Settings">
        <svg aria-hidden="true" />
      </button>
      <button type="button">Save</button>
      <button type="button" aria-label="Star" data-tooltip="Starred: first in the palette">
        <svg aria-hidden="true" />
      </button>
      <button type="button" aria-label="Quiet" data-tooltip="">
        <svg aria-hidden="true" />
      </button>
      <a href="/racks" data-tooltip="Racks">
        <svg aria-hidden="true" />
        <span data-tooltip-label="">Racks</span>
      </a>
    </>
  );
}

function hover(element: Element, pointerType = 'mouse'): void {
  fireEvent.pointerOver(element, { pointerType });
}

describe('tooltipText', () => {
  it('names an icon-only control by its aria-label, and nothing that shows its own words', () => {
    render(<Controls />);
    expect(tooltipText(screen.getByRole('button', { name: 'Settings' }))).toBe('Settings');
    expect(tooltipText(screen.getByRole('button', { name: 'Save' }))).toBeNull();
    expect(tooltipText(screen.getByRole('button', { name: 'Star' }))).toBe(
      'Starred: first in the palette',
    );
    expect(tooltipText(screen.getByRole('button', { name: 'Quiet' }))).toBeNull();
  });

  it('shows a clipped label only while it is not on screen', () => {
    render(<Controls />);
    const link = screen.getByRole('link', { name: 'Racks' });
    const label = link.querySelector('[data-tooltip-label]');
    expect(label).not.toBeNull();
    // jsdom lays nothing out: a zero-width label is clipped, as on a narrow bar.
    expect(tooltipText(link)).toBe('Racks');
    vi.spyOn(label!, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 40, 16));
    expect(tooltipText(link)).toBeNull();
  });
});

describe('TooltipLayer', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('names a control after the pointer rests on it, and lets go when it leaves', () => {
    render(<Controls />);
    const settings = screen.getByRole('button', { name: 'Settings' });
    hover(settings);
    expect(screen.queryByRole('tooltip', HIDDEN)).not.toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(screen.getByRole('tooltip', HIDDEN)).toHaveTextContent('Settings');
    // Moving onto the tooltip keeps it (WCAG 1.4.13, hoverable).
    hover(document.body);
    hover(screen.getByRole('tooltip', HIDDEN));
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(screen.getByRole('tooltip', HIDDEN)).toBeInTheDocument();
    fireEvent.pointerLeave(screen.getByRole('tooltip', HIDDEN));
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(screen.queryByRole('tooltip', HIDDEN)).not.toBeInTheDocument();
  });

  it('shows nothing for a touch, which is the press itself', () => {
    render(<Controls />);
    hover(screen.getByRole('button', { name: 'Settings' }), 'touch');
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.queryByRole('tooltip', HIDDEN)).not.toBeInTheDocument();
  });

  it('shows at once on keyboard focus, and Escape puts it away until the focus leaves', () => {
    render(<Controls />);
    const settings = screen.getByRole('button', { name: 'Settings' });
    const matches = vi.spyOn(settings, 'matches');
    matches.mockImplementation((selector: string) =>
      selector === ':focus-visible' ? true : Element.prototype.matches.call(settings, selector),
    );
    fireEvent.focusIn(settings);
    expect(screen.getByRole('tooltip', HIDDEN)).toHaveTextContent('Settings');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('tooltip', HIDDEN)).not.toBeInTheDocument();
    // Still focused and dismissed: the pointer resting there does not bring it back.
    hover(settings);
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.queryByRole('tooltip', HIDDEN)).not.toBeInTheDocument();
    fireEvent.focusOut(settings);
    fireEvent.focusIn(settings);
    expect(screen.getByRole('tooltip', HIDDEN)).toBeInTheDocument();
  });

  it('describes a control by a hint that says more than its name, while it shows', () => {
    render(<Controls />);
    const star = screen.getByRole('button', { name: 'Star' });
    hover(star);
    act(() => {
      vi.advanceTimersByTime(400);
    });
    const tooltip = screen.getByRole('tooltip', HIDDEN);
    expect(star).toHaveAttribute('aria-describedby', tooltip.id);
    // The floating copy is for the eye; the words reach a screen reader as the
    // control's description, read from the hidden tooltip it names.
    expect(tooltip).toHaveAttribute('aria-hidden', 'true');
    expect(star).toHaveAccessibleDescription(tooltip.textContent);
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole('tooltip', HIDDEN)).not.toBeInTheDocument();
    expect(star).not.toHaveAttribute('aria-describedby');
    // A tooltip that only repeats the name describes nothing.
    const settings = screen.getByRole('button', { name: 'Settings' });
    hover(settings);
    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(settings).not.toHaveAttribute('aria-describedby');
  });

  it('closes when the page scrolls or a press lands anywhere', () => {
    render(<Controls />);
    hover(screen.getByRole('button', { name: 'Settings' }));
    act(() => {
      vi.advanceTimersByTime(400);
    });
    fireEvent.scroll(window);
    expect(screen.queryByRole('tooltip', HIDDEN)).not.toBeInTheDocument();
  });
});

describe('placeTooltip', () => {
  const viewport = { width: 400, height: 300 };
  const size = { width: 100, height: 24 };

  it('sits below the control, centered on it', () => {
    expect(placeTooltip({ top: 10, bottom: 40, left: 150, width: 40 }, size, viewport)).toEqual({
      top: 46,
      left: 120,
    });
  });

  it('goes above when there is no room below, and never past an edge', () => {
    expect(placeTooltip({ top: 260, bottom: 290, left: 380, width: 20 }, size, viewport)).toEqual({
      top: 230,
      left: 292,
    });
    expect(placeTooltip({ top: 10, bottom: 40, left: 0, width: 20 }, size, viewport)).toEqual({
      top: 46,
      left: 8,
    });
  });
});
