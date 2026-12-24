// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useId, useState } from 'react';
import { Link, useLocation, useSearch } from 'wouter';
import { PASSWORD_MIN_LENGTH } from '../../shared/constants.ts';
import { midSentence } from '../../shared/mid-sentence.ts';
import { passwordProblem } from '../../shared/password-policy.ts';
import { ROLE_LABELS } from '../../shared/schemas/user.ts';
import { describeApiFailure } from '../api/http.ts';
import { useAcceptInvitation, useInvitationPreview } from '../auth/identity.ts';
import { useDocumentTitle } from '../hooks/use-document-title.ts';
import { t } from '../i18n/first-load.ts';
import { AuthBrand, MissingTokenNote } from './AuthBrand.tsx';
import styles from './LoginPage.module.css';
import type { InvitationPreview } from '../../shared/schemas/invitation.ts';

// The page an invitation's link opens: what it invites to, and the way in. An
// address with no account chooses a password and is signed in as the new
// account; one that has an account accepts signed in as it, so the page sends a
// signed-out visitor to sign in and back here. Accepting proves the address,
// which came by mail.

const PASSWORD_HINT = `At least ${String(PASSWORD_MIN_LENGTH)} characters; not your address, not digits alone, not a common word`;

interface AcceptProps {
  readonly token: string;
  readonly preview: InvitationPreview;
}

/** An address with no account: a name and a password make one. */
function NewAccount({ token, preview }: AcceptProps) {
  const nameId = useId();
  const passwordId = useId();
  const hintId = useId();
  const errorId = useId();
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const accept = useAcceptInvitation();
  const [, navigate] = useLocation();
  return (
    <form
      aria-label={t('invite_page.accept_the_invitation')}
      aria-describedby={errorId}
      onSubmit={(event) => {
        event.preventDefault();
        const refused = passwordProblem(password, preview.email);
        setProblem(refused);
        if (refused === null) {
          accept.mutate(
            { token, password, displayName },
            {
              onSuccess: () => {
                navigate('/', { replace: true });
              },
            },
          );
        }
      }}
    >
      <label className={styles['label']} htmlFor={nameId}>
        {t('invite_page.your_name')}
      </label>
      <input
        id={nameId}
        className={styles['input']}
        name="name"
        autoComplete="name"
        value={displayName}
        onChange={(event) => {
          setDisplayName(event.target.value);
        }}
      />
      <label className={styles['label']} htmlFor={passwordId}>
        {t('invite_page.choose_a_password')}
      </label>
      <input
        id={passwordId}
        className={styles['input']}
        name="new-password"
        type="password"
        autoComplete="new-password"
        aria-describedby={hintId}
        required
        value={password}
        onChange={(event) => {
          setPassword(event.target.value);
        }}
      />
      <p id={hintId} className={styles['hint']}>
        {PASSWORD_HINT}
      </p>
      <div id={errorId} role="alert" className={styles['error']}>
        {problem}
        {accept.isError ? describeApiFailure(accept.error) : null}
      </div>
      <button className={styles['button']} type="submit" disabled={accept.isPending}>
        {accept.isPending ? 'Joining…' : `Join ${preview.organizationName}`}
      </button>
    </form>
  );
}

/** An address that has an account: accepted signed in as it. */
function ExistingAccount({ token, preview }: AcceptProps) {
  const accept = useAcceptInvitation();
  const [, navigate] = useLocation();
  if (!preview.signedInAsInvitee) {
    const back = `/invite?token=${encodeURIComponent(token)}`;
    return (
      <p className={styles['lead']}>
        {preview.email} {t('invite_page.already_has_an_account')}{' '}
        <Link href={`/login?next=${encodeURIComponent(back)}`} className={styles['link']}>
          {t('invite_page.sign_in_as')} {preview.email} {t('invite_page.to_accept')}
        </Link>
      </p>
    );
  }
  return (
    <>
      <div role="alert" className={styles['error']}>
        {accept.isError ? describeApiFailure(accept.error) : null}
      </div>
      <button
        className={styles['button']}
        type="button"
        disabled={accept.isPending}
        onClick={() => {
          accept.mutate(
            { token, displayName: '' },
            {
              onSuccess: () => {
                navigate('/', { replace: true });
              },
            },
          );
        }}
      >
        {accept.isPending ? 'Joining…' : `Join ${preview.organizationName}`}
      </button>
    </>
  );
}

export function InvitePage() {
  const token = new URLSearchParams(useSearch()).get('token') ?? '';
  const preview = useInvitationPreview(token);
  useDocumentTitle('Invitation');

  return (
    <main className={styles['page']}>
      <div className={styles['card']}>
        <AuthBrand />
        {token === '' ? (
          <MissingTokenNote />
        ) : preview.isPending ? (
          <p className={styles['lead']} role="status">
            {t('invite_page.reading_the_invitation')}
          </p>
        ) : preview.isError ? (
          <p className={styles['lead']} role="alert">
            {describeApiFailure(preview.error)}
            {t('invite_page.ask_whoever_invited_you_to')}
          </p>
        ) : (
          <>
            <h2 className={styles['subtitle']}>
              {t('invite_page.join')} {preview.data.organizationName}
            </h2>
            <p className={styles['who']}>
              {preview.data.invitedBy} {t('invite_page.invited')} {preview.data.email}{' '}
              {t('invite_page.as')} {midSentence(ROLE_LABELS[preview.data.role])}.
            </p>
            {preview.data.accountExists ? (
              <ExistingAccount token={token} preview={preview.data} />
            ) : (
              <NewAccount token={token} preview={preview.data} />
            )}
          </>
        )}
        <p className={styles['foot']}>
          <Link href="/login" className={styles['link']}>
            {t('forgot_page.back_to_sign_in')}
          </Link>
        </p>
      </div>
    </main>
  );
}
