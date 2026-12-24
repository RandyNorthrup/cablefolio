// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import {
  canRedo,
  canUndo,
  initHistory,
  push,
  pushOrder,
  redo,
  redoOrder,
  sameSet,
  undo,
  undoOrder,
} from './undo-stack.ts';

describe('order history', () => {
  it('starts with nothing to undo or redo', () => {
    const history = initHistory(['a', 'b', 'c']);
    expect(canUndo(history)).toBe(false);
    expect(canRedo(history)).toBe(false);
    expect(undoOrder(history)).toBeNull();
    expect(redoOrder(history)).toBeNull();
  });

  it('records a reorder, then undoes and redoes it', () => {
    let history = initHistory<readonly string[]>(['a', 'b', 'c']);
    history = pushOrder(history, ['b', 'a', 'c']);
    expect(canUndo(history)).toBe(true);
    expect(canRedo(history)).toBe(false);

    const undone = undoOrder(history);
    expect(undone?.order).toEqual(['a', 'b', 'c']);
    expect(canRedo(undone!.history)).toBe(true);

    const redone = redoOrder(undone!.history);
    expect(redone?.order).toEqual(['b', 'a', 'c']);
  });

  it('drops the redo branch when a new order is recorded after an undo', () => {
    let history = initHistory<readonly string[]>(['a', 'b', 'c']);
    history = pushOrder(history, ['b', 'a', 'c']);
    const undone = undoOrder(history)!.history;
    expect(canRedo(undone)).toBe(true);
    // A fresh, different reorder from the undone state forgets the redo branch.
    const next = pushOrder(undone, ['c', 'a', 'b']);
    expect(canRedo(next)).toBe(false);
  });

  it('ignores recording the order already shown', () => {
    const history = pushOrder(initHistory(['a', 'b']), ['a', 'b']);
    expect(canUndo(history)).toBe(false);
  });

  it('knows whether two orders hold the same ids', () => {
    expect(sameSet(['a', 'b'], ['b', 'a'])).toBe(true);
    expect(sameSet(['a', 'b'], ['a', 'b', 'c'])).toBe(false);
    expect(sameSet(['a', 'b'], ['a', 'c'])).toBe(false);
  });
});

const sameString = (a: string, b: string): boolean => a === b;
/** A guard standing for a rack that now holds only 'b' (device 'a' removed). */
const onlyB = (order: readonly string[]): boolean => sameSet(order, ['b']);
const bothAB = (order: readonly string[]): boolean => sameSet(order, ['a', 'b']);

describe('generic command stack', () => {
  it('pushes, undoes, and redoes any snapshot, and drops the redo branch on a new push', () => {
    let history = initHistory('one');
    history = push(history, 'two', sameString);
    history = push(history, 'three', sameString);
    expect(canRedo(history)).toBe(false);
    const back = undo(history);
    expect(back?.state).toBe('two');
    expect(canRedo(back!.history)).toBe(true);
    // A new push from a stepped-back cursor forgets what was ahead.
    const branched = push(back!.history, 'four', sameString);
    expect(canRedo(branched)).toBe(false);
    expect(redo(branched)).toBeNull();
    expect(push(history, 'three', sameString)).toBe(history);
  });

  it('refuses to move to a state a guard rejects, leaving a stale entry unapplied', () => {
    let order = initHistory<readonly string[]>(['a', 'b']);
    order = pushOrder(order, ['b', 'a']);
    // The set has changed under us (a device removed): the previous order names
    // 'a', which is gone, so an undo to it is refused rather than applied.
    expect(undoOrder(order, onlyB)).toBeNull();
    expect(redoOrder(pushOrder(order, ['a', 'b']), onlyB)).toBeNull();
    // With a matching set, the guard lets the step through.
    expect(undoOrder(order, bothAB)?.order).toEqual(['a', 'b']);
  });
});
