// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  type Dispatch,
  type RefObject,
  type SetStateAction,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';

/**
 * Whether a sheet stands in front of `element`: one is open, and the
 * frontmost of them does not hold the element. A popover inside a sheet is
 * in front of nothing but that sheet, so it still dismisses as usual.
 */
function beneathSheet(element: HTMLElement | null): boolean {
  const sheet = [...document.querySelectorAll('[role="dialog"][aria-modal="true"]')].at(-1);
  return sheet !== undefined && element !== null && !sheet.contains(element);
}

/** What closed a popover: Escape, or a press that landed outside it. */
type DismissedBy = 'escape' | 'press';

/**
 * Dismisses an open popover: runs `onDismiss` when Escape is pressed or a
 * pointer lands outside `ref`, saying which. Inert while `open` is false, and
 * removes its listeners on close or unmount. While a sheet stands in front of
 * the popover — one opened from inside it, a header's More panel opening Move
 * or Delete — the presses and the Escape are the sheet's: the popover stays as
 * it was beneath, so the sheet can hand focus back to the control that
 * opened it when it closes.
 */
export function useDismiss(
  open: boolean,
  ref: RefObject<HTMLElement | null>,
  onDismiss: (by: DismissedBy) => void,
): void {
  useEffect(() => {
    if (!open) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !beneathSheet(ref.current)) {
        onDismiss('escape');
      }
    };
    const onPointerDown = (event: PointerEvent) => {
      if (
        ref.current !== null &&
        !ref.current.contains(event.target as Node) &&
        !beneathSheet(ref.current)
      ) {
        onDismiss('press');
      }
    };
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('pointerdown', onPointerDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, [open, ref, onDismiss]);
}

/** Put the focus on what `target` holds, if it holds anything, scrolling to it or not. */
function focusOn(target: RefObject<HTMLElement | null> | undefined, preventScroll: boolean): void {
  target?.current?.focus({ preventScroll });
}

/** A popover that dismisses itself: what its button and its panel are drawn from. */
export interface Popover {
  readonly open: boolean;
  readonly setOpen: Dispatch<SetStateAction<boolean>>;
  /** Close it as Escape does, from inside: a choice in the panel that ends the job. */
  readonly close: () => void;
  /** The panel's id, which the button names in `aria-controls`. */
  readonly id: string;
  /** The button and the panel together: a press outside this closes the popover. */
  readonly rootRef: RefObject<HTMLDivElement | null>;
}

/**
 * The state a small popover keeps — the settings menu, a help panel, a filter
 * menu: whether it is open, the id tying its button to its panel, and the
 * root that `useDismiss` measures "outside" from. One hook so every popover
 * in the app closes on Escape and on a press outside, rather than each one
 * remembering to ask for it.
 *
 * Given `returnFocus` (the popover's own button), a dismissal that finds the
 * focus inside the panel puts it back on that button, so Escape from an item
 * of a panel that is about to be hidden does not drop the focus on the page.
 * After a press elsewhere it goes back without scrolling to the button: on a
 * phone the button can be a screen above the press, and scrolling there while
 * the finger is down moved the page under it, so the press ended on something
 * else and the tap was lost. The press then focuses what it landed on.
 */
export function usePopover(returnFocus?: RefObject<HTMLElement | null>): Popover {
  const [open, setOpen] = useState(false);
  const id = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const dismiss = useCallback(
    (by: DismissedBy) => {
      if (rootRef.current?.contains(document.activeElement) === true) {
        focusOn(returnFocus, by === 'press');
      }
      setOpen(false);
    },
    [returnFocus],
  );
  useDismiss(open, rootRef, dismiss);
  const close = useCallback(() => {
    dismiss('escape');
  }, [dismiss]);
  return { open, setOpen, close, id, rootRef };
}
