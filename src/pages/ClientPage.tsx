// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { type ReactNode, useState } from 'react';
import { Link } from 'wouter';
import { clientIcon, propertyIcon } from '../../shared/place-icons.ts';
import { plural } from '../../shared/plural.ts';
import { isArchived } from '../../shared/schemas/client.ts';
import { PROPERTY_KIND_LABELS } from '../../shared/schemas/property.ts';
import { ARCHIVED_MARK } from '../../shared/status-marks.ts';
import { summarizeProperties, summarizeRooms } from '../../shared/summary.ts';
import { useAddCircuit } from '../api/circuits.ts';
import { useClient, useClientTree, useCreateProperty, useUpdateClient } from '../api/hooks.ts';
import { useAddRecord } from '../api/records.ts';
import { useRaiseServiceRequest } from '../api/service-requests.ts';
import { useAddClientVlan, useClientVlans } from '../api/vlans.ts';
import { useAddWlan } from '../api/wlans.ts';
import { useMayWrite } from '../auth/session.ts';
import { ArchiveAction, ShowArchived } from '../components/Archive.tsx';
import { ArchivedPhotos } from '../components/ArchivedPhotos.tsx';
import { Articles } from '../components/Articles.tsx';
import { Attachments } from '../components/Attachments.tsx';
import { Breadcrumb } from '../components/Breadcrumb.tsx';
import { Circuits, TelecomAuditDownload } from '../components/Circuits.tsx';
import { ConfirmDelete } from '../components/ConfirmDelete.tsx';
import { Contacts } from '../components/Contacts.tsx';
import { EntityHeader } from '../components/EntityHeader.tsx';
import { ExpiringRecords } from '../components/ExpiringRecords.tsx';
import { CircuitForm } from '../components/forms/CircuitForm.tsx';
import { ClientForm } from '../components/forms/ClientForm.tsx';
import { PropertyForm } from '../components/forms/PropertyForm.tsx';
import { RecordForm } from '../components/forms/RecordForm.tsx';
import { ServiceRequestForm } from '../components/forms/ServiceRequestForm.tsx';
import { WlanForm } from '../components/forms/WlanForm.tsx';
import { Icon } from '../components/Icon.tsx';
import { KeepOffline } from '../components/KeepOffline.tsx';
import { LocationCards } from '../components/LocationCards.tsx';
import { NodeList } from '../components/NodeList.tsx';
import { NodeNotices } from '../components/NodeNotices.tsx';
import { Columns, PageLayout } from '../components/PageLayout.tsx';
import { PhotoGallery } from '../components/PhotoGallery.tsx';
import { LockedAction, PlanLimitNote, usePlanLimit } from '../components/PlanFeature.tsx';
import { RecordAside } from '../components/RecordAside.tsx';
import { RecordNav, RecordPart, recordTitle } from '../components/RecordNav.tsx';
import { RecordHistory } from '../components/RecordParts.tsx';
import { ReportLinks } from '../components/ReportLinks.tsx';
import { Section } from '../components/Section.tsx';
import { SegmentedControl } from '../components/SegmentedControl.tsx';
import { ServiceRequests } from '../components/ServiceRequests.tsx';
import { PropertyTemplateForm } from '../components/starter/PropertyTemplateForm.tsx';
import { Summary } from '../components/Summary.tsx';
import { Vault } from '../components/Vault.tsx';
import { VlansSection } from '../components/Vlans.tsx';
import { Wlans } from '../components/Wlans.tsx';
import { useReportCurrentClient } from '../context/current-client.tsx';
import { useDocumentTitle } from '../hooks/use-document-title.ts';
import { t } from '../i18n/index.ts';
import { nodeHref, type RecordSection } from '../navigation.ts';
import buttons from '../styles/buttons.module.css';
import { QueryState } from './query-state.tsx';

interface ClientPageProps {
  readonly id: string;
  /** The part of the page to show; undefined for its overview. */
  readonly section?: RecordSection<'client'> | undefined;
}

function addressOf(property: { addressLine1: string; city: string; region: string }): string {
  return [property.addressLine1, property.city, property.region]
    .filter((part) => part !== '')
    .join(', ');
}

