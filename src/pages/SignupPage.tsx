// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useId, useState } from 'react';
import { Link } from 'wouter';
import {
  PASSWORD_MIN_LENGTH,
  TRIAL_DAYS,
  VERIFY_TOKEN_TTL_MINUTES,
} from '../../shared/constants.ts';
import { passwordProblem } from '../../shared/password-policy.ts';
import {
  PLAN_TIER_LABELS,
  type SignupPlan,
  TRIAL_PLAN_TIER,
} from '../../shared/schemas/organization.ts';
import { describeApiFailure } from '../api/http.ts';
import { useSignup } from '../auth/identity.ts';
import { useSession } from '../auth/session.ts';
import { SegmentedControl } from '../components/SegmentedControl.tsx';
import { TermsLink } from '../components/TermsLink.tsx';
import { useDocumentTitle } from '../hooks/use-document-title.ts';
import { t } from '../i18n/first-load.ts';
import { AuthBrand } from './AuthBrand.tsx';
import styles from './LoginPage.module.css';
import { ProviderButtons } from './ProviderButtons.tsx';

// "Create an account": an address, the organization's name, the person's name,
// a password, and what the organization starts on: the paid tier's trial, or
// the Free plan, a choice shown only where the installation sells plans.
// Nothing is made until the link mailed to the address is opened (VerifyPage),
// and the answer is the same for every address — one that already has an
// account is told so by mail, not here. Google and Microsoft sign-up are the
// same buttons as sign-in: a first sign-in with no account makes one. Where
// sign-up is off, the page says so and points back to sign-in. Where the service
// has terms, the page says above its buttons that they are asked for next, and
// links them: nothing is agreed to here, since nothing exists yet to agree for.

const PASSWORD_HINT = `At least ${String(PASSWORD_MIN_LENGTH)} characters; not your address, not digits alone, not a common word`;

/** The two ways to start, as the choice names them. */
const PLAN_OPTIONS: readonly { readonly value: SignupPlan; readonly label: string }[] = [
  { value: 'trial', label: `${String(TRIAL_DAYS)}-day ${PLAN_TIER_LABELS[TRIAL_PLAN_TIER]} trial` },
  { value: 'free', label: 'Free plan' },
];

/** What each way to start gives, under the choice. */
const PLAN_LEADS: Readonly<Record<SignupPlan, string>> = {
  trial: `Every ${PLAN_TIER_LABELS[TRIAL_PLAN_TIER]} feature free for ${String(TRIAL_DAYS)} days, with no card. Then subscribe, or carry on with the Free plan for one person.`,
  free: 'One person and a few properties, with no card and no end date. Subscribe whenever you need more.',
};

export function SignupPage() {
  const emailId = useId();
  const organizationId = useId();
  const nameId = useId();
  const passwordId = useId();
  const passwordHintId = useId();
  const errorId = useId();
  const [email, setEmail] = useState('');
  const [organizationName, setOrganizationName] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [plan, setPlan] = useState<SignupPlan>('trial');
  const [problem, setProblem] = useState<string | null>(null);
  const signup = useSignup();
  const session = useSession();
  const terms = session.data?.terms ?? null;
  useDocumentTitle('Create an account');

  if (session.data !== undefined && !session.data.signup) {
    return (
      <main className={styles['page']}>
        <div className={styles['card']}>
          <AuthBrand />
          <p className={styles['lead']} role="status">
            {t('signup_page.accounts_here_are_made_by')}
          </p>
          <p className={styles['foot']}>
            <Link href="/login" className={styles['link']}>
              {t('forgot_page.back_to_sign_in')}
            </Link>
          </p>
        </div>
      </main>
    );
  }

  return (
    <main className={styles['page']}>
      <form
        className={styles['card']}
        aria-describedby={errorId}
        onSubmit={(event) => {
          event.preventDefault();
          const refused = passwordProblem(password, email);
          setProblem(refused);
          if (refused === null) {
            signup.mutate({ email, password, organizationName, displayName, plan });
          }
        }}
      >
        <AuthBrand />
        {signup.isSuccess ? (
          <p className={styles['lead']} role="status">
            {t('signup_page.check_your_inbox_a_link')} {email}{' '}
            {t('signup_page.confirms_the_address_and_creates')} {VERIFY_TOKEN_TTL_MINUTES}{' '}
            {t('forgot_page.minutes')}
          </p>
        ) : (
          <>
            <p className={styles['lead']}>{t('signup_page.start_your_organisation')}</p>
            {session.data?.billing === true ? (
              <>
                <SegmentedControl
                  label={t('signup_page.start_on')}
                  value={plan}
                  onChange={setPlan}
                  options={PLAN_OPTIONS}
                  columns={2}
                />
                <p className={styles['choice-hint']} aria-live="polite">
                  {PLAN_LEADS[plan]}
                </p>
              </>
            ) : null}
            <label className={styles['label']} htmlFor={emailId}>
              {t('user_form.email')}
            </label>
            <input
              id={emailId}
              className={styles['input']}
              name="email"
              type="email"
              autoComplete="email"
              autoCapitalize="none"
              spellCheck={false}
              required
              value={email}
              onChange={(event) => {
                setEmail(event.target.value);
              }}
            />
            <label className={styles['label']} htmlFor={organizationId}>
              {t('signup_page.organisation_name')}
            </label>
            <input
              id={organizationId}
              className={styles['input']}
              name="organization"
              autoComplete="organization"
              required
              value={organizationName}
              onChange={(event) => {
                setOrganizationName(event.target.value);
              }}
            />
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
              {t('vault.password')}
            </label>
            <input
              id={passwordId}
              className={styles['input']}
              name="new-password"
              type="password"
              autoComplete="new-password"
              aria-describedby={passwordHintId}
              required
              value={password}
              onChange={(event) => {
                setPassword(event.target.value);
              }}
            />
            <p id={passwordHintId} className={styles['hint']}>
              {PASSWORD_HINT}
            </p>
            <div id={errorId} role="alert" className={styles['error']}>
              {problem}
              {signup.isError ? describeApiFailure(signup.error) : null}
            </div>
            {terms === null ? null : (
              <p className={styles['terms']}>
                {t('signup_page.you_will_be_asked_to_agree')}{' '}
                <TermsLink terms={terms} page="terms" /> {t('signup_page.and')}{' '}
                <TermsLink terms={terms} page="dpa" />
                {t('signup_page.stop_the')} <TermsLink terms={terms} page="privacy" />{' '}
                {t('signup_page.explains_what_you_enter')}
              </p>
            )}
            <button className={styles['button']} type="submit" disabled={signup.isPending}>
              {signup.isPending ? 'Sending…' : 'Create account'}
            </button>
            <ProviderButtons providers={session.data?.providers ?? []} plan={plan} />
          </>
        )}
        <p className={styles['foot']}>
          <Link href="/login" className={styles['link']}>
            {signup.isSuccess ? 'Back to sign in' : 'Already have an account? Sign in'}
          </Link>
        </p>
      </form>
    </main>
  );
}
