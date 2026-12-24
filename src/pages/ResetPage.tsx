// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Link, useSearch } from 'wouter';
import { describeApiFailure } from '../api/http.ts';
import { useResetPassword } from '../auth/session.ts';
import { PasswordForm } from '../components/forms/PasswordForm.tsx';
import { useDocumentTitle } from '../hooks/use-document-title.ts';
import { t } from '../i18n/first-load.ts';
import { AuthBrand } from './AuthBrand.tsx';
import styles from './LoginPage.module.css';

// The page a reset link opens: choose a new password. The token in the
// link is single-use and short-lived; a stale one gets a clear message.

export function ResetPage() {
  const token = new URLSearchParams(useSearch()).get('token') ?? '';
  const reset = useResetPassword();
  useDocumentTitle('Reset password');

  return (
    <main className={styles['page']}>
      <div className={styles['card']}>
        <AuthBrand />
        {token === '' ? (
          <p className={styles['lead']} role="alert">
            {t('reset_page.this_link_is_missing_its')}
          </p>
        ) : reset.isSuccess ? (
          <p className={styles['lead']} role="status">
            {t('reset_page.your_password_is_set_sign')}
          </p>
        ) : (
          <>
            <p className={styles['lead']}>{t('reset_page.choose_a_new_password')}</p>
            <PasswordForm
              askCurrent={false}
              submitLabel={t('password_change_gate.set_password')}
              pending={reset.isPending}
              error={reset.isError ? describeApiFailure(reset.error) : undefined}
              onSubmit={({ next }) => {
                reset.mutate({ token, password: next });
              }}
            />
          </>
        )}
        <p className={styles['foot']}>
          <Link href="/login" className={styles['link']}>
            {reset.isSuccess ? 'Sign in' : 'Back to sign in'}
          </Link>
        </p>
      </div>
    </main>
  );
}
