// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { type ReactNode } from 'react';
import { Link } from 'wouter';
import { roomCapacities } from '../../shared/capacity.ts';
import { indexClient } from '../../shared/connections.ts';
import { addressText } from '../../shared/directions.ts';
import { roomFloorLabel } from '../../shared/floors.ts';
import { LABEL_PATH_SEPARATOR } from '../../shared/labels.ts';
import { propertyIcon } from '../../shared/place-icons.ts';
import { plural } from '../../shared/plural.ts';
import { canManageUsers } from '../../shared/roles.ts';
import { isArchived } from '../../shared/schemas/client.ts';
import {
  PROPERTY_ACCESS_FIELDS,
  PROPERTY_ACCESS_LABELS,
  PROPERTY_KIND_LABELS,
} from '../../shared/schemas/property.ts';
import { summarizeRooms } from '../../shared/summary.ts';
import { pinTargetsIn, roomChoicesIn, walkRooms } from '../../shared/tree.ts';
import { useNodeTags, useRelationships, useResponsible } from '../api/annotations.ts';
import { useCreateChecklist } from '../api/checklists.ts';
import {
  useClientTree,
  useConnections,
  useCreateRoom,
  useProperty,
  useUpdateProperty,
} from '../api/hooks.ts';
import { useNotes } from '../api/notes.ts';
import { useAddRecord } from '../api/records.ts';
import { useAddVlan } from '../api/vlans.ts';
import { useCreateWorkOrder } from '../api/work-orders.ts';
import { useMayWrite, useSession } from '../auth/session.ts';
import { ArchiveAction } from '../components/Archive.tsx';
import { Articles } from '../components/Articles.tsx';
import { Attachments } from '../components/Attachments.tsx';
import { AuditSnapshots } from '../components/AuditSnapshots.tsx';
import { Breadcrumb } from '../components/Breadcrumb.tsx';
import { Checklists } from '../components/Checklists.tsx';
import { Completeness } from '../components/Completeness.tsx';
import { ConfirmDelete } from '../components/ConfirmDelete.tsx';
import { Contacts } from '../components/Contacts.tsx';
import { Credentials } from '../components/Credentials.tsx';
import { DanteRoutes } from '../components/DanteRoutes.tsx';
import { DownloadAllFiles } from '../components/DownloadAllFiles.tsx';
import { EntityHeader } from '../components/EntityHeader.tsx';
import { ExpiringRecords } from '../components/ExpiringRecords.tsx';
import { NewChecklistForm } from '../components/forms/ChecklistForm.tsx';
import { findProperty } from '../components/forms/property-nodes.ts';
import { PropertyForm } from '../components/forms/PropertyForm.tsx';
import { RecordForm } from '../components/forms/RecordForm.tsx';
import { RoomForm } from '../components/forms/RoomForm.tsx';
import { WorkOrderForm } from '../components/forms/WorkOrderForm.tsx';
import { GuestPasses } from '../components/GuestPasses.tsx';
import { Icon } from '../components/Icon.tsx';
import { Inventory } from '../components/Inventory.tsx';
import { KeepOffline } from '../components/KeepOffline.tsx';
import { MoveNodeButton } from '../components/MoveNode.tsx';
import { NodeList, type NodeListEntry } from '../components/NodeList.tsx';
import { NodeNotices } from '../components/NodeNotices.tsx';
import { Columns, PageLayout } from '../components/PageLayout.tsx';
import { PhotoGallery } from '../components/PhotoGallery.tsx';
import { PlaceCard } from '../components/PlaceCard.tsx';
import { FloorPlan } from '../components/PlanView.tsx';
import { RecordAside } from '../components/RecordAside.tsx';
import { RecordNav, RecordPart, recordTitle } from '../components/RecordNav.tsx';
import { RecordHistory } from '../components/RecordParts.tsx';
import { ReportLinks } from '../components/ReportLinks.tsx';
import { Section } from '../components/Section.tsx';
import { ShareLinks } from '../components/ShareLinks.tsx';
import { WorkOrderTemplateForm } from '../components/starter/WorkOrderTemplateForm.tsx';
import { Summary } from '../components/Summary.tsx';
import { VlansSection } from '../components/Vlans.tsx';
import { WorkOrders } from '../components/WorkOrders.tsx';
import { useReportCurrentClient } from '../context/current-client.tsx';
import { useDocumentTitle } from '../hooks/use-document-title.ts';
import { t } from '../i18n/index.ts';
import { nodeHref, pathwaysHref, photoTimelineHref, type RecordSection } from '../navigation.ts';
import buttons from '../styles/buttons.module.css';
import { QueriesState, QueryState } from './query-state.tsx';
import type { CableDrop } from '../../shared/schemas/cable-drop.ts';
import type { Property } from '../../shared/schemas/property.ts';
import type { ClientTree, PropertyTree } from '../../shared/schemas/responses.ts';
import type { Fact } from '../components/Facts.tsx';

