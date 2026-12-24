// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { type RefObject, useLayoutEffect } from 'react';
import { useLocation } from 'wouter';

/** How long a page counts as opening: past it, a slow section holds nothing back. */
export const OPENING_MS = 3000;

/**
 * Marks the shell's `<main>` with `data-opening` while a page opens, on the
 * first load and after each navigation. While the mark is there, whatever
 * follows a section that is still loading waits for it (base.css), so a page
 * fills from the top and nothing on screen is pushed out from under the finger
 * reaching for it. The mark goes after a moment, so one slow answer never
 * keeps the rest of the page away. It is set on the element itself: taking it
 * off again draws nothing.
 */
export function useOpening(mainRef: RefObject<HTMLElement | null>): void {
  const [location] = useLocation();
  useLayoutEffect(() => {
    const main = mainRef.current;
    main?.toggleAttribute('data-opening', true);
    const timer = setTimeout(() => {
      main?.toggleAttribute('data-opening', false);
    }, OPENING_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [location, mainRef]);
}
