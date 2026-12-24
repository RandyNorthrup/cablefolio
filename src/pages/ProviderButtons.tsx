// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useId } from 'react';
import { OIDC_PROVIDER_LABELS, type OidcProvider } from '../../shared/schemas/identity.ts';
import { describeApiFailure } from '../api/http.ts';
import { useStartProvider } from '../auth/identity.ts';
import { t } from '../i18n/first-load.ts';
import styles from './LoginPage.module.css';
import { ProviderMark } from './ProviderMark.tsx';
import type { SignupPlan } from '../../shared/schemas/organization.ts';

// "Continue with Google" and "Continue with Microsoft" under the sign-in and
// sign-up forms: one button for each provider the server is set up for, none at
// all where it has none. A press asks the Worker where to go and the browser
// leaves for the provider's page; the provider sends it back to the callback,
// which ends on the sign-in page. Each button carries its provider's own mark
// (ProviderMark.tsx), hidden from assistive technology: the words name the
// button. Both providers and the password form allow paste and password
// managers; nothing here is a test of memory or skill (WCAG 3.3.8).

interface ProviderButtonsProps {
  readonly providers: readonly OidcProvider[];
  /** On the sign-up page: what an organization a first sign-in makes starts on. */
  readonly plan?: SignupPlan;
}

export function ProviderButtons({ providers, plan }: ProviderButtonsProps) {
  const start = useStartProvider();
  const errorId = useId();
  if (providers.length === 0) {
    return null;
  }
  return (
    <div
      className={styles['providers']}
      role="group"
      aria-label={t('provider_buttons.other_ways_to_sign_in')}
      aria-describedby={errorId}
    >
      <p className={styles['or']}>{t('import_review_page.or')}</p>
      {providers.map((provider) => (
        <button
          key={provider}
          className={styles['provider']}
          data-provider={provider}
          type="button"
          disabled={start.isPending}
          onClick={() => {
            start.mutate({ provider, intent: 'signin', ...(plan === undefined ? {} : { plan }) });
          }}
        >
          <ProviderMark provider={provider} />
          <span>
            {t('migration_import_page.continue_with')} {OIDC_PROVIDER_LABELS[provider]}
          </span>
        </button>
      ))}
      <div id={errorId} role="alert" className={styles['error']}>
        {start.isError ? describeApiFailure(start.error) : null}
      </div>
    </div>
  );
}
