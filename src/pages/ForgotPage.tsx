// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useId, useState } from 'react';
import { Link } from 'wouter';
import { RESET_TOKEN_TTL_MINUTES } from '../../shared/constants.ts';
import { describeApiFailure } from '../api/http.ts';
import { useRequestReset } from '../auth/session.ts';
import { useDocumentTitle } from '../hooks/use-document-title.ts';
import { t } from '../i18n/first-load.ts';
import { AuthBrand } from './AuthBrand.tsx';
import styles from './LoginPage.module.css';

// "Forgot password": ask for the address or the username; the account's
// email address (if it has one) gets a one-time link. The answer never says whether the
// account exists. Where mail is not set up, the API says to ask an admin.

export function ForgotPage() {
  const usernameId = useId();
  const errorId = useId();
  const [username, setUsername] = useState('');
  const request = useRequestReset();
  useDocumentTitle('Forgot password');

  return (
    <main className={styles['page']}>
      <form
        className={styles['card']}
        aria-describedby={errorId}
        onSubmit={(event) => {
          event.preventDefault();
          request.mutate({ username });
        }}
      >
        <AuthBrand />
        {request.isSuccess ? (
          <p className={styles['lead']} role="status">
            {t('forgot_page.if_that_account_has_an')} {RESET_TOKEN_TTL_MINUTES}{' '}
            {t('forgot_page.minutes')}
          </p>
        ) : (
          <>
            <p className={styles['lead']}>{t('forgot_page.enter_your_email_address_or')}</p>
            <label className={styles['label']} htmlFor={usernameId}>
              {t('forgot_page.email_or_username')}
            </label>
            <input
              id={usernameId}
              className={styles['input']}
              name="username"
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              required
              value={username}
              onChange={(event) => {
                setUsername(event.target.value);
              }}
            />
            <div id={errorId} role="alert" className={styles['error']}>
              {request.isError ? describeApiFailure(request.error) : null}
            </div>
            <button className={styles['button']} type="submit" disabled={request.isPending}>
              {request.isPending ? 'Sending…' : 'Send the link'}
            </button>
          </>
        )}
        <p className={styles['foot']}>
          <Link href="/login" className={styles['link']}>
            {t('forgot_page.back_to_sign_in')}
          </Link>
        </p>
      </form>
    </main>
  );
}
