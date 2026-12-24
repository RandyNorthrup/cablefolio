// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Link } from 'wouter';
import { t } from '../i18n/index.ts';
import buttons from '../styles/buttons.module.css';
import styles from './DeadEnd.module.css';
import { Icon } from './Icon.tsx';

interface DeadEndProps {
  /** What is not there: "Page not found", "This rack no longer exists". */
  readonly title: string;
  /** Why that may be. */
  readonly lead: string;
}

/**
 * An address with nothing behind it: an unknown page, or a record that has been
 * deleted since the link to it was made. It says which, and offers the way on.
 */
export function DeadEnd({ title, lead }: DeadEndProps) {
  return (
    <section className={styles['page']}>
      <span className={styles['icon']} aria-hidden="true">
        <Icon name="search" size="2rem" />
      </span>
      <div role="alert">
        <h1>{title}</h1>
        <p className={styles['lead']}>{lead}</p>
      </div>
      <Link className={buttons['primary']} href="/">
        {t('dead_end.back_to_the_home_page')}
      </Link>
    </section>
  );
}
