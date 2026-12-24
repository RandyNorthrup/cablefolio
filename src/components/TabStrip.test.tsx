// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Router } from 'wouter';
import { memoryLocation } from 'wouter/memory-location';
import { TabStrip, tabsThatFit } from './TabStrip.tsx';

const LABELS = ['Overview', 'Devices', 'Floor plan', 'Network', 'Work'] as const;
const MORE_WIDTH = 60;
const TAB_WIDTH = 100;

/** The strip on a page of its own, with the part named `current` open. */
function renderStrip(current: (typeof LABELS)[number]): void {
  const memory = memoryLocation({ path: '/' });
  render(
    <Router hook={memory.hook}>
      <TabStrip
        label="Parts of this page"
        tabs={LABELS.map((label) => ({
          href: `/${label}`,
          label,
          current: label === current,
        }))}
      />
    </Router>,
  );
}

/** Lay the strip out in a row `room` pixels wide, every tab `TAB_WIDTH`; jsdom measures nothing. */
function layOut(room: number): void {
  vi.spyOn(HTMLLIElement.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, TAB_WIDTH, 0),
  );
  vi.spyOn(HTMLButtonElement.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, MORE_WIDTH, 0),
  );
  vi.spyOn(HTMLDivElement.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, room, 0),
  );
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(room);
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('tabsThatFit', () => {
  it('shows every tab when the row holds them all, without room kept for More', () => {
    expect(tabsThatFit([100, 100, 100], 300, MORE_WIDTH, 0)).toEqual([0, 1, 2]);
  });

  it('keeps as many from the start as leave room for More', () => {
    expect(tabsThatFit([100, 100, 100, 100], 370, MORE_WIDTH, 0)).toEqual([0, 1, 2]);
    expect(tabsThatFit([100, 100, 100, 100], 350, MORE_WIDTH, 0)).toEqual([0, 1]);
  });

  it('gives the last place to the open part when it would not have made it', () => {
    expect(tabsThatFit([100, 100, 100, 100], 350, MORE_WIDTH, 3)).toEqual([0, 3]);
  });

  it('never leaves the open part out, however narrow the row', () => {
    expect(tabsThatFit([100, 100, 100], 10, MORE_WIDTH, 2)).toEqual([2]);
  });
});

describe('TabStrip', () => {
  it('is a named row of links with the open part marked, and no More when all fit', () => {
    layOut(TAB_WIDTH * LABELS.length);
    renderStrip('Network');
    const nav = screen.getByRole('navigation', { name: 'Parts of this page' });
    const links = within(nav).getAllByRole('link');
    expect(links.map((link) => link.textContent)).toEqual([...LABELS]);
    expect(links.filter((link) => link.getAttribute('aria-current') === 'page')).toEqual([
      within(nav).getByRole('link', { name: 'Network' }),
    ]);
    expect(within(nav).queryByRole('button', { name: 'More' })).not.toBeInTheDocument();
  });

  it('puts what does not fit behind More, which opens and closes the list of them', () => {
    layOut(TAB_WIDTH * 3);
    renderStrip('Overview');
    const nav = screen.getByRole('navigation', { name: 'Parts of this page' });
    expect(within(nav).getAllByRole('link')).toHaveLength(2);
    const more = within(nav).getByRole('button', { name: 'More' });
    expect(more).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(more);
    expect(more).toHaveAttribute('aria-expanded', 'true');
    expect(
      within(nav)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual([...LABELS]);
    // Choosing one of them closes the list.
    fireEvent.click(within(nav).getByRole('link', { name: 'Work' }));
    expect(more).toHaveAttribute('aria-expanded', 'false');
  });

  it('measures its tabs again when their words grow in a row that did not', () => {
    const reports: (() => void)[] = [];
    vi.stubGlobal(
      'ResizeObserver',
      class {
        private readonly report: () => void;
        constructor(report: () => void) {
          this.report = report;
        }
        observe(node: Element): void {
          if (node instanceof HTMLUListElement) {
            reports.push(this.report);
          }
        }
        disconnect(): void {
          /* the test reports by hand */
        }
      },
    );
    layOut(TAB_WIDTH * LABELS.length);
    renderStrip('Overview');
    const nav = screen.getByRole('navigation', { name: 'Parts of this page' });
    act(() => {
      reports.at(-1)?.();
    });
    expect(within(nav).getAllByRole('link')).toHaveLength(LABELS.length);
    vi.spyOn(HTMLLIElement.prototype, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 0, TAB_WIDTH * 1.5, 0),
    );
    act(() => {
      reports.at(-1)?.();
    });
    // Two at 150 and More fit in 500; the rest are behind it.
    expect(within(nav).getAllByRole('link')).toHaveLength(2);
    expect(within(nav).getByRole('button', { name: 'More' })).toBeInTheDocument();
  });
});