interface PropertyPageProps {
  readonly id: string;
  /** The part of the page to show; undefined for its overview. */
  readonly section?: RecordSection<'property'> | undefined;
}

/**
 * Start the overview's reads that need nothing but the property's own id, which
 * the address already carries. Its sections are drawn inside the property
 * query's answer, so until that answer landed nothing had even been asked for,
 * and a second and a half after the click every box said "Loading…" at once.
 * Calling the sections' own hooks here, beside that query, puts those requests
 * in flight on the first render; the sections read the same cache entries under the same keys,
 * so nothing is fetched twice.
 */
function OverviewReads({ id }: { readonly id: string }) {
  useNotes('property', id);
  useNodeTags('property', id);
  useResponsible('property', id);
  useRelationships('property', id);
  return null;
}

/**
 * The access facts that are set, as label/value rows; none when every one is
 * blank. They sit in the header's card beside the map with the type and the
 * address — where to go and how to get in, read together — rather than in a
 * section of their own further down.
 */
function accessFacts(property: Property): readonly Fact[] {
  // Each reads as a sentence, so each takes the room of two facts.
  return PROPERTY_ACCESS_FIELDS.filter((key) => property[key] !== '').map((key) => ({
    label: PROPERTY_ACCESS_LABELS[key],
    value: property[key],
    wide: true,
  }));
}

/** The property's cable runs, for the connection lines the plan draws between pinned devices. */
function dropsIn(property: PropertyTree): readonly CableDrop[] {
  const drops: CableDrop[] = [];
  walkRooms(property.rooms, '', (room) => {
    drops.push(...room.drops);
  });
  return drops;
}

/**
 * Every room of the property as a row — a sub-room after the room it is in,
 * named with it — with how much each holds.
 */
function roomEntries(property: PropertyTree): readonly NodeListEntry[] {
  const entries: NodeListEntry[] = [];
  walkRooms(property.rooms, property.property.id, (room, { path }) => {
    const devices =
      room.items.length + room.racks.reduce((sum, rack) => sum + rack.items.length, 0);
    entries.push({
      id: room.room.id,
      href: nodeHref('room', room.room.id),
      title: room.room.name,
      icon: room.room.spaceType === 'external' ? 'external' : 'door',
      facts: [
        { label: t('property_page.in'), value: path.slice(0, -1).join(LABEL_PATH_SEPARATOR) },
        {
          label: t('property_page.floor'),
          value: roomFloorLabel(room.room, property.floors ?? []),
        },
        { label: t('property_page.racks'), value: String(room.racks.length), numeric: true },
        { label: t('property_page.devices'), value: String(devices), numeric: true },
        {
          label: t('property_page.cable_runs'),
          value: String(room.drops.length),
          numeric: true,
        },
      ],
      subtitle: [
        path.slice(0, -1).join(LABEL_PATH_SEPARATOR),
        plural(room.racks.length, 'rack', 'racks'),
        plural(devices, 'device', 'devices'),
      ]
        .filter((part) => part !== '')
        .join(' · '),
    });
  });
  return entries;
}

