// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useCallback, useState } from 'react';

/** What a hook below reads off the element it watches, each time its box changes. */
type Measure = (node: Element, contentWidth: number) => number;

/** The width inside the element's edges and padding, as a ResizeObserver gives it. */
function contentWidthOf(node: Element): number {
  const style = getComputedStyle(node);
  const around = [
    style.borderLeftWidth,
    style.paddingLeft,
    style.paddingRight,
    style.borderRightWidth,
  ].reduce((total, width) => total + (Number.parseFloat(width) || 0), 0);
  return Math.max(0, node.getBoundingClientRect().width - around);
}

/**
 * Keep `measure` of the element the returned ref is put on in state, read
 * again whenever its box changes. With `now`, it is read once as the ref is
 * attached as well, so what it decides is drawn before the first paint
 * rather than a frame after it. 0 until measured, and in an environment
 * without layout (jsdom), where a caller draws its unmeasured default.
 */
function useMeasured(
  measure: Measure,
  now: boolean,
): readonly [(node: Element | null) => () => void, number] {
  const [value, setValue] = useState(0);
  const ref = useCallback(
    (node: Element | null) => {
      if (node === null) {
        return () => {
          /* nothing observed */
        };
      }
      if (now) {
        setValue(measure(node, contentWidthOf(node)));
      }
      if (typeof ResizeObserver === 'undefined') {
        return () => {
          /* nothing observed */
        };
      }
      const observer = new ResizeObserver((entries) => {
        const box = entries.at(-1)?.contentRect;
        if (box !== undefined) {
          setValue(measure(node, box.width));
        }
      });
      observer.observe(node);
      return () => {
        observer.disconnect();
      };
    },
    [measure, now],
  );
  return [ref, value];
}

const contentWidth: Measure = (_node, width) => width;

/**
 * How many columns a grid has laid out: the browser's own track list, so an
 * `auto-fill` grid's count comes from its stylesheet rather than a second
 * copy of its cell size here. A laid-out grid reports each track in pixels;
 * anything else (no grid, "none", or a declaration nothing has laid out, as
 * in jsdom) counts no columns.
 */
const gridColumns: Measure = (node) =>
  getComputedStyle(node)
    .gridTemplateColumns.split(' ')
    .filter((track) => track.endsWith('px')).length;

/**
 * The content width, in CSS pixels, of the element the returned ref is put
 * on, kept in step as the layout changes (a resized window, a side panel
 * hidden). 0 until it has been measured — and in an environment without
 * `ResizeObserver` (jsdom), where a caller draws at its own unit size. The
 * floor plan reads it to keep its words a fixed size on screen however wide
 * the plan is drawn, and the topology map to fit itself to its frame.
 *
 * With `now`, it is also read as the ref is attached, so the first paint is
 * already drawn to it.
 */
export function useElementWidth(
  now = false,
): readonly [(node: Element | null) => () => void, number] {
  return useMeasured(contentWidth, now);
}

/**
 * How many columns the grid the returned ref is put on lays out, kept in step
 * as its width changes, and known before the first paint. 0 where there is no
 * layout to read (jsdom). The rack palette reads it to show whole rows of its
 * chips.
 */
export function useGridColumns(): readonly [(node: Element | null) => () => void, number] {
  return useMeasured(gridColumns, true);
}
