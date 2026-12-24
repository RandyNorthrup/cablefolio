// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Link, useSearch } from 'wouter';
import { describeApiFailure } from '../api/http.ts';
import { useVerifyEmail } from '../auth/identity.ts';
import { useDocumentTitle } from '../hooks/use-document-title.ts';
import { t } from '../i18n/first-load.ts';
import { AuthBrand, MissingTokenNote } from './AuthBrand.tsx';
import styles from './LoginPage.module.css';

// The page a confirmation link opens: for a sign-up it makes the account and
// its organization; for a new address on an account it confirms the address.
// The link is spent by a press, not by opening the page, so a mail client that
// fetches links ahead of the reader cannot use it up. A stale or used link gets
// a clear message.

export function VerifyPage() {
  const token = new URLSearchParams(useSearch()).get('token') ?? '';
  const verify = useVerifyEmail();
  useDocumentTitle('Confirm your address');

  return (
    <main className={styles['page']}>
      <div className={styles['card']}>
        <AuthBrand />
        {token === '' ? (
          <MissingTokenNote />
        ) : verify.isSuccess ? (
          <p className={styles['lead']} role="status">
            {verify.data.verified === 'signup'
              ? `Your account is ready. Sign in with ${verify.data.email} and the password you chose.`
              : `${verify.data.email} is confirmed.`}
          </p>
        ) : (
          <>
            <p className={styles['lead']}>{t('verify_page.confirm_that_this_address_is')}</p>
            <div role="alert" className={styles['error']}>
              {verify.isError ? describeApiFailure(verify.error) : null}
            </div>
            <button
              className={styles['button']}
              type="button"
              disabled={verify.isPending}
              onClick={() => {
                verify.mutate({ token });
              }}
            >
              {verify.isPending ? 'Confirming…' : 'Confirm my address'}
            </button>
          </>
        )}
        <p className={styles['foot']}>
          <Link href="/login" className={styles['link']}>
            {verify.isSuccess ? 'Sign in' : 'Back to sign in'}
          </Link>
        </p>
      </div>
    </main>
  );
}
