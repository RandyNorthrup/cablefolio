// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useLocation } from 'wouter';
import { t } from '../i18n/index.ts';
import styles from '../pages/LoginPage.module.css';
import { useLogout } from './session.ts';

/**
 * The way out of a page that stands in place of the app (a handover password to
 * replace, terms to agree to): the shell, and Sign out in its menu, are not
 * drawn there.
 */
export function SignOutLink() {
  const logout = useLogout();
  const [, navigate] = useLocation();
  return (
    <p className={styles['foot']}>
      <button
        className={styles['link-button']}
        type="button"
        disabled={logout.isPending}
        onClick={() => {
          logout.mutate(undefined, {
            onSuccess: () => {
              navigate('/login', { replace: true });
            },
          });
        }}
      >
        {t('password_change_gate.sign_out')}
      </button>
    </p>
  );
}
