// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { CONFIG_DIFF_MAX_CELLS } from './constants.ts';

// A line-by-line diff of two texts, computed with a longest-common-subsequence
// pass so unchanged lines are recognized however far the change moved them.
// It is pure and dependency-free (the config-diff view, K6, needs no library),
// and it is bounded: the common prefix and suffix are trimmed first, and if
// the remaining middle is too large to run the O(n·m) table over it is diffed
// coarsely (every remaining old line removed, every remaining new line added)
// rather than pulling a hundred-megabyte table into a phone's memory. That
// fallback is still a correct diff, only not the shortest one.

export type DiffKind = 'same' | 'added' | 'removed';

export interface DiffLine {
  readonly kind: DiffKind;
  readonly text: string;
  /** 1-based line number on the "before" side; null for an added line. */
  readonly before: number | null;
  /** 1-based line number on the "after" side; null for a removed line. */
  readonly after: number | null;
}

export interface DiffSummary {
  readonly added: number;
  readonly removed: number;
  /** True when the two texts are identical line for line. */
  readonly identical: boolean;
}

/**
 * The lines of a text. Line endings are normalized (CRLF, CR, and LF all
 * split), and a single trailing newline is not counted as an empty last line,
 * so "a\n" and "a" are the same one line.
 */
export function splitLines(text: string): string[] {
  if (text === '') {
    return [];
  }
  const withoutTrailing = text.endsWith('\n') ? text.slice(0, -1) : text;
  return withoutTrailing.split(/\r\n|\r|\n/u);
}

function same(text: string, before: number, after: number): DiffLine {
  return { kind: 'same', text, before, after };
}

function removed(text: string, before: number): DiffLine {
  return { kind: 'removed', text, before, after: null };
}

function added(text: string, after: number): DiffLine {
  return { kind: 'added', text, before: null, after };
}

/** Every old line removed then every new line added: a correct but coarse diff. */
function coarse(a: readonly string[], b: readonly string[], offset: number): DiffLine[] {
  return [
    ...a.map((text, index) => removed(text, offset + index + 1)),
    ...b.map((text, index) => added(text, offset + index + 1)),
  ];
}

// Every index below is bounded by the loop that produces it, so the read is
// always in range; `noUncheckedIndexedAccess` widens it to `T | undefined` all
// the same. These two accessors keep the one fallback each in a single place
// rather than scattering `?? 0` / `?? ''` (and its never-taken branch) across
// the algorithm.

/** A cell of the dense LCS table at an in-range index. */
function cell(table: Uint32Array, index: number): number {
  return table[index] ?? 0;
}

/** The line at an in-range index. */
function at(lines: readonly string[], index: number): string {
  return lines[index] ?? '';
}

/** The changed middle, once the common prefix and suffix have been trimmed off. */
function diffMiddle(a: readonly string[], b: readonly string[], offset: number): DiffLine[] {
  if (a.length === 0 || b.length === 0) {
    return coarse(a, b, offset);
  }
  if (a.length * b.length > CONFIG_DIFF_MAX_CELLS) {
    return coarse(a, b, offset);
  }
  const rows = a.length + 1;
  const cols = b.length + 1;
  const dp = new Uint32Array(rows * cols);
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      dp[i * cols + j] =
        a[i] === b[j]
          ? cell(dp, (i + 1) * cols + (j + 1)) + 1
          : Math.max(cell(dp, (i + 1) * cols + j), cell(dp, i * cols + (j + 1)));
    }
  }
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      out.push(same(at(a, i), offset + i + 1, offset + j + 1));
      i += 1;
      j += 1;
    } else if (cell(dp, (i + 1) * cols + j) >= cell(dp, i * cols + (j + 1))) {
      out.push(removed(at(a, i), offset + i + 1));
      i += 1;
    } else {
      out.push(added(at(b, j), offset + j + 1));
      j += 1;
    }
  }
  while (i < a.length) {
    out.push(removed(at(a, i), offset + i + 1));
    i += 1;
  }
  while (j < b.length) {
    out.push(added(at(b, j), offset + j + 1));
    j += 1;
  }
  return out;
}

/** The line-by-line diff of two texts, unchanged lines included, in order. */
export function diffLines(beforeText: string, afterText: string): DiffLine[] {
  const before = splitLines(beforeText);
  const after = splitLines(afterText);
  const prefix: DiffLine[] = [];
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) {
    prefix.push(same(at(before, start), start + 1, start + 1));
    start += 1;
  }
  const suffix: DiffLine[] = [];
  let endBefore = before.length;
  let endAfter = after.length;
  while (endBefore > start && endAfter > start && before[endBefore - 1] === after[endAfter - 1]) {
    endBefore -= 1;
    endAfter -= 1;
    suffix.push(same(at(before, endBefore), endBefore + 1, endAfter + 1));
  }
  suffix.reverse();
  const middle = diffMiddle(before.slice(start, endBefore), after.slice(start, endAfter), start);
  return [...prefix, ...middle, ...suffix];
}

/** How many lines the diff adds and removes, and whether the two texts match. */
export function summarizeDiff(lines: readonly DiffLine[]): DiffSummary {
  let addedCount = 0;
  let removedCount = 0;
  for (const line of lines) {
    if (line.kind === 'added') {
      addedCount += 1;
    } else if (line.kind === 'removed') {
      removedCount += 1;
    }
  }
  return { added: addedCount, removed: removedCount, identical: addedCount + removedCount === 0 };
}