export function PropertyPage({ id, section }: PropertyPageProps) {
  const property = useProperty(id);
  const session = useSession();
  // Share links are a manager's tool; the Worker refuses the routes for a
  // `user` account, and hiding the section keeps the page honest about it.
  const manages =
    session.data?.authenticated === true && canManageUsers(session.data.role ?? 'user');
  const mayWrite = useMayWrite();
  const clientId = property.data?.path[0]?.id ?? null;
  useReportCurrentClient(clientId);
  const addRecord = useAddRecord(clientId ?? '', id);
  useDocumentTitle(recordTitle('property', property.data?.property.name, section));
  const tree = useClientTree(clientId);
  const links = useConnections(clientId);
  const update = useUpdateProperty(id);
  const createRoom = useCreateRoom({ propertyId: id });
  const createChecklist = useCreateChecklist(id);
  const createWorkOrder = useCreateWorkOrder(id);
  // A VLAN added here is this property's own, under its client.
  const addVlan = useAddVlan(clientId ?? '', id);

  return (
    <>
      {section === undefined ? <OverviewReads id={id} /> : null}
      <QueryState
        query={property}
        what="property"
        render={({ property: data, rooms, path, access }) => {
          const branch =
            tree.data === undefined
              ? undefined
              : (findProperty(tree.data, id) ?? { property: data, rooms: [] });
          const connections = links.data?.connections ?? [];
          /** A part read off the client's whole tree: its place is held until that arrives. */
          const fromTree = (
            title: string,
            draw: (property: PropertyTree, client: ClientTree) => ReactNode,
          ): ReactNode =>
            branch === undefined || tree.data === undefined ? (
              <Section title={title}>
                <QueriesState queries={[tree]} what="property map" render={() => null} />
              </Section>
            ) : (
              draw(branch, tree.data)
            );
          const parts: Readonly<Record<RecordSection<'property'>, () => ReactNode>> = {
            devices: () =>
              fromTree(t('inventory.inventory'), (property, client) => (
                <Inventory
                  propertyId={data.id}
                  property={property}
                  tree={client}
                  connections={connections}
                />
              )),
            plan: () =>
              fromTree(t('property_page.floor_plan'), (property, client) => {
                // The client's index, for the plan's color modes and for the
                // hover card its markers and run lines show.
                const index = indexClient(client);
                return (
                  <Section title={t('property_page.floor_plan')}>
                    <FloorPlan
                      nodeType="property"
                      nodeId={data.id}
                      targets={pinTargetsIn(property.rooms)}
                      rooms={roomChoicesIn(property.rooms)}
                      connections={connections}
                      drops={dropsIn(property)}
                      capacities={roomCapacities(property.rooms, index, connections)}
                      index={index}
                    />
                  </Section>
                );
              }),
            network: () => (
              <>
                <VlansSection clientId={data.clientId} propertyId={data.id} mutation={addVlan} />
                <Section title={t('dante.audio_routing')}>
                  <DanteRoutes propertyId={data.id} propertyName={data.name} />
                </Section>
              </>
            ),
            work: () => (
              <Columns
                first={
                  <Section
                    title={t('work_orders.work_orders')}
                    addLabel={t('property_page.add_work_order')}
                    addForm={(close) => (
                      <WorkOrderForm
                        mutation={createWorkOrder}
                        submitLabel={t('property_page.add_work_order')}
                        onSaved={close}
                        onCancel={close}
                      />
                    )}
                    // A planned job from the template gallery.
                    extra={{
                      label: 'New from template',
                      form: (close) => (
                        <WorkOrderTemplateForm
                          propertyId={data.id}
                          rooms={branch === undefined ? undefined : roomChoicesIn(branch.rooms)}
                          onDone={close}
                        />
                      ),
                    }}
                  >
                    <WorkOrders propertyId={data.id} />
                  </Section>
                }
                second={
                  <Section
                    title={t('checklists.checklists')}
                    addLabel={t('property_page.add_checklist')}
                    // Starting a checklist is a field seat's capture.
                    addWrite={{ method: 'POST', path: `/api/properties/${data.id}/checklists` }}
                    addForm={(close) => (
                      <NewChecklistForm
                        mutation={createChecklist}
                        submitLabel={t('property_page.add_checklist')}
                        onSaved={close}
                        onCancel={close}
                      />
                    )}
                  >
                    <Checklists propertyId={data.id} />
                  </Section>
                }
              />
            ),
            files: () => (
              <Columns
                first={
                  <>
                    <Section title={t('client_page.docs')}>
                      <Articles nodeType="property" nodeId={data.id} />
                    </Section>
                    <Section
                      title={t('expiring_records.records')}
                      addLabel={t('client_page.add_record')}
                      addForm={(close) => (
                        <RecordForm
                          defaultKind="other"
                          mutation={addRecord}
                          submitLabel={t('client_page.add_record')}
                          onSaved={close}
                          onCancel={close}
                        />
                      )}
                    >
                      <ExpiringRecords clientId={data.clientId} propertyId={id} />
                    </Section>
                  </>
                }
                second={
                  <>
                    <Section
                      title={t('photo_gallery.photos_2')}
                      actions={
                        <Link
                          className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
                          href={photoTimelineHref(data.id)}
                        >
                          <Icon name="camera" />
                          <span>{t('property_page.photo_timeline')}</span>
                        </Link>
                      }
                    >
                      <PhotoGallery nodeType="property" nodeId={data.id} />
                    </Section>
                    <Section
                      title={t('attachments.files_2')}
                      actions={<DownloadAllFiles propertyId={data.id} />}
                    >
                      <Attachments nodeType="property" nodeId={data.id} />
                    </Section>
                  </>
                }
              />
            ),
            reports: () => (
              <Columns
                first={
                  <>
                    <ReportLinks scope="property" id={data.id} />
                    <AuditSnapshots propertyId={data.id} mode="staff" />
                  </>
                }
                second={
                  manages ? (
                    <>
                      <ShareLinks propertyId={data.id} />
                      <GuestPasses propertyId={data.id} />
                    </>
                  ) : null
                }
              />
            ),
            history: () => <RecordHistory type="property" id={data.id} />,
          };
          return (
            <>
              <Breadcrumb path={path} />
              <NodeNotices key={id} type="property" id={id} path={path} />
              <EntityHeader
                node={{ type: 'property', id: data.id }}
                kind="Property"
                icon={propertyIcon(data.kind)}
                name={data.name}
                identifier={data.identifier}
                path={path}
                nav={<RecordNav type="property" id={data.id} section={section} />}
                summary={
                  section === undefined
                    ? [
                        { label: 'Type', value: PROPERTY_KIND_LABELS[data.kind] },
                        { label: 'Address', value: addressText(data), wide: true },
                        ...accessFacts(data),
                      ]
                    : undefined
                }
                aside={
                  section !== undefined || addressText(data) === '' ? undefined : (
                    <PlaceCard property={data} />
                  )
                }
                editForm={(close) => (
                  <PropertyForm
                    initial={{
                      name: data.name,
                      identifier: data.identifier,
                      kind: data.kind,
                      addressLine1: data.addressLine1,
                      addressLine2: data.addressLine2,
                      city: data.city,
                      region: data.region,
                      postalCode: data.postalCode,
                      parking: data.parking,
                      entry: data.entry,
                      hours: data.hours,
                    }}
                    mutation={update}
                    submitLabel={t('property_page.save_property')}
                    onSaved={close}
                    onCancel={close}
                  />
                )}
                actions={
                  <>
                    <Link
                      className={buttons['secondary']}
                      href={`/clients/${data.clientId}/topology?property=${data.id}`}
                    >
                      <Icon name="grid" />
                      <span>{t('client_page.topology_map')}</span>
                    </Link>
                    <KeepOffline propertyIds={[data.id]} />
                  </>
                }
                more={
                  <>
                    <Link className={buttons['secondary']} href={`/properties/${data.id}/labels`}>
                      <Icon name="panel" />
                      <span>{t('property_page.labels')}</span>
                    </Link>
                    <Link
                      className={buttons['secondary']}
                      href={`/properties/${data.id}/rack-audit`}
                    >
                      <Icon name="file-text" />
                      <span>{t('property_page.four_rack_audit_print')}</span>
                    </Link>
                    <Link className={buttons['secondary']} href={`/properties/${data.id}/audit`}>
                      <Icon name="eye" />
                      <span>{t('audit_page.audit_walk')}</span>
                    </Link>
                    <Link className={buttons['secondary']} href={pathwaysHref(data.id)}>
                      <Icon name="layers" />
                      <span>{t('drop_page.pathways')}</span>
                    </Link>
                    {/* Importing writes what it maps, which a field seat does not. */}
                    {mayWrite({ method: 'POST', path: `/api/properties/${data.id}/import` }) ? (
                      <Link className={buttons['secondary']} href={`/properties/${data.id}/import`}>
                        <Icon name="upload" />
                        <span>{t('migration_import_page.import')}</span>
                      </Link>
                    ) : null}
                    <Link className={buttons['secondary']} href={photoTimelineHref(data.id)}>
                      <Icon name="camera" />
                      <span>{t('property_page.photo_timeline')}</span>
                    </Link>
                    <MoveNodeButton
                      kind="property"
                      id={data.id}
                      name={data.name}
                      parentId={data.clientId}
                    />
                    <ArchiveAction
                      type="property"
                      id={data.id}
                      name={data.name}
                      archived={isArchived(data)}
                    />
                    <ConfirmDelete
                      type="properties"
                      id={data.id}
                      name={data.name}
                      afterHref={nodeHref('client', data.clientId)}
                    />
                  </>
                }
              />
              <RecordPart
                section={section}
                parts={parts}
                overview={
                  <PageLayout
                    aside={
                      <>
                        <Section title={t('property_page.documentation')}>
                          <Completeness propertyId={data.id} />
                        </Section>
                        <RecordAside type="property" id={id} />
                      </>
                    }
                  >
                    <Summary
                      summary={branch === undefined ? undefined : summarizeRooms(branch.rooms)}
                      pending={tree.isPending}
                    />
                    <Section
                      title={t('property_page.rooms')}
                      addLabel={t('property_page.add_room')}
                      addForm={(close) => (
                        <RoomForm
                          propertyId={id}
                          mutation={createRoom}
                          submitLabel={t('property_page.add_room')}
                          onSaved={close}
                          onCancel={close}
                        />
                      )}
                    >
                      <NodeList
                        label={t('property_page.rooms')}
                        nameLabel={t('property_page.room')}
                        emptyIcon="door"
                        emptyText={t('property_page.no_rooms_yet')}
                        entries={
                          branch === undefined
                            ? rooms.map((room) => ({
                                id: room.id,
                                href: nodeHref('room', room.id),
                                title: room.name,
                                icon: 'door' as const,
                              }))
                            : roomEntries(branch)
                        }
                      />
                    </Section>
                    <Section title={t('contacts.contacts')}>
                      <Contacts nodeType="property" nodeId={data.id} />
                    </Section>
                    <Credentials propertyId={data.id} status={access} />
                  </PageLayout>
                }
              />
            </>
          );
        }}
      />
    </>
  );
}
