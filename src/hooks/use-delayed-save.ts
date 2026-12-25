// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useEffect, useRef } from 'react';

interface DelayedSave<T> {
  /** Save this once `delayMs` pass without another; it replaces the one still waiting. */
  readonly later: (value: T) => void;
  /** What is waiting to be saved, or null. */
  readonly waiting: () => T | null;
  /** Save what is waiting now. */
  readonly flush: () => void;
  /** Drop what is waiting without saving it. */
  readonly forget: () => void;
}

/**
 * One save for a run of quick changes: a word typed letter by letter, a shape
 * moved by a held-down arrow key. Nothing cancels it when the component goes, so
 * leaving the page before the run has settled still saves it.
 */
export function useDelayedSave<T>(save: (value: T) => void, delayMs: number): DelayedSave<T> {
  const saveRef = useRef(save);
  const waitingRef = useRef<{ readonly value: T; readonly timer: number } | null>(null);
  useEffect(() => {
    saveRef.current = save;
  });

  const take = (): { readonly value: T } | null => {
    const due = waitingRef.current;
    if (due !== null) {
      window.clearTimeout(due.timer);
      waitingRef.current = null;
    }
    return due;
  };
  const flush = () => {
    const due = take();
    if (due !== null) {
      saveRef.current(due.value);
    }
  };

  return {
    later: (value) => {
      take();
      waitingRef.current = { value, timer: window.setTimeout(flush, delayMs) };
    },
    waiting: () => waitingRef.current?.value ?? null,
    flush,
    forget: () => {
      take();
    },
  };
}
