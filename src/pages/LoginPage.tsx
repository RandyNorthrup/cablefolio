// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useEffect, useId, useRef, useState } from 'react';
import { Link, useLocation, useSearch } from 'wouter';
import { API_ERROR, MFA_CODE_MAX_LENGTH } from '../../shared/constants.ts';
import {
  oidcOutcomeSchema,
  oidcOutcomeText,
  oidcProviderSchema,
} from '../../shared/schemas/identity.ts';
import { ApiError, describeApiFailure } from '../api/http.ts';
import { clearSessionEnded, useSessionEnded } from '../auth/expiry.ts';
import { useLogin, useLoginMfa, useSession } from '../auth/session.ts';
import { TermsLink } from '../components/TermsLink.tsx';
import { DocsLinks } from '../docs/DocsLinks.tsx';
import { useDocumentTitle } from '../hooks/use-document-title.ts';
import { t } from '../i18n/first-load.ts';
import { AuthBrand } from './AuthBrand.tsx';
import styles from './LoginPage.module.css';
import { ProviderButtons } from './ProviderButtons.tsx';

// Sign in: an email address or a username and the password, then, for an
// account with a second factor, the code from its authenticator app (or a
// recovery code) in the same form. The Worker keeps the half-done sign-in in a
// short challenge cookie; when that has run out, the form goes back to the
// first step and says so. Where the server is set up for them, Google and
// Microsoft sign-in sit under the form: the provider's redirect back ends on
// this page, with `?step=code` when the account's code is still owed and
// `?oidc=…` saying why a provider sign-in did not finish; and where anyone may
// sign up, the card links to it. Where the service has terms, they and its
// privacy policy are linked at the foot of the card.

/** Only same-site absolute paths may be used as a post-login destination. */
export function safeNextPath(search: string): string {
  const next = new URLSearchParams(search).get('next');
  if (next !== null && next.startsWith('/') && !next.startsWith('//')) {
    return next;
  }
  return '/';
}

/** Spaces a code is pasted or read with; neither kind of code has any. */
const WHITESPACE = /\s+/gu;

/** What a provider sign-in that came back here says, or null when none did. */
export function providerOutcome(search: string): string | null {
  const query = new URLSearchParams(search);
  const outcome = oidcOutcomeSchema.safeParse(query.get('oidc'));
  const provider = oidcProviderSchema.safeParse(query.get('provider'));
  return outcome.success && provider.success ? oidcOutcomeText(outcome.data, provider.data) : null;
}

/** Whether the code step failed because the challenge behind it is gone. */
function challengeExpired(error: unknown): boolean {
  return error instanceof ApiError && error.code === API_ERROR.CHALLENGE_EXPIRED;
}

interface CodeStepProps {
  readonly pending: boolean;
  readonly error: string | null;
  readonly onSubmit: (code: string) => void;
  readonly onStartOver: () => void;
}

/** The second step: the app's code, or a recovery code instead. */
function CodeStep({ pending, error, onSubmit, onStartOver }: CodeStepProps) {
  const codeId = useId();
  const errorId = useId();
  const [code, setCode] = useState('');
  const [recovery, setRecovery] = useState(false);
  const fieldRef = useRef<HTMLInputElement>(null);

  // The step appears in place of the password fields: the cursor belongs in
  // its field, and again when the field changes kind.
  useEffect(() => {
    fieldRef.current?.focus();
  }, [recovery]);

  return (
    <form
      className={styles['card']}
      aria-describedby={errorId}
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit(code.replaceAll(WHITESPACE, ''));
      }}
    >
      <AuthBrand />
      <p className={styles['lead']} role="status">
        {recovery
          ? 'Enter one of your recovery codes. Each works once.'
          : 'Enter the code from your authenticator app.'}
      </p>
      <label className={styles['label']} htmlFor={codeId}>
        {recovery ? 'Recovery code' : 'Code'}
      </label>
      {recovery ? (
        <input
          ref={fieldRef}
          id={codeId}
          className={styles['input']}
          name="recovery-code"
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          placeholder={t('login_page.xxxx_xxxx')}
          maxLength={MFA_CODE_MAX_LENGTH}
          required
          value={code}
          onChange={(event) => {
            setCode(event.target.value);
          }}
        />
      ) : (
        <input
          ref={fieldRef}
          id={codeId}
          className={styles['input']}
          name="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          required
          value={code}
          onChange={(event) => {
            setCode(event.target.value);
          }}
        />
      )}
      <div id={errorId} role="alert" className={styles['error']}>
        {error}
      </div>
      <button className={styles['button']} type="submit" disabled={pending}>
        {pending ? 'Checking…' : 'Continue'}
      </button>
      <p className={styles['foot']}>
        <button
          className={styles['link-button']}
          type="button"
          onClick={() => {
            setCode('');
            setRecovery((previous) => !previous);
          }}
        >
          {recovery ? 'Use the authenticator app instead' : 'Use a recovery code instead'}
        </button>
      </p>
      <p className={styles['foot']}>
        <button className={styles['link-button']} type="button" onClick={onStartOver}>
          {t('login_page.start_over')}
        </button>
      </p>
    </form>
  );
}

