// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Link, useLocation } from 'wouter';
import { useOrganization, useSwitchOrganization } from '../api/identity.ts';
import { TermsForm } from '../components/forms/TermsForm.tsx';
import { useOnline } from '../components/OfflineBanner.tsx';
import { useDocumentTitle } from '../hooks/use-document-title.ts';
import { t } from '../i18n/index.ts';
import { useOfflineState } from '../offline/state.ts';
import { AuthBrand } from '../pages/AuthBrand.tsx';
import styles from '../pages/LoginPage.module.css';
import { ORGANIZATION_HREF } from '../settings/sections.ts';
import { useManages, useSession } from './session.ts';
import { SignOutLink } from './SignOutLink.tsx';
import type { OrganizationTerms } from '../../shared/schemas/terms.ts';
import type { ReactNode } from 'react';

// Where the installation has terms of service, an organization that has never
// agreed to them is held here: the Worker refuses its every write (403
// `terms_required`), so the app would only look as if it worked. An owner or
// admin agrees for everybody; anyone else is told whom to ask.
//
// The gate shuts only on an answer that says so. While the organization is
// being read, when it cannot be, and with no connection, the app is drawn: the
// first two would flash this page at people who agreed long ago, and offline
// nobody can agree. The Organization page stays open to a manager, because
// whoever will not agree must still be able to take the data out and have the
// organization deleted.

interface TermsNeededProps {
  readonly terms: OrganizationTerms;
  readonly organizationName: string;
}

/** The ways on for somebody in more than one organization: this one's terms hold up no other. */
function OtherOrganizations() {
  const session = useSession().data;
  const switching = useSwitchOrganization();
  // Switching clears the offline copy, and with it anything still to be sent.
  const { queued, failed, conflicts } = useOfflineState();
  const waiting = queued + failed + conflicts;
  return (session?.organizations ?? [])
    .filter((organization) => organization.id !== session?.organizationId)
    .map((organization) => (
      <p key={organization.id} className={styles['foot']}>
        <button
          className={styles['link-button']}
          type="button"
          disabled={switching.isPending || waiting > 0}
          onClick={() => {
            switching.mutate({ organizationId: organization.id });
          }}
        >
          {t('terms_gate.go_to')} {organization.name}
        </button>
      </p>
    ));
}

function TermsNeeded({ terms, organizationName }: TermsNeededProps) {
  const manages = useManages();
  useDocumentTitle(t('terms.terms_of_service'));
  return (
    <main className={styles['page']}>
      <div className={styles['card']}>
        <AuthBrand />
        <h2 className={styles['subtitle']}>
          {manages ? t('terms_gate.accept_the_terms') : t('terms_gate.not_open_yet')}
        </h2>
        {manages ? (
          <>
            <p className={styles['who']}>{t('terms_gate.read_and_accept')}</p>
            <TermsForm terms={terms} organizationName={organizationName} />
            <p className={styles['decline']}>
              {t('terms_gate.if_you_do_not_agree')}{' '}
              <Link href={ORGANIZATION_HREF}>{t('terms_gate.organization_page')}</Link>
              {t('terms_gate.stop')}
            </p>
          </>
        ) : (
          <p className={styles['who']}>
            {t('terms_gate.an_owner_or_admin_of')} <strong>{organizationName}</strong>{' '}
            {t('terms_gate.has_to_accept')}
          </p>
        )}
        <OtherOrganizations />
        <SignOutLink />
      </div>
    </main>
  );
}

/** The app once its organization has agreed to the terms; the page that asks, until then. */
export function TermsGate({ children }: { readonly children: ReactNode }) {
  const online = useOnline();
  const manages = useManages();
  const [location] = useLocation();
  const organization = useOrganization().data?.organization;
  const terms = organization?.terms ?? null;
  if (
    organization === undefined ||
    terms?.state !== 'needed' ||
    !online ||
    (manages && location === ORGANIZATION_HREF)
  ) {
    return children;
  }
  return <TermsNeeded terms={terms} organizationName={organization.name} />;
}
