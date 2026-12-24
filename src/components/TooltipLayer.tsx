// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import styles from './TooltipLayer.module.css';

// Tooltips. One layer, mounted once, names the control under the pointer or the
// keyboard focus, so every icon-only control in the app gets the same tooltip
// without each one carrying a component:
//
// - a button or link named by `aria-label` with no words of its own (the
//   icon-only controls) shows that name;
// - anything with `data-tooltip="…"` shows that text instead (a longer hint,
//   or a truncated name in full); `data-tooltip=""` opts out;
// - an element holding a `data-tooltip-label` (a word clipped on narrow
//   screens) shows its tooltip only while that word is not on screen.
//
// WCAG 1.4.13: Escape dismisses it without moving the pointer or the focus,
// the pointer can move onto it without it closing, and it stays until the
// pointer or focus leaves. It sits below the control, or above when there is
// no room, never over it. A touch shows nothing: a finger's press is the
// action itself. Native `title` is not used: browsers show it on hover only,
// late, unstyled, and never for the keyboard.

const SHOW_DELAY_MS = 400;
const HIDE_DELAY_MS = 120;
/** Space between the control and the tooltip, in CSS pixels. */
const GAP_PX = 6;
/** Closest the tooltip comes to the viewport's edge. */
const EDGE_PX = 8;

const ICON_CONTROL = 'button, a[href], [role="button"]';

/** Whether `element` shows words of its own, not counting what is hidden from everyone. */
function hasOwnWords(element: Element): boolean {
  for (const node of element.childNodes) {
    if (node.nodeType === Node.TEXT_NODE && (node.textContent ?? '').trim() !== '') {
      return true;
    }
    if (
      node instanceof Element &&
      node.getAttribute('aria-hidden') !== 'true' &&
      !(node instanceof SVGElement) &&
      hasOwnWords(node)
    ) {
      return true;
    }
  }
  return false;
}

/** The word the trigger marks as its label is on screen, so a tooltip would repeat it. */
function labelShown(element: Element): boolean {
  const label = element.querySelector('[data-tooltip-label]');
  return label !== null && label.getBoundingClientRect().width > 1;
}

/** What `element` would show as a tooltip, or null when it shows none. */
export function tooltipText(element: HTMLElement): string | null {
  const explicit = element.dataset['tooltip'];
  if (explicit !== undefined) {
    return explicit.trim() === '' || labelShown(element) ? null : explicit;
  }
  if (!element.matches(ICON_CONTROL)) {
    return null;
  }
  const label = element.getAttribute('aria-label');
  if (label === null || label.trim() === '' || hasOwnWords(element)) {
    return null;
  }
  return label;
}

/** The nearest element at or above `target` that shows a tooltip. */
function triggerOf(target: EventTarget | null): HTMLElement | null {
  let element = target instanceof Element ? target : null;
  while (element !== null && element !== document.body) {
    if (element instanceof HTMLElement && tooltipText(element) !== null) {
      return element;
    }
    element = element.parentElement;
  }
  return null;
}

interface Shown {
  readonly trigger: HTMLElement;
  readonly text: string;
}

interface Place {
  readonly top: number;
  readonly left: number;
}

/** Below the trigger, or above it when the viewport has no room below; never past an edge. */
export function placeTooltip(
  trigger: Pick<DOMRect, 'top' | 'bottom' | 'left' | 'width'>,
  size: { readonly width: number; readonly height: number },
  viewport: { readonly width: number; readonly height: number },
): Place {
  const below = trigger.bottom + GAP_PX;
  const top =
    below + size.height <= viewport.height - EDGE_PX
      ? below
      : Math.max(EDGE_PX, trigger.top - GAP_PX - size.height);
  const centred = trigger.left + trigger.width / 2 - size.width / 2;
  const left = Math.min(Math.max(centred, EDGE_PX), viewport.width - EDGE_PX - size.width);
  return { top, left: Math.max(EDGE_PX, left) };
}