export function LoginPage() {
  const usernameId = useId();
  const passwordId = useId();
  const errorId = useId();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const search = useSearch();
  // A provider sign-in for an account with a second factor comes back here
  // for the code, its challenge cookie already set.
  const [codeStep, setCodeStep] = useState(
    () => new URLSearchParams(search).get('step') === 'code',
  );
  const session = useSession();
  const providers = session.data?.providers ?? [];
  const signupOpen = session.data?.signup === true;
  const terms = session.data?.terms ?? null;
  const outcome = providerOutcome(search);
  const login = useLogin();
  const loginMfa = useLoginMfa();
  const [, navigate] = useLocation();
  const sessionEnded = useSessionEnded();
  useDocumentTitle('Sign in');

  const signedIn = () => {
    clearSessionEnded();
    navigate(safeNextPath(search), { replace: true });
  };

  const signIn = () => {
    login.mutate(
      { username, password },
      {
        onSuccess: ({ mfaRequired }) => {
          if (mfaRequired) {
            setPassword('');
            setCodeStep(true);
          } else {
            signedIn();
          }
        },
      },
    );
  };

  const startOver = () => {
    login.reset();
    loginMfa.reset();
    setCodeStep(false);
  };

  if (codeStep) {
    return (
      <main className={styles['page']}>
        <CodeStep
          pending={loginMfa.isPending}
          error={loginMfa.isError ? describeApiFailure(loginMfa.error) : null}
          onSubmit={(code) => {
            loginMfa.mutate(code, {
              onSuccess: signedIn,
              onError: (error) => {
                // The five minutes are up: the password is owed again, and
                // the message says so on the first step.
                if (challengeExpired(error)) {
                  setCodeStep(false);
                }
              },
            });
          }}
          onStartOver={startOver}
        />
      </main>
    );
  }

  const expired = loginMfa.isError && challengeExpired(loginMfa.error);
  return (
    <main className={styles['page']}>
      <form
        className={styles['card']}
        onSubmit={(event) => {
          event.preventDefault();
          loginMfa.reset();
          signIn();
        }}
        aria-describedby={errorId}
      >
        <AuthBrand />
        <p className={styles['lead']}>{t('login_page.sign_in_to_your_client')}</p>
        {sessionEnded ? (
          <p className={styles['lead']} role="status">
            {t('login_page.your_session_ended_sign_in')}
          </p>
        ) : null}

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

        <label className={styles['label']} htmlFor={passwordId}>
          {t('vault.password')}
        </label>
        <input
          id={passwordId}
          className={styles['input']}
          name="password"
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(event) => {
            setPassword(event.target.value);
          }}
        />

        <div id={errorId} role="alert" className={styles['error']}>
          {login.isError ? describeApiFailure(login.error) : null}
          {expired ? describeApiFailure(loginMfa.error) : null}
          {login.isIdle && !expired ? outcome : null}
        </div>

        <button className={styles['button']} type="submit" disabled={login.isPending}>
          {login.isPending ? 'Signing in…' : 'Sign in'}
        </button>
        <ProviderButtons providers={providers} />
        <p className={styles['foot']}>
          <Link href="/forgot" className={styles['link']}>
            {t('login_page.forgot_your_password')}
          </Link>
        </p>
        {signupOpen ? (
          <p className={styles['foot']}>
            <Link href="/signup" className={styles['link']}>
              {t('login_page.create_an_account')}
            </Link>
          </p>
        ) : null}
        {signupOpen ? null : (
          <p className={styles['note']}>{t('login_page.private_app_sign_in_with')}</p>
        )}
        {terms === null ? null : (
          <p className={styles['legal']}>
            <TermsLink terms={terms} page="terms" className={styles['link']} />
            <TermsLink terms={terms} page="privacy" className={styles['link']} />
          </p>
        )}
      </form>
      <DocsLinks className={styles['docs']} linkClassName={styles['link']} />
    </main>
  );
}
