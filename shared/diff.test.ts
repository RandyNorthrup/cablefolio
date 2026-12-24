// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { diffLines, splitLines, summarizeDiff } from './diff.ts';

// The line diff: unchanged lines recognized across a move, additions and
// removals marked with the line numbers they carry on each side, and a summary
// that counts them. Every assertion has a case that must come back the other
// way, so a broken diff cannot pass by accident.

describe('splitLines', () => {
  it('splits on every line ending and drops one trailing newline', () => {
    expect(splitLines('a\nb\r\nc\rd')).toEqual(['a', 'b', 'c', 'd']);
    expect(splitLines('a\n')).toEqual(['a']);
    // A blank last line that is not just a trailing newline is kept.
    expect(splitLines('a\n\n')).toEqual(['a', '']);
    expect(splitLines('')).toEqual([]);
  });
});

describe('diffLines', () => {
  it('marks nothing changed for identical text', () => {
    const lines = diffLines('a\nb', 'a\nb');
    expect(lines.map((line) => line.kind)).toEqual(['same', 'same']);
    expect(summarizeDiff(lines)).toEqual({ added: 0, removed: 0, identical: true });
  });

  it('marks a changed middle line as a removal then an addition, numbered on each side', () => {
    const lines = diffLines('a\nb\nc', 'a\nx\nc');
    expect(lines).toEqual([
      { kind: 'same', text: 'a', before: 1, after: 1 },
      { kind: 'removed', text: 'b', before: 2, after: null },
      { kind: 'added', text: 'x', before: null, after: 2 },
      { kind: 'same', text: 'c', before: 3, after: 3 },
    ]);
    expect(summarizeDiff(lines)).toEqual({ added: 1, removed: 1, identical: false });
  });

  it('recognizes an unchanged line that moved down because a line was inserted above it', () => {
    const lines = diffLines('keep', 'new\nkeep');
    expect(lines).toEqual([
      { kind: 'added', text: 'new', before: null, after: 1 },
      { kind: 'same', text: 'keep', before: 1, after: 2 },
    ]);
    // A naive line-by-line compare would call both lines changed; the LCS does not.
    expect(lines.some((line) => line.kind === 'removed')).toBe(false);
  });

  it('counts pure additions and pure removals', () => {
    expect(summarizeDiff(diffLines('a', 'a\nb\nc'))).toEqual({
      added: 2,
      removed: 0,
      identical: false,
    });
    expect(summarizeDiff(diffLines('a\nb\nc', 'a'))).toEqual({
      added: 0,
      removed: 2,
      identical: false,
    });
  });

  it('keeps a moved common line by adding before it and removing after it', () => {
    // The LCS keeps "common"; "new" is added ahead of it, "old" removed behind.
    const lines = diffLines('common\nold', 'new\ncommon');
    expect(lines).toEqual([
      { kind: 'added', text: 'new', before: null, after: 1 },
      { kind: 'same', text: 'common', before: 1, after: 2 },
      { kind: 'removed', text: 'old', before: 2, after: null },
    ]);
  });

  it('trims a shared prefix and suffix so only the middle is a change', () => {
    const lines = diffLines('h1\nh2\nbody-old\nf1', 'h1\nh2\nbody-new\nf1');
    expect(lines.filter((line) => line.kind !== 'same').map((line) => line.text)).toEqual([
      'body-old',
      'body-new',
    ]);
    expect(lines.filter((line) => line.kind === 'same')).toHaveLength(3);
  });
});
