// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { useSearch } from 'wouter';
import {
  OIDC_PROVIDER_LABELS,
  type OidcProvider,
  oidcOutcomeSchema,
  oidcOutcomeText,
  oidcProviderSchema,
} from '../../../shared/schemas/identity.ts';
import { describeApiFailure } from '../../api/http.ts';
import { useIdentities, useUnlinkIdentity } from '../../api/identity.ts';
import { useStartProvider } from '../../auth/identity.ts';
import { useSession } from '../../auth/session.ts';
import { t } from '../../i18n/index.ts';
import { QueryState } from '../../pages/query-state.tsx';
import buttons from '../../styles/buttons.module.css';
import confirm from '../../styles/confirm.module.css';
import surfaces from '../../styles/surfaces.module.css';
import { ConfirmSheet } from '../ConfirmSheet.tsx';
import { errorsFromApi } from '../form/validation.ts';
import { Icon } from '../Icon.tsx';
import { Section } from '../Section.tsx';
import styles from './SessionList.module.css';

// The Google and Microsoft sign-ins linked to this account: one row per
// provider the server is set up for, with Link or Unlink. What it says of the
// password is what the account has: "as well as your password" only to an
// account that has one. Linking leaves for the provider's page and comes back
// here, the outcome in the address (`?oidc=…`), said in the live region above
// the rows. Unlinking is refused by the Worker when it would leave no way in
// (no password and no other provider), and the sheet says so. Without any
// provider set up, the section is not drawn.

/** What a link that came back here says, or null. */
function outcomeOf(search: string): { readonly text: string; readonly ok: boolean } | null {
  const query = new URLSearchParams(search);
  const outcome = oidcOutcomeSchema.safeParse(query.get('oidc'));
  const provider = oidcProviderSchema.safeParse(query.get('provider'));
  return outcome.success && provider.success
    ? { text: oidcOutcomeText(outcome.data, provider.data), ok: outcome.data === 'linked' }
    : null;
}

export function LinkedProviders() {
  const session = useSession();
  const providers = session.data?.providers ?? [];
  const identities = useIdentities(providers.length > 0);
  const start = useStartProvider();
  const unlink = useUnlinkIdentity();
  const [unlinking, setUnlinking] = useState<OidcProvider | null>(null);
  const outcome = outcomeOf(useSearch());
  if (providers.length === 0) {
    return null;
  }
  const close = () => {
    setUnlinking(null);
    unlink.reset();
  };
  const hasPassword = identities.data?.password;

  return (
    <Section title={t('linked_providers.google_and_microsoft_sign_in')}>
      <p className={surfaces['lead']}>
        {hasPassword === false
          ? 'Your account has no password: it signs in with the Google or Microsoft account linked here. Forgot your password? on the sign-in page sets one, as another way in.'
          : `Sign in with a Google or Microsoft account${hasPassword === true ? ' as well as your password' : ''}.`}{' '}
        {t('linked_providers.a_sign_in_linked_here')}
      </p>
      <div role={outcome?.ok === false ? 'alert' : 'status'} className={confirm['text']}>
        {outcome?.text}
        {start.isError ? describeApiFailure(start.error) : null}
      </div>
      <QueryState
        query={identities}
        what="linked sign-ins"
        render={({ identities: linked }) => (
          <ul className={surfaces['rows']} aria-label={t('linked_providers.linked_sign_ins')}>
            {providers.map((provider) => {
              const identity = linked.find((entry) => entry.provider === provider);
              const name = OIDC_PROVIDER_LABELS[provider];
              return (
                <li key={provider} className={surfaces['row']}>
                  <div className={styles['device']}>
                    <Icon
                      name={identity === undefined ? 'link' : 'shield'}
                      className={styles['glyph']}
                    />
                    <div>
                      <p className={styles['name']}>{name}</p>
                      <p className={styles['meta']}>
                        <span>
                          {identity === undefined
                            ? 'Not linked'
                            : `Linked${identity.email === '' ? '' : ` as ${identity.email}`}`}
                        </span>
                      </p>
                    </div>
                  </div>
                  {identity === undefined ? (
                    <button
                      className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
                      type="button"
                      aria-label={`Link ${name}`}
                      disabled={start.isPending}
                      onClick={() => {
                        start.mutate({ provider, intent: 'link' });
                      }}
                    >
                      {t('connect_form.link')}
                    </button>
                  ) : (
                    <button
                      className={`${buttons['danger'] ?? ''} ${buttons['small'] ?? ''}`}
                      type="button"
                      aria-label={`Unlink ${name}`}
                      onClick={() => {
                        setUnlinking(provider);
                      }}
                    >
                      {t('item_links.unlink')}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      />
      {unlinking === null ? null : (
        <ConfirmSheet
          title={`Unlink ${OIDC_PROVIDER_LABELS[unlinking]}?`}
          confirmLabel={unlink.isPending ? 'Unlinking…' : 'Unlink'}
          disabled={unlink.isPending}
          error={unlink.isError ? errorsFromApi(unlink.error)['_form'] : undefined}
          onConfirm={() => {
            unlink.mutate(unlinking, { onSuccess: close });
          }}
          onClose={close}
        >
          <p className={confirm['text']}>
            {t('linked_providers.you_will_no_longer_sign')} {OIDC_PROVIDER_LABELS[unlinking]}.{' '}
            {hasPassword === true
              ? 'Your password, and any other linked sign-in, keep working.'
              : 'Any other linked sign-in keeps working.'}
          </p>
        </ConfirmSheet>
      )}
    </Section>
  );
}
