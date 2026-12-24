// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import type { Page } from '@playwright/test';

// The QC sweep's layout checks (`npm run qc:shots`). A screenshot only shows
// a defect to someone who looks closely at it, and the owner found clipped
// labels, covered buttons, and uneven rows the sweep's report never named
// (2026-11-16). Each capture now also measures the page and lists what it
// finds in temp/qc/<date>/report.json, prefixed "layout:":
//
//   clipped       text cut off by a box that hides its overflow (not an
//                 ellipsis or a line clamp, which are reported as "truncated")
//   truncated     text shortened on purpose with an ellipsis or a line clamp,
//                 listed so each one can be checked to be intended
//   overlap       two controls drawn over each other
//   covered       a control on screen whose center something else sits over
//   offscreen     an element past the right edge, outside any scroller
//   off-center    an icon-only button whose icon is not in its middle
//   wraps         a button whose label breaks onto more lines than one
//   uneven        controls side by side in one row at different heights
//   sliced        a control its scroller shows only a sliver of
//   page          the whole page scrolls sideways
//
// The checks run in the page, on what the browser laid out, so they see the
// real fonts, widths, and theme. A finding names the element by its role or
// tag, its text or label, and its first class, so it can be found in the code.

/** How many findings of one page are reported; past that, a count. */
const MAX_FINDINGS = 40;