export function ClientPage({ id, section }: ClientPageProps) {
  const client = useClient(id);
  useReportCurrentClient(client.data?.client.id ?? null);
  useDocumentTitle(recordTitle('client', client.data?.client.name, section));
  const tree = useClientTree(client.data?.client.id ?? null);
  const update = useUpdateClient(id);
  const createProperty = useCreateProperty(id);
  const propertyCap = usePlanLimit('properties');
  // The cap's lock stands where Add property would, so it is drawn only for an
  // account that may add one (not a field seat).
  const mayWrite = useMayWrite();
  const addsProperty = mayWrite({ method: 'POST', path: `/api/clients/${id}/properties` });
  const addRecord = useAddRecord(id);
  const addVlan = useAddClientVlan(id);
  const addWlan = useAddWlan(id);
  const addCircuit = useAddCircuit(id);
  // The client's VLANs, offered as what a WLAN lands on.
  const clientVlans = useClientVlans(id);
  const raiseRequest = useRaiseServiceRequest(id);
  const [listMode, setListMode] = useState('list');
  // Archived properties stay out of the list until asked for.
  const [showArchived, setShowArchived] = useState(false);
  // The way the properties are seen, on the list's own toolbar.
  const viewPicker = (
    <>
      <SegmentedControl
        label={t('client_page.property_view')}
        value={listMode}
        onChange={setListMode}
        options={[
          { value: 'list', label: 'List', icon: 'list' },
          { value: 'cards', label: 'Cards', icon: 'grid' },
        ]}
      />
      <ShowArchived pressed={showArchived} onChange={setShowArchived} />
    </>
  );

  return (
    <QueryState
      query={client}
      what="client"
      render={({ client: data, properties: every, path }) => {
        const properties = showArchived ? every : every.filter((property) => !isArchived(property));
        const nothingListed =
          every.length > properties.length
            ? 'Every property is archived — turn on Show archived to see them.'
            : 'No properties yet — add the first site for this client.';
        const parts: Readonly<Record<RecordSection<'client'>, () => ReactNode>> = {
          network: () => (
            <>
              <VlansSection
                clientId={data.id}
                propertyNames={new Map(every.map((property) => [property.id, property.name]))}
                mutation={addVlan}
              />
              <Section
                title={t('wlans.wlans')}
                addLabel={t('client_page.add_wlan')}
                addForm={(close) => (
                  <WlanForm
                    vlans={clientVlans.data?.vlans}
                    mutation={addWlan}
                    submitLabel={t('client_page.add_wlan')}
                    onSaved={close}
                    onCancel={close}
                  />
                )}
              >
                <Wlans clientId={data.id} />
              </Section>
              <Section
                title={t('circuits.circuits')}
                actions={<TelecomAuditDownload clientId={data.id} clientName={data.name} />}
                addLabel={t('client_page.add_circuit')}
                addForm={(close) => (
                  <CircuitForm
                    mutation={addCircuit}
                    submitLabel={t('client_page.add_circuit')}
                    onSaved={close}
                    onCancel={close}
                  />
                )}
              >
                <Circuits clientId={data.id} />
              </Section>
            </>
          ),
          credentials: () => <Vault clientId={data.id} />,
          files: () => (
            <Columns
              first={
                <>
                  <Section title={t('client_page.docs')}>
                    <Articles nodeType="client" nodeId={data.id} />
                  </Section>
                  <Section
                    title={t('expiring_records.records')}
                    addLabel={t('client_page.add_record')}
                    addForm={(close) => (
                      <RecordForm
                        mutation={addRecord}
                        submitLabel={t('client_page.add_record')}
                        onSaved={close}
                        onCancel={close}
                      />
                    )}
                  >
                    <ExpiringRecords clientId={data.id} />
                  </Section>
                </>
              }
              second={
                <>
                  <Section title={t('photo_gallery.photos_2')}>
                    <PhotoGallery nodeType="client" nodeId={data.id} />
                    <ArchivedPhotos clientId={data.id} />
                  </Section>
                  <Section title={t('attachments.files_2')}>
                    <Attachments nodeType="client" nodeId={data.id} />
                  </Section>
                </>
              }
            />
          ),
          requests: () => (
            <Section
              title={t('service_requests.service_requests')}
              addLabel={t('client_page.add_request')}
              addForm={(close) => (
                <ServiceRequestForm
                  properties={properties}
                  mutation={raiseRequest}
                  submitLabel={t('client_page.add_request')}
                  onSaved={close}
                  onCancel={close}
                />
              )}
            >
              <ServiceRequests clientId={data.id} answers />
            </Section>
          ),
          reports: () => <ReportLinks scope="client" id={data.id} />,
          history: () => <RecordHistory type="client" id={data.id} />,
        };
        return (
          <>
            <Breadcrumb path={path} />
            <NodeNotices key={data.id} type="client" id={data.id} path={path} />
            <EntityHeader
              node={{ type: 'client', id: data.id }}
              kind="Client"
              icon={clientIcon(every.map((property) => property.kind))}
              name={data.name}
              identifier={data.identifier}
              path={path}
              nav={<RecordNav type="client" id={data.id} section={section} />}
              editForm={(close) => (
                <ClientForm
                  initial={{ name: data.name, identifier: data.identifier }}
                  mutation={update}
                  submitLabel={t('client_page.save_client')}
                  onSaved={close}
                  onCancel={close}
                />
              )}
              actions={
                <>
                  <Link className={buttons['secondary']} href={`/clients/${data.id}/topology`}>
                    <Icon name="grid" />
                    <span>{t('client_page.topology_map')}</span>
                  </Link>
                  <KeepOffline propertyIds={properties.map((entry) => entry.id)} />
                </>
              }
              more={
                <>
                  <ArchiveAction
                    type="client"
                    id={data.id}
                    name={data.name}
                    archived={isArchived(data)}
                  />
                  <ConfirmDelete type="clients" id={data.id} name={data.name} afterHref="/" />
                </>
              }
            />
            <RecordPart
              section={section}
              parts={parts}
              overview={
                <PageLayout aside={<RecordAside type="client" id={id} />}>
                  <Summary
                    summary={
                      tree.data === undefined
                        ? undefined
                        : summarizeProperties(tree.data.properties)
                    }
                    pending={tree.isPending}
                  />
                  <Section
                    title={t('client_page.properties')}
                    count={properties.length}
                    addLabel={propertyCap.reached ? undefined : 'Add property'}
                    addForm={
                      propertyCap.reached
                        ? undefined
                        : (close) => (
                            <PropertyForm
                              mutation={createProperty}
                              submitLabel={t('client_page.add_property')}
                              onSaved={close}
                              onCancel={close}
                            />
                          )
                    }
                    actions={
                      propertyCap.reached && addsProperty ? (
                        <LockedAction
                          label={t('client_page.add_property')}
                          reason={propertyCap.sentence}
                        />
                      ) : undefined
                    }
                    // A whole site from the template gallery; a property all the
                    // same, so the plan's cap holds it too.
                    extra={
                      propertyCap.reached
                        ? undefined
                        : {
                            label: 'New from template',
                            form: (close) => <PropertyTemplateForm clientId={id} onDone={close} />,
                          }
                    }
                  >
                    {/* The plan's cap on properties (the Free plan's three). */}
                    <PlanLimitNote limit="properties" />
                    {listMode === 'cards' ? (
                      <LocationCards
                        type="property"
                        ids={properties.map((entry) => entry.id)}
                        tools={viewPicker}
                        emptyText={nothingListed}
                      />
                    ) : (
                      <NodeList
                        label={t('client_page.properties')}
                        nameLabel="Property"
                        tools={every.length === 0 ? undefined : viewPicker}
                        emptyIcon="map-pin"
                        emptyText={nothingListed}
                        entries={properties.map((property) => {
                          const branch = tree.data?.properties.find(
                            (entry) => entry.property.id === property.id,
                          );
                          const figures =
                            branch === undefined ? undefined : summarizeRooms(branch.rooms);
                          return {
                            id: property.id,
                            href: nodeHref('property', property.id),
                            title: property.name,
                            subtitle: [PROPERTY_KIND_LABELS[property.kind], addressOf(property)]
                              .filter((part) => part !== '')
                              .join(' · '),
                            icon: propertyIcon(property.kind),
                            mark: isArchived(property) ? ARCHIVED_MARK : null,
                            facts: [
                              { label: 'Type', value: PROPERTY_KIND_LABELS[property.kind] },
                              { label: 'Address', value: addressOf(property) },
                              {
                                label: 'Rooms',
                                value: figures === undefined ? '' : String(figures.rooms),
                                numeric: true,
                              },
                              {
                                label: 'Devices',
                                value: figures === undefined ? '' : String(figures.items),
                                numeric: true,
                              },
                            ],
                            meta:
                              figures === undefined
                                ? undefined
                                : `${plural(figures.rooms, 'room', 'rooms')} · ${plural(figures.items, 'device', 'devices')}`,
                          };
                        })}
                      />
                    )}
                  </Section>
                  <Section title={t('contacts.contacts')}>
                    <Contacts nodeType="client" nodeId={data.id} />
                  </Section>
                </PageLayout>
              }
            />
          </>
        );
      }}
    />
  );
}
