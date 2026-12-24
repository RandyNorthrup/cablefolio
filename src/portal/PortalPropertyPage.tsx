// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { addressText } from '../../shared/directions.ts';
import { checklistProgress } from '../../shared/schemas/checklist.ts';
import { PROPERTY_KIND_LABELS } from '../../shared/schemas/property.ts';
import { useChecklists } from '../api/checklists.ts';
import { useClientTree, useProperty } from '../api/hooks.ts';
import { AuditSnapshots } from '../components/AuditSnapshots.tsx';
import { PageHeader } from '../components/PageHeader.tsx';
import { Columns, PageLayout } from '../components/PageLayout.tsx';
import { ReportDownloads } from '../components/ReportLinks.tsx';
import { Section } from '../components/Section.tsx';
import { useDocumentTitle } from '../hooks/use-document-title.ts';
import { t } from '../i18n/index.ts';
import { QueryState } from '../pages/query-state.tsx';
import styles from './Portal.module.css';
import { PortalContacts, PortalList, PortalPhotoTimeline } from './PortalParts.tsx';
import { PortalRooms } from './PortalRooms.tsx';

// One property on the portal: what is installed, a line per room that opens to
// its racks, devices, and cable runs (PortalRooms); its checklists and every
// photo under it (its rooms' and devices' as well as its own); and beside them
// on a wide screen its contacts and the report. The rooms come from the
// client's tree, the same read the staff sidebar makes.

interface PortalPropertyPageProps {
  readonly clientId: string;
  readonly id: string;
}

export function PortalPropertyPage({ clientId, id }: PortalPropertyPageProps) {
  const property = useProperty(id);
  const tree = useClientTree(clientId);
  const checklists = useChecklists(id);
  useDocumentTitle(property.data?.property.name);
  return (
    <QueryState
      query={property}
      what="property"
      render={({ property: data }) => {
        const branch = tree.data?.properties.find((entry) => entry.property.id === data.id);
        return (
          <>
            <PageHeader
              back={{ href: '/', label: t('portal_property_page.all_properties') }}
              title={data.name}
              lead={[PROPERTY_KIND_LABELS[data.kind], addressText(data)]
                .filter((part) => part !== '')
                .join(' · ')}
            />
            <PageLayout
              noRail
              aside={
                <>
                  <Section title={t('contacts.contacts')}>
                    <PortalContacts nodeType="property" nodeId={data.id} />
                  </Section>
                  <Section title={t('report_links.report')}>
                    <div className={styles['links']}>
                      <ReportDownloads scope="property" id={data.id} />
                    </div>
                  </Section>
                  <AuditSnapshots propertyId={data.id} mode="portal" />
                </>
              }
            >
              <Columns
                first={<PortalRooms rooms={branch?.rooms} />}
                second={
                  <>
                    <Section title={t('checklists.checklists')}>
                      <QueryState
                        query={checklists}
                        what="checklists"
                        render={({ checklists: list }) => (
                          <PortalList
                            label={t('checklists.checklists')}
                            emptyText={t('portal_property_page.no_checklists_yet')}
                            entries={list.map((entry) => ({
                              id: entry.id,
                              href: `/checklists/${entry.id}`,
                              title: entry.name,
                              subtitle: entry.completedAt === null ? 'In progress' : 'Complete',
                              meta: checklistProgress(entry),
                            }))}
                          />
                        )}
                      />
                    </Section>
                    <Section title={t('photo_gallery.photos_2')}>
                      <PortalPhotoTimeline propertyId={data.id} />
                    </Section>
                  </>
                }
              />
            </PageLayout>
          </>
        );
      }}
    />
  );
}