export async function auditLayout(page: Page): Promise<string[]> {
  const findings = await page.evaluate(() => {
    const SLACK = 1;
    const ICON_SLACK = 1.5;
    const HEIGHT_SLACK = 2;
    const ROW_SLACK = 8;
    /** Text boxes whose tops differ by less than this sit on one line. */
    const LINE_GAP = 4;
    /** A control showing less than this share of its height is a sliver. */
    const SLIVER = 0.4;
    const MIN_OVERLAP = 3;
    const TEXT_LENGTH = 40;
    /** Smaller than this is a visually hidden label (the sr-only pattern), not a layout. */
    const MIN_BOX = 2;
    const out: string[] = [];
    const viewportWidth = document.documentElement.clientWidth;
    const viewportHeight = window.innerHeight;

    // Everything runs inside the page, so the helpers live here too: a
    // function outside this callback does not exist where it runs.
    const dom = {
      name(element: Element): string {
        const label =
          element.getAttribute('aria-label') ??
          element.getAttribute('title') ??
          element.textContent.replaceAll(/\s+/gu, ' ').trim();
        const role = element.getAttribute('role') ?? element.tagName.toLowerCase();
        const [firstClass = ''] = (element.getAttribute('class') ?? '').split(/\s+/u);
        const where = firstClass === '' ? '' : ` .${firstClass}`;
        return `${role} "${label.slice(0, TEXT_LENGTH)}"${where}`;
      },
      shown(element: Element): boolean {
        const box = element.getBoundingClientRect();
        if (box.width < MIN_BOX || box.height < MIN_BOX) {
          return false;
        }
        const style = getComputedStyle(element);
        if (
          // What a closed <details> holds keeps a box and is not drawn.
          !element.checkVisibility() ||
          style.visibility === 'hidden' ||
          style.display === 'none' ||
          style.clipPath !== 'none' ||
          element.closest('[hidden], [aria-hidden="true"], [inert]') !== null
        ) {
          return false;
        }
        // A closed popover fades its whole box out, and a visually hidden list
        // clips its own; the children keep opacity 1 and no clip of their own.
        for (let at: Element | null = element; at !== null; at = at.parentElement) {
          const { opacity, clipPath } = getComputedStyle(at);
          if (Number(opacity) === 0 || (at !== element && clipPath !== 'none')) {
            return false;
          }
        }
        return true;
      },
      /**
       * The part of the element its scrolling and clipping ancestors let
       * show; undefined when none does (scrolled out of a list, say).
       */
      visibleBox(element: Element): DOMRect | undefined {
        let { left, top, right, bottom } = element.getBoundingClientRect();
        for (let at = element.parentElement; at !== null; at = at.parentElement) {
          const style = getComputedStyle(at);
          const clip = at.getBoundingClientRect();
          if (style.overflowX !== 'visible') {
            left = Math.max(left, clip.left);
            right = Math.min(right, clip.right);
          }
          if (style.overflowY !== 'visible') {
            top = Math.max(top, clip.top);
            bottom = Math.min(bottom, clip.bottom);
          }
        }
        return right - left > MIN_BOX && bottom - top > MIN_BOX
          ? new DOMRect(left, top, right - left, bottom - top)
          : undefined;
      },
      /** How many lines the element's own text takes. */
      lines(element: Element): number {
        const tops: number[] = [];
        for (const node of element.childNodes) {
          if (node.nodeType !== Node.TEXT_NODE || (node.textContent ?? '').trim() === '') {
            continue;
          }
          const range = document.createRange();
          range.selectNodeContents(node);
          for (const rect of range.getClientRects()) {
            if (rect.width > 0 && !tops.some((seen) => Math.abs(seen - rect.top) < LINE_GAP)) {
              tops.push(rect.top);
            }
          }
        }
        return tops.length;
      },
      ownText(element: Element): boolean {
        return [...element.childNodes].some(
          (node) => node.nodeType === Node.TEXT_NODE && (node.textContent ?? '').trim() !== '',
        );
      },
      scrollsSideways(element: Element): boolean {
        for (let at = element.parentElement; at !== null; at = at.parentElement) {
          const { overflowX } = getComputedStyle(at);
          if (overflowX === 'auto' || overflowX === 'scroll') {
            return true;
          }
        }
        return false;
      },
    };

    const sideways = document.documentElement.scrollWidth - viewportWidth;
    if (sideways > SLACK) {
      out.push(`page: scrolls sideways by ${String(sideways)}px`);
    }

    const all = [...document.body.querySelectorAll('*')].filter(
      (element) => !(element instanceof SVGElement) && dom.shown(element),
    );

    // Clipped and truncated text.
    for (const element of all) {
      if (
        element instanceof HTMLInputElement ||
        element instanceof HTMLTextAreaElement ||
        element instanceof HTMLSelectElement
      ) {
        continue;
      }
      const style = getComputedStyle(element);
      const hidesX = style.overflowX === 'hidden' || style.overflowX === 'clip';
      const hidesY = style.overflowY === 'hidden' || style.overflowY === 'clip';
      const wider = element.scrollWidth > element.clientWidth + SLACK;
      const taller = element.scrollHeight > element.clientHeight + SLACK;
      const hasText = element.textContent.trim() !== '';
      if (!hasText || (!(hidesX && wider) && !(hidesY && taller))) {
        continue;
      }
      const clamped = style.webkitLineClamp !== 'none' && style.webkitLineClamp !== '';
      if (style.textOverflow === 'ellipsis' || clamped) {
        out.push(`truncated: ${dom.name(element)}`);
      } else if (dom.ownText(element) || element.children.length <= 3) {
        const by =
          hidesX && wider
            ? `${String(element.scrollWidth - element.clientWidth)}px wide`
            : `${String(element.scrollHeight - element.clientHeight)}px tall`;
        out.push(`clipped: ${dom.name(element)} by ${by}`);
      }
    }

    // Controls.
    const controls = all.filter((element) =>
      element.matches(
        'a[href], button, input:not([type="hidden"]), select, textarea, summary, label, ' +
          '[role="button"], [role="tab"], [role="link"], [role="checkbox"], [role="switch"], [role="menuitem"]',
      ),
    );
    const boxes = controls.flatMap((element) => {
      const box = dom.visibleBox(element);
      const full = element.getBoundingClientRect();
      if (box === undefined) {
        return [];
      }
      // A control its scroller shows only a sliver of reads as cut off.
      if (box.height < full.height * SLIVER && full.height > MIN_OVERLAP * 2) {
        out.push(
          `sliced: ${dom.name(element)} shows ${String(Math.round(box.height))} of ${String(Math.round(full.height))}px`,
        );
      }
      return [{ element, box }];
    });
    const modal = document.querySelector('[aria-modal="true"]');

    for (const [index, { element, box }] of boxes.entries()) {
      for (const { element: other, box: otherBox } of boxes.slice(index + 1)) {
        // Behind an open dialog the page is meant to be covered: by the
        // dialog and by the scrim that closes it.
        const behind = modal !== null && (!modal.contains(element) || !modal.contains(other));
        if (behind || element.contains(other) || other.contains(element)) {
          continue;
        }
        const forOther = element instanceof HTMLLabelElement && element.control === other;
        const forThis = other instanceof HTMLLabelElement && other.control === element;
        if (forOther || forThis) {
          continue;
        }
        const width = Math.min(box.right, otherBox.right) - Math.max(box.left, otherBox.left);
        const height = Math.min(box.bottom, otherBox.bottom) - Math.max(box.top, otherBox.top);
        if (width > MIN_OVERLAP && height > MIN_OVERLAP) {
          out.push(
            `overlap: ${dom.name(element)} and ${dom.name(other)} by ${String(Math.round(width))}×${String(Math.round(height))}px`,
          );
        }
      }

      const x = box.left + box.width / 2;
      const y = box.top + box.height / 2;
      const onScreen = x >= 0 && x < viewportWidth && y >= 0 && y < viewportHeight;
      const behindModal = modal !== null && !modal.contains(element);
      if (onScreen && !behindModal) {
        const top = document.elementFromPoint(x, y);
        const related =
          top === null ||
          element.contains(top) ||
          top.contains(element) ||
          (element instanceof HTMLLabelElement && element.control === top) ||
          (element instanceof HTMLInputElement &&
            [...(element.labels ?? [])].includes(top as HTMLLabelElement));
        if (!related) {
          out.push(`covered: ${dom.name(element)} under ${dom.name(top)}`);
        }
      }

      if (box.right > viewportWidth + SLACK && !dom.scrollsSideways(element)) {
        out.push(
          `offscreen: ${dom.name(element)} ends ${String(Math.round(box.right - viewportWidth))}px past the edge`,
        );
      }

      const isButton = element.matches('button, [role="button"], a[href]');
      if (isButton && element.textContent.trim() === '') {
        const icons = element.querySelectorAll(':scope > svg, :scope > span > svg, :scope > img');
        const [icon] = icons;
        if (icons.length === 1 && icon !== undefined) {
          const iconBox = icon.getBoundingClientRect();
          const frame = element.getBoundingClientRect();
          const style = getComputedStyle(element);
          const left =
            frame.left +
            Number.parseFloat(style.borderLeftWidth) +
            Number.parseFloat(style.paddingLeft);
          const right =
            frame.right -
            Number.parseFloat(style.borderRightWidth) -
            Number.parseFloat(style.paddingRight);
          const upper =
            frame.top +
            Number.parseFloat(style.borderTopWidth) +
            Number.parseFloat(style.paddingTop);
          const lower =
            frame.bottom -
            Number.parseFloat(style.borderBottomWidth) -
            Number.parseFloat(style.paddingBottom);
          const dx = iconBox.left + iconBox.width / 2 - (left + right) / 2;
          const dy = iconBox.top + iconBox.height / 2 - (upper + lower) / 2;
          if (Math.abs(dx) > ICON_SLACK || Math.abs(dy) > ICON_SLACK) {
            out.push(
              `off-center: ${dom.name(element)} icon by ${dx.toFixed(1)},${dy.toFixed(1)}px`,
            );
          }
        }
      }

      if (element.matches('button, [role="button"]')) {
        const lines = dom.lines(element);
        if (lines > 1) {
          out.push(`wraps: ${dom.name(element)} onto ${String(lines)} lines`);
        }
      }
    }

    // Uneven rows: the buttons and fields side by side in one flex row.
    const rows = new Set(
      controls.map((element) => element.parentElement).filter((parent) => parent !== null),
    );
    for (const row of rows) {
      const style = getComputedStyle(row);
      if (!style.display.includes('flex') || style.flexDirection.startsWith('column')) {
        continue;
      }
      const items = [...row.children].filter(
        (child) =>
          dom.shown(child) &&
          child.matches(
            'button, select, input:not([type="checkbox"], [type="radio"]), [role="button"], a[href]',
          ),
      );
      const tops = items.map((child) => child.getBoundingClientRect());
      const first = tops[0];
      if (
        first === undefined ||
        tops.length < 2 ||
        tops.some((box) => Math.abs(box.top - first.top) > ROW_SLACK)
      ) {
        continue;
      }
      const heights = tops.map((box) => Math.round(box.height));
      if (Math.max(...heights) - Math.min(...heights) > HEIGHT_SLACK) {
        out.push(
          `uneven: ${dom.name(row)} holds controls ${[...new Set(heights)].join('/')}px tall`,
        );
      }
    }

    return [...new Set(out)];
  });
  const listed = findings.slice(0, MAX_FINDINGS).map((finding) => `layout: ${finding}`);
  if (findings.length > MAX_FINDINGS) {
    listed.push(`layout: and ${String(findings.length - MAX_FINDINGS)} more`);
  }
  return listed;
}
