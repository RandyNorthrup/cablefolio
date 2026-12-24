// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { DEFAULT_ORGANIZATION_ID } from '../../shared/constants.ts';
import { useOrganization } from '../api/identity.ts';
import { useRevokeAllShareLinks } from '../api/share-links.ts';
import { sessionActor, useManages, useManagesOneClient, useSession } from '../auth/session.ts';
import { ConfirmSheet } from '../components/ConfirmSheet.tsx';
import { errorsFromApi } from '../components/form/validation.ts';
import { Icon } from '../components/Icon.tsx';
import {
  ClientDataSection,
  EncryptionKeySection,
  OrganizationDataSection,
  OrganizationDeletionSection,
  SupportGrantsSection,
} from '../components/OrganizationPlatformSections.tsx';
import { OrganizationPreferencesSection } from '../components/OrganizationPreferencesSection.tsx';
import { PageHeader } from '../components/PageHeader.tsx';
import { Columns } from '../components/PageLayout.tsx';
import { Section } from '../components/Section.tsx';
import { AccountCheck } from '../components/StatusMessage.tsx';
import { useDocumentTitle } from '../hooks/use-document-title.ts';
import { t } from '../i18n/index.ts';
import buttons from '../styles/buttons.module.css';
import confirm from '../styles/confirm.module.css';
import surfaces from '../styles/surfaces.module.css';

// Settings, Organization, for an owner or admin: what belongs to the whole
// organization rather than to one account. Its language and currency, taking
// everything out, its encryption key, closing every share link at once, and,
// where the installation is shared, support access and deletion. The
// installation's own organization grants nobody support access, since the
// people who would use it are the ones who run it.

/** Every live share link closed at once, for when one has gone astray. */
function ShareLinksSection() {
  const revoke = useRevokeAllShareLinks();
  const [confirming, setConfirming] = useState(false);
  const close = () => {
    setConfirming(false);
  };
  return (
    <Section title={t('share_links.share_links')}>
      <p className={surfaces['lead']}>{t('users_page.read_only_links_to_a')}</p>
      <button
        className={buttons['danger']}
        type="button"
        onClick={() => {
          setConfirming(true);
        }}
      >
        <Icon name="link" />
        {t('users_page.revoke_every_share_link')}
      </button>
      {confirming ? (
        <ConfirmSheet
          title={t('users_page.revoke_every_share_link_2')}
          confirmLabel={revoke.isPending ? 'Revoking…' : 'Revoke every share link'}
          disabled={revoke.isPending}
          error={revoke.isError ? errorsFromApi(revoke.error)['_form'] : undefined}
          onConfirm={() => {
            revoke.mutate(undefined, { onSuccess: close });
          }}
          onClose={close}
        >
          <p className={confirm['text']}>{t('users_page.every_read_only_link_to')}</p>
        </ConfirmSheet>
      ) : null}
    </Section>
  );
}

export function OrganizationPage() {
  useDocumentTitle('Organization');
  const session = useSession();
  const manages = useManages();
  const limited = useManagesOneClient();
  const organization = useOrganization(manages).data?.organization;
  if (limited) {
    return (
      <>
        <PageHeader
          title={t('organization_page.organization')}
          lead={t('organization_page.limited_to_one_client')}
        />
        <ClientDataSection />
      </>
    );
  }
  if (!manages) {
    return (
      <AccountCheck
        pending={session.isPending}
        refusal="Only the owner, or an admin not limited to one client, manages the organization."
      />
    );
  }
  return (
    <>
      <PageHeader
        title={t('organization_page.organization')}
        lead={t('organization_page.what_belongs_to_everyone')}
      />
      <Columns
        first={
          <>
            <OrganizationPreferencesSection />
            <EncryptionKeySection />
          </>
        }
        second={
          <>
            <OrganizationDataSection />
            <ShareLinksSection />
          </>
        }
      />
      {session.data?.organizationId === DEFAULT_ORGANIZATION_ID ? null : <SupportGrantsSection />}
      {organization === undefined ? null : (
        <OrganizationDeletionSection
          isOwner={sessionActor(session.data)?.role === 'owner'}
          organizationName={organization.name}
        />
      )}
    </>
  );
}
