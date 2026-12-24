// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

// A small linear undo/redo command stack for the rack editor. Pure, so the
// editor and its tests share one rule. It began as a history of rack orders and
// is now generic over any snapshot `S`: each entry is a state the editor was
// in, undo steps the cursor back an entry, redo forward, and recording a new
// state after an undo drops the entries that were ahead of the cursor, the way
// an editor's history does. An optional guard refuses to move to a state that
// is no longer valid — the rack editor passes one so an undo or redo can never
// apply an order naming a device the rack no longer has.
//
// A reorder records the new order; an add, remove, duplicate, or paste changes
// the set of devices, and the editor starts a fresh history from the new set
// (see RackPage), so the stack only ever holds orders over the current set.

export interface History<S> {
  readonly entries: readonly S[];
  /** The entry the editor is currently showing. */
  readonly index: number;
}

/** The rack editor's history is a history of orders (mounted item ids, top to bottom). */
export type OrderHistory = History<readonly string[]>;

/** A history holding just the current state, with nothing to undo or redo. */
export function initHistory<S>(state: S): History<S> {
  return { entries: [state], index: 0 };
}

/** Whether two orders hold the same set of ids (ignoring their order). */
export function sameSet(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) {
    return false;
  }
  const set = new Set(a);
  return b.every((id) => set.has(id));
}

/** Whether two orders are identical, id for id. */
function sameOrder(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, at) => id === b[at]);
}

/**
 * Record a new state after a user action: the entries ahead of the cursor are
 * dropped (a fresh branch), the state is appended, and the cursor moves to it.
 * Recording the state already shown (per `equal`) changes nothing.
 */
export function push<S>(history: History<S>, state: S, equal: (a: S, b: S) => boolean): History<S> {
  const current = history.entries[history.index];
  if (current !== undefined && equal(current, state)) {
    return history;
  }
  const kept = history.entries.slice(0, history.index + 1);
  return { entries: [...kept, state], index: kept.length };
}

export function canUndo<S>(history: History<S>): boolean {
  return history.index > 0;
}

export function canRedo<S>(history: History<S>): boolean {
  return history.index < history.entries.length - 1;
}

/**
 * The history and state after an undo, or null when there is nothing to undo
 * (or when `isValid` rejects the state the undo would land on, so a stale
 * entry is skipped rather than applied).
 */
export function undo<S>(
  history: History<S>,
  isValid: (state: S) => boolean = () => true,
): { readonly history: History<S>; readonly state: S } | null {
  if (!canUndo(history)) {
    return null;
  }
  const index = history.index - 1;
  const state = history.entries[index];
  if (state === undefined || !isValid(state)) {
    return null;
  }
  return { history: { ...history, index }, state };
}

/** The history and state after a redo, or null when there is nothing to redo. */
export function redo<S>(
  history: History<S>,
  isValid: (state: S) => boolean = () => true,
): { readonly history: History<S>; readonly state: S } | null {
  if (!canRedo(history)) {
    return null;
  }
  const index = history.index + 1;
  const state = history.entries[index];
  if (state === undefined || !isValid(state)) {
    return null;
  }
  return { history: { ...history, index }, state };
}

// Order-specific wrappers: the rack editor's actions in the vocabulary it uses,
// built on the generic stack so the reorder history reads the same as it did.

export function pushOrder(history: OrderHistory, order: readonly string[]): OrderHistory {
  return push(history, order, sameOrder);
}

/** The history and order after an undo, or null when there is nothing valid to undo. */
export function undoOrder(
  history: OrderHistory,
  isValid?: (order: readonly string[]) => boolean,
): { readonly history: OrderHistory; readonly order: readonly string[] } | null {
  const step = undo(history, isValid);
  return step === null ? null : { history: step.history, order: step.state };
}

/** The history and order after a redo, or null when there is nothing valid to redo. */
export function redoOrder(
  history: OrderHistory,
  isValid?: (order: readonly string[]) => boolean,
): { readonly history: OrderHistory; readonly order: readonly string[] } | null {
  const step = redo(history, isValid);
  return step === null ? null : { history: step.history, order: step.state };
}
