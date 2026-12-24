// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useElementWidth, useGridColumns } from './use-element-width.ts';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function Measured() {
  const [ref, width] = useElementWidth();
  return <div ref={ref}>{`width ${String(width)}`}</div>;
}

describe('useElementWidth', () => {
  it('reads 0 where there is no ResizeObserver to measure with', () => {
    render(<Measured />);
    expect(screen.getByText('width 0')).toBeInTheDocument();
  });

  it('reads the room inside the padding and edges before the first paint when asked at once', () => {
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 0, 400, 20),
    );
    function AtOnce() {
      const [ref, width] = useElementWidth(true);
      return (
        <div ref={ref} style={{ padding: '0 16px', borderLeft: '2px solid' }}>
          {`width ${String(width)}`}
        </div>
      );
    }
    render(<AtOnce />);
    expect(screen.getByText('width 366')).toBeInTheDocument();
  });

  it('follows the observed content width and stops observing when unmounted', () => {
    let report: ((entries: { contentRect: { width: number } }[]) => void) | null = null;
    const disconnect = vi.fn();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: (entries: { contentRect: { width: number } }[]) => void) {
          report = callback;
        }
        observe(): void {
          /* the test reports sizes by hand */
        }
        disconnect(): void {
          disconnect();
        }
      },
    );
    const { unmount } = render(<Measured />);
    act(() => {
      report?.([{ contentRect: { width: 640 } }]);
    });
    expect(screen.getByText('width 640')).toBeInTheDocument();
    act(() => {
      report?.([{ contentRect: { width: 393 } }]);
    });
    expect(screen.getByText('width 393')).toBeInTheDocument();
    expect(screen.queryByText('width 640')).not.toBeInTheDocument();
    unmount();
    expect(disconnect).toHaveBeenCalled();
  });
});

function Columns() {
  const [ref, columns] = useGridColumns();
  return <div ref={ref}>{`columns ${String(columns)}`}</div>;
}

describe('useGridColumns', () => {
  it('counts the tracks a grid has laid out, before the first paint, and none where nothing is laid out', () => {
    // jsdom lays nothing out: no tracks in pixels, so no columns.
    const { unmount } = render(<Columns />);
    expect(screen.getByText('columns 0')).toBeInTheDocument();
    unmount();
    // A browser reports each laid-out track in pixels; that is read as the
    // ref is attached, with no ResizeObserver needed for the first count.
    const laidOut = document.createElement('div').style;
    laidOut.gridTemplateColumns = '152px 152px 152px';
    vi.spyOn(window, 'getComputedStyle').mockReturnValue(laidOut);
    render(<Columns />);
    expect(screen.getByText('columns 3')).toBeInTheDocument();
  });
});
