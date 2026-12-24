// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { type ReactNode } from 'react';
import { Link } from 'wouter';
import { usePopover } from '../hooks/use-dismiss.ts';
import { t } from '../i18n/index.ts';
import buttons from '../styles/buttons.module.css';
import styles from './Help.module.css';
import { Icon } from './Icon.tsx';

// Help that is there when it is wanted and out of the way when it is not. A
// paragraph above a drawing is read once and then costs a screen's height
// forever; the same words behind an icon cost a line. The words are not hidden
// — the button names them, the panel is a note a screen reader can reach, and
// Escape or a press outside closes it — they are just not in front of the thing
// the page is for.
//
// This is the one help control. A field's own one-line `hint` (form/fields)
// stays what it is: a hint about what to type, beside the box to type in.

interface HelpProps {
  /** What the help is about, spoken as "Help: <label>"; also the panel's name. */
  readonly label: string;
  /** The user guide's section on the same thing, linked at the panel's end. */
  readonly guide?: string | undefined;
  readonly children: ReactNode;
}

export function Help({ label, guide, children }: HelpProps) {
  const { open, setOpen, id, rootRef } = usePopover();
  return (
    <div ref={rootRef} className={styles['help']} data-help="">
      <button
        className={`${buttons['ghost'] ?? ''} ${buttons['icon'] ?? ''} ${buttons['small'] ?? ''}`}
        type="button"
        aria-label={`Help: ${label}`}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => {
          setOpen((was) => !was);
        }}
      >
        <Icon name="info" />
      </button>
      {open ? (
        <div id={id} className={styles['panel']} role="note" aria-label={label}>
          {children}
          {guide === undefined ? null : (
            <p className={styles['guide']}>
              <Link className={styles['guide-link']} href={guide}>
                {t('help.more_in_the_user_guide')}
              </Link>
            </p>
          )}
        </div>
      ) : null}
    </div>
  );
}
