// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useLocation } from 'wouter';
import { useChangePassword } from '../api/users.ts';
import { errorsFromApi } from '../components/form/validation.ts';
import { PasswordForm } from '../components/forms/PasswordForm.tsx';
import { useDocumentTitle } from '../hooks/use-document-title.ts';
import { t } from '../i18n/index.ts';
import { AuthBrand } from '../pages/AuthBrand.tsx';
import styles from '../pages/LoginPage.module.css';
import { useLogout, useSession } from './session.ts';
import type { ReactNode } from 'react';

// An account whose password someone else set (a new account, or one an
// admin reset) is signed in but held here until it picks its own: the
// Worker answers 403 to every other route meanwhile, so nothing of the
// app is worth drawing. The change refreshes the session, and the gate
// opens on its own.

interface PasswordChangeGateProps {
  readonly children: ReactNode;
}

function SetOwnPassword({ username }: { readonly username: string }) {
  const change = useChangePassword();
  const logout = useLogout();
  const [, navigate] = useLocation();
  useDocumentTitle('Set your password');

  return (
    <main className={styles['page']}>
      <div className={styles['card']}>
        <AuthBrand />
        <h2 className={styles['subtitle']}>{t('password_change_gate.set_your_own_password')}</h2>
        <p className={styles['who']}>
          {t('password_change_gate.signed_in_as')} <strong>{username}</strong>
          {t('password_change_gate.the_password_you_were_given')}
        </p>
        <PasswordForm
          askCurrent
          submitLabel={t('password_change_gate.set_password')}
          pending={change.isPending}
          username={username}
          error={change.isError ? errorsFromApi(change.error)['_form'] : undefined}
          onSubmit={({ current, next }) => {
            change.mutate({ currentPassword: current, newPassword: next });
          }}
        />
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
      </div>
    </main>
  );
}

/** The app once the session is free to use it; the password screen until then. */
export function PasswordChangeGate({ children }: PasswordChangeGateProps) {
  const session = useSession();
  if (session.data?.authenticated === true && session.data.passwordChangeRequired) {
    return <SetOwnPassword username={session.data.username ?? ''} />;
  }
  return children;
}
