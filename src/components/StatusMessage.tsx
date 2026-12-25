// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { t } from '../i18n/first-load.ts';
import styles from './StatusMessage.module.css';
import type { ReactNode } from 'react';

interface StatusMessageProps {
  readonly tone?: 'info' | 'error';
  /**
   * The line stands where a section's contents are about to land: while the
   * page opens, what follows waits for them (hooks/use-opening.ts).
   */
  readonly landing?: boolean;
  readonly children: ReactNode;
}

/**
 * A page only some accounts may open, before it can be drawn: the account
 * check while the session loads, then why this account may not see it.
 */
export function AccountCheck({
  pending,
  refusal,
}: {
  readonly pending: boolean;
  readonly refusal: string;
}) {
  return pending ? (
    <StatusMessage landing>{t('status_message.checking_your_account')}</StatusMessage>
  ) : (
    <StatusMessage tone="error">{refusal}</StatusMessage>
  );
}

/**
 * Stands, unseen, where something may land that says nothing while it loads,
 * such as a notice above a list: while the page opens, what follows waits for
 * it as it does for a loading line (hooks/use-opening.ts).
 */
export function Landing() {
  return <div data-landing="" hidden />;
}

/** Full-width live region for loading and failure states. */
export function StatusMessage({ tone = 'info', landing = false, children }: StatusMessageProps) {
  return (
    <p
      className={tone === 'error' ? styles['error'] : styles['info']}
      role={tone === 'error' ? 'alert' : 'status'}
      data-landing={landing ? '' : undefined}
    >
      {children}
    </p>
  );
}

/**
 * A status line with the screen to itself, before there is a page to put it
 * in: the session check, and the first load of the app's code.
 */
export function ScreenStatus(props: StatusMessageProps) {
  return (
    <div className={styles['screen']}>
      <StatusMessage {...props} />
    </div>
  );
}
