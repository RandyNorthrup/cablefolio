// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { DEFAULT_COUNT_DIRECTION, TEMPLATE_MIN_U } from './constants.ts';
import { normalizePortName } from './port-names.ts';
import type { PortGroup, TemplateFace, TemplateLayout } from './schemas/template-layout.ts';

// The port numbers a template's port group computes, and the empty shapes the
// editor starts from. Pure, so the editor, the future rack renderer, and the
// tests read one rule.

/** One computed port of a group: where it sits in the grid, its number, and its name. */
export interface ComputedPort {
  /** 0-based row and column in the group's grid. */
  readonly row: number;
  readonly col: number;
  readonly number: number;
  /** The prefix and number ("SW1"); upper-cased when the layout enforces names. */
  readonly name: string;
}

/**
 * The ports a group defines, in the order its counting direction fills them:
 * left-to-right walks each row across its columns, top-to-bottom walks each
 * column down its rows. Numbers count up from the group's start number.
 */
export function computePortNumbers(group: PortGroup, enforceNames = false): ComputedPort[] {
  const ports: ComputedPort[] = [];
  const rawName = (n: number): string => `${group.prefix}${String(n)}`;
  const name = (n: number): string => (enforceNames ? normalizePortName(rawName(n)) : rawName(n));
  let next = group.startNumber;
  if (group.direction === 'ttb') {
    for (let col = 0; col < group.cols; col += 1) {
      for (let row = 0; row < group.rows; row += 1) {
        ports.push({ row, col, number: next, name: name(next) });
        next += 1;
      }
    }
  } else {
    for (let row = 0; row < group.rows; row += 1) {
      for (let col = 0; col < group.cols; col += 1) {
        ports.push({ row, col, number: next, name: name(next) });
        next += 1;
      }
    }
  }
  return ports;
}

/** How many ports a group holds: its grid filled. */
export function portGroupCount(group: PortGroup): number {
  return group.rows * group.cols;
}

/** Total ports a face defines across its groups. */
export function facePortCount(face: TemplateFace): number {
  return face.groups.reduce((sum, group) => sum + portGroupCount(group), 0);
}

export function emptyFace(): TemplateFace {
  return { groups: [], texts: [], icons: [] };
}

export function emptyPortGroup(): PortGroup {
  return { prefix: '', direction: DEFAULT_COUNT_DIRECTION, rows: 1, cols: 1, startNumber: 1 };
}

/** A blank layout a template editor starts from: one unit, both faces empty. */
export function emptyLayout(): TemplateLayout {
  return { heightU: TEMPLATE_MIN_U, enforceNames: false, front: emptyFace(), back: emptyFace() };
}
