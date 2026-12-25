// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { formatDay } from '../../shared/date-format.ts';
import { useOrganization } from '../api/identity.ts';
import { useManages, useSession } from '../auth/session.ts';
import { TermsForm } from '../components/forms/TermsForm.tsx';
import { PageHeader } from '../components/PageHeader.tsx';
import { Section } from '../components/Section.tsx';
import { AccountCheck } from '../components/StatusMessage.tsx';
import { TermsLink } from '../components/TermsLink.tsx';
import { useDocumentTitle } from '../hooks/use-document-title.ts';
import { t } from '../i18n/index.ts';
import surfaces from '../styles/surfaces.module.css';
import { NotFoundPage } from './NotFoundPage.tsx';
import { QueryState } from './query-state.tsx';
import type { OrganizationTerms } from '../../shared/schemas/terms.ts';

// The service's terms for an organization that is already at work: where the
// banner about a later version sends an owner or admin (PlanBanner.tsx), with
// the form that agrees to it, and afterwards which version was agreed to and
// when. An organization that has agreed to none is held at the same form before
// it gets this far (auth/TermsGate.tsx), and where there are no terms there is
// no such page.

/** The version agreed to, once it is the one in force: nothing left to do but read it. */
function TermsAccepted({ terms }: { readonly terms: OrganizationTerms }) {
  return (
    <Section title={t('terms_page.accepted_title')}>
      <p className={surfaces['lead']} role="status">
        {t('terms_page.accepted', {
          version: formatDay(terms.version),
          day: formatDay(terms.acceptedAt ?? terms.version),
        })}
      </p>
      <ul>
        <li>
          <TermsLink terms={terms} page="terms" />
        </li>
        <li>
          <TermsLink terms={terms} page="dpa" />
        </li>
        <li>
          <TermsLink terms={terms} page="privacy" />
        </li>
      </ul>
    </Section>
  );
}

export function TermsPage() {
  useDocumentTitle('Terms of service');
  const session = useSession();
  const manages = useManages();
  const query = useOrganization(manages);
  if (!manages) {
    return (
      <AccountCheck
        pending={session.isPending}
        refusal="Only the owner, or an admin not limited to one client, accepts the terms."
      />
    );
  }
  return (
    <QueryState
      query={query}
      what="organization"
      render={({ organization: { name, terms } }) =>
        terms === null ? (
          <NotFoundPage />
        ) : (
          <>
            <PageHeader
              title={t('terms.terms_of_service')}
              lead={t('terms_page.agreed_once_for_everybody')}
            />
            {terms.state === 'accepted' ? (
              <TermsAccepted terms={terms} />
            ) : (
              <Section title={t('terms_page.accept_title', { version: formatDay(terms.version) })}>
                <TermsForm terms={terms} organizationName={name} />
              </Section>
            )}
          </>
        )
      }
    />
  );
}
