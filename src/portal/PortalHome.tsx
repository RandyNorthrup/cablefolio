// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { addressText } from '../../shared/directions.ts';
import { PROPERTY_KIND_LABELS } from '../../shared/schemas/property.ts';
import { useClient } from '../api/hooks.ts';
import { useRaiseServiceRequest } from '../api/service-requests.ts';
import { ServiceRequestForm } from '../components/forms/ServiceRequestForm.tsx';
import { PageHeader } from '../components/PageHeader.tsx';
import { Abreast, PageLayout } from '../components/PageLayout.tsx';
import { ReportDownloads } from '../components/ReportLinks.tsx';
import { Section } from '../components/Section.tsx';
import { ServiceRequests } from '../components/ServiceRequests.tsx';
import { useDocumentTitle } from '../hooks/use-document-title.ts';
import { t } from '../i18n/index.ts';
import { QueryState } from '../pages/query-state.tsx';
import styles from './Portal.module.css';
import { PortalCredentialRequests } from './PortalCredentialRequests.tsx';
import { PortalContacts, PortalList, PortalPhotos } from './PortalParts.tsx';

// The portal's front page: the client's properties, the client's service
// requests with the team's answers and a form to raise one, and any logins the
// team has asked for; beside them on a wide screen, as on a staff node page
// (PageLayout), the people the team has on file, the report in its three forms,
// and the client's own photos.

interface PortalHomeProps {
  readonly clientId: string;
}

export function PortalHome({ clientId }: PortalHomeProps) {
  const client = useClient(clientId);
  const raise = useRaiseServiceRequest(clientId);
  useDocumentTitle(client.data?.client.name);
  return (
    <QueryState
      query={client}
      what="client"
      render={({ client: data, properties }) => (
        <>
          <PageHeader title={data.name} lead={t('portal_home.your_properties_as_the_team')} />
          <PageLayout
            noRail
            aside={
              <>
                <Section title={t('contacts.contacts')}>
                  <PortalContacts nodeType="client" nodeId={data.id} />
                </Section>
                <Section title={t('report_links.report')}>
                  <p className={styles['muted']}>
                    {t('portal_home.everything_recorded_under_your_account')}
                  </p>
                  <div className={styles['links']}>
                    <ReportDownloads scope="client" id={data.id} />
                  </div>
                </Section>
                <Section title={t('photo_gallery.photos_2')}>
                  <PortalPhotos nodeType="client" nodeId={data.id} />
                </Section>
              </>
            }
          >
            <Abreast>
              <Section title={t('client_page.properties')} count={properties.length}>
                <PortalList
                  label={t('client_page.properties')}
                  emptyText={t('portal_home.nothing_recorded_yet')}
                  entries={properties.map((property) => ({
                    id: property.id,
                    href: `/properties/${property.id}`,
                    title: property.name,
                    subtitle: [PROPERTY_KIND_LABELS[property.kind], addressText(property)]
                      .filter((part) => part !== '')
                      .join(' · '),
                  }))}
                />
              </Section>
              <Section
                title={t('service_requests.service_requests')}
                addLabel={t('portal_home.raise_a_request')}
                addForm={(close) => (
                  <ServiceRequestForm
                    properties={properties}
                    mutation={raise}
                    submitLabel={t('portal_home.raise_a_request')}
                    onSaved={close}
                    onCancel={close}
                  />
                )}
              >
                <ServiceRequests clientId={data.id} answers={false} />
              </Section>
            </Abreast>
            <PortalCredentialRequests clientId={data.id} />
          </PageLayout>
        </>
      )}
    />
  );
}