export function TooltipLayer() {
  const id = useId();
  const [shown, setShown] = useState<Shown | null>(null);
  const [place, setPlace] = useState<Place | null>(null);
  const tooltipRef = useRef<HTMLDivElement>(null);
  const showTimer = useRef<number | undefined>(undefined);
  const hideTimer = useRef<number | undefined>(undefined);
  // Escape put this one away: it stays away until the pointer or focus leaves it.
  const dismissed = useRef<HTMLElement | null>(null);

  const clearTimers = useCallback(() => {
    window.clearTimeout(showTimer.current);
    window.clearTimeout(hideTimer.current);
  }, []);

  const show = useCallback(
    (trigger: HTMLElement, delay: number) => {
      clearTimers();
      if (dismissed.current === trigger) {
        return;
      }
      const text = tooltipText(trigger);
      if (text === null) {
        return;
      }
      const open = () => {
        setShown({ trigger, text });
      };
      if (delay === 0) {
        open();
      } else {
        showTimer.current = window.setTimeout(open, delay);
      }
    },
    [clearTimers],
  );

  const hide = useCallback(
    (delay: number) => {
      clearTimers();
      if (delay === 0) {
        setShown(null);
      } else {
        hideTimer.current = window.setTimeout(() => {
          setShown(null);
        }, delay);
      }
    },
    [clearTimers],
  );

  useEffect(() => {
    const onPointerOver = (event: PointerEvent) => {
      if (event.pointerType === 'touch') {
        return;
      }
      if (tooltipRef.current?.contains(event.target as Node) === true) {
        // Hoverable: moving onto the tooltip keeps it.
        window.clearTimeout(hideTimer.current);
        return;
      }
      const trigger = triggerOf(event.target);
      if (trigger === null) {
        hide(HIDE_DELAY_MS);
      } else if (trigger === shown?.trigger) {
        window.clearTimeout(hideTimer.current);
      } else {
        show(trigger, shown === null ? SHOW_DELAY_MS : 0);
      }
    };
    const onPointerOut = (event: PointerEvent) => {
      const leaving = triggerOf(event.target);
      // Leaving the control it was put away on lets it show there again.
      if (
        leaving !== null &&
        dismissed.current === leaving &&
        !leaving.contains(event.relatedTarget as Node | null)
      ) {
        dismissed.current = null;
      }
    };
    const onFocusIn = (event: FocusEvent) => {
      const trigger = triggerOf(event.target);
      if (trigger?.matches(':focus-visible') === true) {
        show(trigger, 0);
      }
    };
    const onFocusOut = (event: FocusEvent) => {
      const trigger = triggerOf(event.target);
      if (trigger !== null && dismissed.current === trigger) {
        dismissed.current = null;
      }
      hide(0);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && shown !== null) {
        dismissed.current = shown.trigger;
        hide(0);
      }
    };
    const onAway = () => {
      hide(0);
    };
    document.addEventListener('pointerover', onPointerOver);
    document.addEventListener('pointerout', onPointerOut);
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', onFocusOut);
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('pointerdown', onAway);
    window.addEventListener('scroll', onAway, { capture: true, passive: true });
    window.addEventListener('resize', onAway);
    return () => {
      document.removeEventListener('pointerover', onPointerOver);
      document.removeEventListener('pointerout', onPointerOut);
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('focusout', onFocusOut);
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('pointerdown', onAway);
      window.removeEventListener('scroll', onAway, { capture: true });
      window.removeEventListener('resize', onAway);
    };
  }, [hide, show, shown]);

  useEffect(() => clearTimers, [clearTimers]);

  // A hint that says more than the control's name is its description while
  // it shows; a tooltip that only repeats the name adds nothing to hear.
  useEffect(() => {
    if (shown === null || shown.text === shown.trigger.getAttribute('aria-label')) {
      return;
    }
    const { trigger } = shown;
    const before = trigger.getAttribute('aria-describedby');
    trigger.setAttribute('aria-describedby', before === null ? id : `${before} ${id}`);
    return () => {
      if (before === null) {
        trigger.removeAttribute('aria-describedby');
      } else {
        trigger.setAttribute('aria-describedby', before);
      }
    };
  }, [id, shown]);

  useLayoutEffect(() => {
    const tooltip = tooltipRef.current;
    if (shown === null || tooltip === null) {
      setPlace(null);
      return;
    }
    setPlace(
      placeTooltip(
        shown.trigger.getBoundingClientRect(),
        { width: tooltip.offsetWidth, height: tooltip.offsetHeight },
        { width: window.innerWidth, height: window.innerHeight },
      ),
    );
  }, [shown]);

  if (shown === null) {
    return null;
  }
  return createPortal(
    <div
      ref={tooltipRef}
      id={id}
      className={styles['tooltip']}
      role="tooltip"
      // What it says reaches a screen reader as the control's name, or through
      // the control's aria-describedby (which reads a hidden element it names);
      // the floating copy itself is for the eye, and left in the tree it is
      // stray text outside every landmark at the end of the page.
      aria-hidden="true"
      data-placed={place === null ? undefined : ''}
      style={place === null ? undefined : { top: place.top, left: place.left }}
      onPointerLeave={() => {
        hide(HIDE_DELAY_MS);
      }}
    >
      {shown.text}
    </div>,
    document.body,
  );
}
