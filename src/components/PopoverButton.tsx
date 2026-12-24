// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { type ReactNode, useLayoutEffect, useRef } from 'react';
import { usePopover } from '../hooks/use-dismiss.ts';
import buttons from '../styles/buttons.module.css';
import surfaces from '../styles/surfaces.module.css';
import { Icon, type IconName } from './Icon.tsx';
import styles from './PopoverButton.module.css';

// A compact button on a toolbar or a section's heading with a panel of choices
// behind it: the counts a list is narrowed by, the columns a table shows, the
// formats it downloads as. A page keeps its row of controls to the few that are
// used every time, and each of these to one button that says what it holds.

/** One thing to choose in a panel: a view by name, a format to download. */
export const POPOVER_CHOICE_CLASS = styles['choice'];

export interface PopoverButtonProps {
  readonly label: string;
  readonly icon: IconName;
  /** The panel's spoken name, when it says more than the button's word. */
  readonly panelLabel?: string | undefined;
  /** How many choices are on, beside the word; none is not said. */
  readonly count?: number | undefined;
  /** The button is near the end of its row, so the panel hangs from its end. */
  readonly end?: boolean | undefined;
  /** What the panel holds; a choice that ends the job closes it. */
  readonly children: (close: () => void) => ReactNode;
}

export function PopoverButton({
  label,
  icon,
  panelLabel = label,
  count = 0,
  end = false,
  children,
}: PopoverButtonProps) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const { open, setOpen, close, id, rootRef } = usePopover(buttonRef);
  // A row of controls wraps where it must, so a button ends up at either end of
  // it: a panel that would run off the screen hangs from the button's other end.
  useLayoutEffect(() => {
    const root = rootRef.current;
    const panel = panelRef.current;
    if (!open || root === null || panel === null) {
      return;
    }
    const { left, right } = root.getBoundingClientRect();
    const pastEnd = left + panel.offsetWidth > document.documentElement.clientWidth;
    const pastStart = right - panel.offsetWidth < 0;
    panel.toggleAttribute('data-flipped', end ? pastStart && !pastEnd : pastEnd && !pastStart);
  }, [open, end, rootRef]);
  return (
    <div ref={rootRef} className={styles['root']} data-end={end ? '' : undefined}>
      <button
        ref={buttonRef}
        className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => {
          setOpen((was) => !was);
        }}
      >
        <Icon name={icon} size="1rem" />
        <span>{label}</span>
        {count > 0 ? <span className={styles['count']}>{count}</span> : null}
        <Icon name="chevron-down" size="0.9rem" />
      </button>
      <div
        ref={panelRef}
        id={id}
        className={`${surfaces['popover'] ?? ''} ${styles['panel'] ?? ''}`}
        role="group"
        aria-label={panelLabel}
        hidden={!open}
      >
        {open ? children(close) : null}
      </div>
    </div>
  );
}
