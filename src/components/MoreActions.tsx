// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Children, type ReactNode, useRef } from 'react';
import { usePopover } from '../hooks/use-dismiss.ts';
import { t } from '../i18n/index.ts';
import buttons from '../styles/buttons.module.css';
import { Icon } from './Icon.tsx';
import styles from './MoreActions.module.css';

interface MoreActionsProps {
  /**
   * The button's and the panel's accessible name. A page header has one More
   * and keeps the default; a list row says whose actions they are ("More
   * actions: bob"), so every row's button is told apart.
   */
  readonly label?: string | undefined;
  /** The compact button a list row or a toolbar carries. */
  readonly small?: boolean | undefined;
  /**
   * A list row with nothing behind its More (one's own account) still keeps the
   * room the button takes, an empty space the button's size, so the buttons
   * before it stand where every other row's do instead of a More's width
   * further along. Nothing is drawn or announced.
   */
  readonly holdPlace?: boolean | undefined;
  readonly children: ReactNode;
}

/**
 * A More button and the panel of actions behind it: the one overflow menu
 * for a page header (EntityHeader) and a list row (the Accounts page).
 * The panel stays mounted while it is closed (hidden), because what is
 * inside it can own its own sheet — the Move form, the Delete confirm — and
 * that sheet must outlive the panel's closing. Choosing an action closes the
 * panel, with the focus on More, so a sheet the action opens hands the focus
 * back to More and not to a menu left hanging over the page. Escape or a press
 * elsewhere closes it too.
 *
 * On a phone the panel hangs under the whole strip of actions the button
 * sits in, as wide as the strip, so it never runs off either edge whichever
 * place in a wrapped strip More landed in: the strip is the panel's
 * positioned ancestor, so it must be `position: relative`. From 40rem the
 * panel hangs from More itself, right-aligned under it.
 */
export function MoreActions({
  label = 'More actions',
  small = false,
  holdPlace = false,
  children,
}: MoreActionsProps) {
  const toggleRef = useRef<HTMLButtonElement>(null);
  const { open, setOpen, id, rootRef } = usePopover(toggleRef);
  const size = small ? (buttons['small'] ?? '') : '';
  if (holdPlace && Children.count(children) === 0) {
    // The button's own look, so the space is its size, but unseen and unheard.
    return (
      <span
        className={`${buttons['secondary'] ?? ''} ${size} ${styles['held'] ?? ''}`}
        aria-hidden="true"
      >
        <Icon name="more" />
        <span>{t('more_actions.more')}</span>
      </span>
    );
  }
  return (
    <div ref={rootRef} className={styles['more']}>
      <button
        ref={toggleRef}
        className={`${buttons['secondary'] ?? ''} ${size}`}
        type="button"
        aria-label={label}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => {
          setOpen((previous) => !previous);
        }}
      >
        <Icon name="more" />
        <span>{t('more_actions.more')}</span>
      </button>
      {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions -- delegation for the native <a> and <button> inside, whose own clicks a keyboard makes too */}
      <div
        id={id}
        className={styles['panel']}
        role="group"
        aria-label={label}
        hidden={!open}
        onClick={(event) => {
          // A click in a sheet an action drew reaches here through React, from
          // outside the panel; only an action of the panel's own closes it.
          const chosen = event.target instanceof Element ? event.target.closest('a, button') : null;
          if (chosen !== null && event.currentTarget.contains(chosen)) {
            toggleRef.current?.focus({ preventScroll: true });
            setOpen(false);
          }
        }}
      >
        {children}
      </div>
    </div>
  );
}

/**
 * A row's actions ending in More: the everyday ones, then More. The strip is
 * the More panel's positioned ancestor, so on a phone the panel opens as wide
 * as the strip under it rather than hanging off More.
 */
export function ActionStrip({ children }: { readonly children: ReactNode }) {
  return <div className={styles['strip']}>{children}</div>;
}
