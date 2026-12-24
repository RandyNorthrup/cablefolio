// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useMemo, useState } from 'react';
import { Link } from 'wouter';
import { CABLE_TYPE_LABELS } from '../../shared/cable.ts';
import { indexClient } from '../../shared/connections.ts';
import { roomFloorLabel } from '../../shared/floors.ts';
import { itemNamesIn } from '../../shared/item-names.ts';
import { ITEM_TYPE_DEFINITIONS } from '../../shared/item-types.ts';
import { rackLayout } from '../../shared/rack-layout.ts';
import { rackDimensions } from '../../shared/schemas/rack.ts';
import { summarizeRooms } from '../../shared/summary.ts';
import { findRoomTree, pinTargetsIn } from '../../shared/tree.ts';
import {
  useClientTree,
  useConnections,
  useCreateDrop,
  useCreateDropBatch,
  useCreateItem,
  useCreateRack,
  useCreateRoom,
  useRoom,
  useUpdateRoom,
} from '../api/hooks.ts';
import { usePresetOptions, usePresetPictures } from '../api/item-presets.ts';
import { useMakeOptions } from '../api/makes.ts';
import { useVlans } from '../api/vlans.ts';
import { useWlans } from '../api/wlans.ts';
import { useMayWrite } from '../auth/session.ts';
import { Breadcrumb } from '../components/Breadcrumb.tsx';
import { ConfirmDelete } from '../components/ConfirmDelete.tsx';
import { deviceEntry } from '../components/device-entry.ts';
import { DuplicateButton } from '../components/DuplicateButton.tsx';
import { EntityHeader } from '../components/EntityHeader.tsx';
import { DropBatchForm } from '../components/forms/DropBatchForm.tsx';
import { DropForm } from '../components/forms/DropForm.tsx';
import { ItemForm } from '../components/forms/ItemForm.tsx';
import {
  dropFormOptions,
  findProperty,
  propertyItems,
} from '../components/forms/property-nodes.ts';
import { RackForm } from '../components/forms/RackForm.tsx';
import { RoomForm } from '../components/forms/RoomForm.tsx';
import { Icon } from '../components/Icon.tsx';
import { lastVerifiedFact } from '../components/last-verified.ts';
import { MoveNodeButton } from '../components/MoveNode.tsx';
import { NodeList } from '../components/NodeList.tsx';
import { NodeNotices } from '../components/NodeNotices.tsx';
import { Abreast, PageLayout } from '../components/PageLayout.tsx';
import { FloorPlan } from '../components/PlanView.tsx';
import { RackRow } from '../components/RackRow.tsx';
import { RecordAside } from '../components/RecordAside.tsx';
import { RecordNav, RecordPart, recordTitle } from '../components/RecordNav.tsx';
import { RecordFiles, RecordHistory } from '../components/RecordParts.tsx';
import { Section } from '../components/Section.tsx';
import { SegmentedControl } from '../components/SegmentedControl.tsx';
import { Summary } from '../components/Summary.tsx';
import { useReportCurrentClient } from '../context/current-client.tsx';
import { useDocumentTitle } from '../hooks/use-document-title.ts';
import { t } from '../i18n/index.ts';
import { nodeHref, parentEntry, type RecordSection } from '../navigation.ts';
import { WriteNfcTag } from '../scan/WriteNfcTag.tsx';
import buttons from '../styles/buttons.module.css';
import { QueryState } from './query-state.tsx';
import type { Rack } from '../../shared/schemas/rack.ts';
import type { RoomTree } from '../../shared/schemas/responses.ts';
import type { Room } from '../../shared/schemas/room.ts';

interface RoomPageProps {
  readonly id: string;
  /** The part of the page to show; undefined for its overview. */
  readonly section?: RecordSection<'room'> | undefined;
}

/** How the room's racks are shown: the list, or drawn side by side. */
type RackView = 'list' | 'row';

const RACK_VIEWS: readonly { readonly value: RackView; readonly label: string }[] = [
  { value: 'list', label: 'List' },
  { value: 'row', label: 'Side by side' },
];

/** How much of a rack is taken: "6 of 12U", or nothing when its height is unknown. */
function rackSpace(rack: Rack, branch: RoomTree | undefined): string {
  const mounted = branch?.racks.find((entry) => entry.rack.id === rack.id)?.items ?? [];
  return rack.units === null
    ? ''
    : `${String(rackLayout(rack.units, mounted).used)} of ${String(rack.units)}U`;
}

export function RoomPage({ id, section }: RoomPageProps) {
  const room = useRoom(id);
  const clientId = room.data?.path[0]?.id ?? null;
  const propertyId = room.data?.room.propertyId ?? null;
  useReportCurrentClient(clientId);
  useDocumentTitle(recordTitle('room', room.data?.room.name, section));
  const tree = useClientTree(clientId);
  const connections = useConnections(clientId);
  const update = useUpdateRoom(id);
  const createSubRoom = useCreateRoom({ roomId: id });
  const createRack = useCreateRack(id);
  const createItem = useCreateItem({ roomId: id });
  const presets = usePresetOptions();
  // Product pictures by model: the room's device rows wear them.
  const pictures = usePresetPictures();
  const makes = useMakeOptions();
  // The tables a new device's wireless and VLAN fields are chosen from.
  const vlans = useVlans(propertyId);
  const wlans = useWlans(clientId);
  const createDrop = useCreateDrop(id);
  const createDropBatch = useCreateDropBatch(id);
  const mayWrite = useMayWrite();

  const property =
    tree.data === undefined || propertyId === null
      ? undefined
      : findProperty(tree.data, propertyId);
  const { origins, destinations, portsFor } = dropFormOptions(
    tree.data,
    propertyId,
    connections.data?.connections ?? [],
    null,
  );
  const branch = property === undefined ? undefined : findRoomTree(property.rooms, id);
  const figures = branch === undefined ? undefined : summarizeRooms([branch]);
  // The list below holds the devices in no rack, so a server room's can be
  // empty under a count of eighteen: it says where they are instead.
  const holdsRacked = branch?.racks.some((entry) => entry.items.length > 0) === true;
  // The client index, so a device or run row shows the shared hover card.
  const index = useMemo(
    () => (tree.data === undefined ? undefined : indexClient(tree.data)),
    [tree.data],
  );
  const links = connections.data?.connections ?? [];
  const floorOf = (room: Room): string => roomFloorLabel(room, property?.floors ?? []);
  const [rackView, setRackView] = useState<RackView>('list');

  return (
    <QueryState
      query={room}
      what="room"
      render={({ room: data, rooms, racks, items, drops, path }) => {
        const parent = parentEntry(path);
        const afterHref = parent === undefined ? '/' : nodeHref(parent.type, parent.id);
        return (
          <>
            <Breadcrumb path={path} />
            <NodeNotices key={id} type="room" id={id} path={path} />
            <EntityHeader
              node={{ type: 'room', id: data.id }}
              kind={
                data.spaceType === 'external'
                  ? 'External location'
                  : data.parentRoomId === null
                    ? 'Room'
                    : 'Sub-room'
              }
              icon={data.spaceType === 'external' ? 'external' : 'door'}
              name={data.name}
              identifier={data.identifier}
              path={path}
              nav={<RecordNav type="room" id={data.id} section={section} />}
              summary={
                section === undefined
                  ? [
                      // The floor this room sits on, falling back to the free-text
                      // story label while it sits on none.
                      { label: 'Floor', value: roomFloorLabel(data, property?.floors ?? []) },
                      lastVerifiedFact(data),
                    ]
                  : undefined
              }
              editForm={(close) => (
                <RoomForm
                  initial={{
                    name: data.name,
                    identifier: data.identifier,
                    spaceType: data.spaceType,
                    floorId: data.floorId,
                    floor: data.floor,
                  }}
                  propertyId={data.propertyId}
                  mutation={update}
                  submitLabel={t('room_page.save_room')}
                  onSaved={close}
                  onCancel={close}
                />
              )}
              more={
                <>
                  <Link className={buttons['secondary']} href={`/rooms/${data.id}/labels`}>
                    <Icon name="panel" />
                    <span>{t('property_page.labels')}</span>
                  </Link>
                  <Link className={buttons['secondary']} href={`/rooms/${data.id}/door-sheet`}>
                    <Icon name="file-text" />
                    <span>{t('room_page.closet_door_sheet')}</span>
                  </Link>
                  <WriteNfcTag
                    nodeType="room"
                    nodeId={data.id}
                    name={data.name}
                    identifier={data.identifier}
                  />
                  <DuplicateButton type="rooms" id={data.id} name={data.name} />
                  <MoveNodeButton
                    kind="room"
                    id={data.id}
                    name={data.name}
                    parentId={data.propertyId}
                  />
                  <ConfirmDelete type="rooms" id={data.id} name={data.name} afterHref={afterHref} />
                </>
              }
            />
            <RecordPart
              section={section}
              parts={{
                plan: () => (
                  <Section title={t('property_page.floor_plan')}>
                    <FloorPlan
                      nodeType="room"
                      nodeId={data.id}
                      targets={branch === undefined ? [] : pinTargetsIn([branch])}
                    />
                  </Section>
                ),
                files: () => <RecordFiles type="room" id={data.id} />,
                history: () => <RecordHistory type="room" id={data.id} />,
              }}
              overview={
                <PageLayout aside={<RecordAside type="room" id={id} />}>
                  <Summary
                    summary={figures}
                    pending={tree.isPending}
                    roomsLabel="Sub-rooms"
                    // The room itself is among the rooms counted.
                    roomsValue={figures === undefined ? undefined : figures.rooms - 1}
                  />

                  <Section
                    title={t('room_page.items')}
                    count={items.length}
                    addLabel={t('item_page.add_item')}
                    // A device found on site is a field seat's capture; importing a
                    // list of them is not.
                    addWrite={{ method: 'POST', path: `/api/rooms/${data.id}/items` }}
                    wideSheet
                    actions={
                      mayWrite({ method: 'POST', path: `/api/rooms/${data.id}/import` }) ? (
                        <Link
                          className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
                          href={`/rooms/${data.id}/import`}
                        >
                          <Icon name="upload" />
                          {t('room_page.import_devices')}
                        </Link>
                      ) : undefined
                    }
                    addForm={(close) => (
                      <ItemForm
                        inRack={false}
                        presets={presets}
                        makes={makes}
                        vlans={vlans.data?.vlans ?? []}
                        wlans={wlans.data?.wlans ?? []}
                        existingNames={property === undefined ? [] : itemNamesIn(property.rooms)}
                        existingItems={propertyItems(property)}
                        mutation={createItem}
                        submitLabel={t('item_page.add_item')}
                        onSaved={close}
                        onCancel={close}
                      />
                    )}
                  >
                    <NodeList
                      label={t('room_page.items')}
                      nameLabel="Device"
                      index={index}
                      connections={links}
                      emptyIcon="device"
                      emptyText={
                        holdsRacked
                          ? t('room_page.every_device_is_in_a_rack')
                          : t('room_page.no_items_in_this_room')
                      }
                      pictures={pictures}
                      entries={items.map((item) => ({
                        ...deviceEntry(item),
                        facts: [
                          { label: 'Type', value: ITEM_TYPE_DEFINITIONS[item.type].label },
                          { label: 'Model', value: item.model },
                          { label: 'IP address', value: item.ipAddress },
                        ],
                        // The phone line is the type and the address, as it always
                        // was; the model joins them only as a column on a desktop.
                        subtitle: [ITEM_TYPE_DEFINITIONS[item.type].label, item.ipAddress]
                          .filter((part) => part !== '')
                          .join(' · '),
                      }))}
                    />
                  </Section>

                  {/* A room's racks, drops and sub-rooms side by side on a wide
                  screen (Abreast), each a short list. */}
                  <Abreast>
                    <Section
                      title={t('racks_page.racks')}
                      count={racks.length}
                      addLabel={t('room_page.add_rack')}
                      actions={
                        racks.length === 0 ? undefined : (
                          <SegmentedControl
                            label={t('room_page.show_racks_as')}
                            value={rackView}
                            onChange={setRackView}
                            options={RACK_VIEWS}
                          />
                        )
                      }
                      addForm={(close) => (
                        <RackForm
                          mutation={createRack}
                          submitLabel={t('room_page.add_rack')}
                          onSaved={close}
                          onCancel={close}
                        />
                      )}
                    >
                      {rackView === 'row' && racks.length > 0 ? (
                        // The row draws from the client tree, which carries each
                        // rack's mounted devices; it says so while that loads.
                        branch === undefined ? (
                          <p role="status">{t('room_page.loading_the_racks')}</p>
                        ) : (
                          <RackRow
                            pictures={pictures}
                            stacks={tree.data?.stacks}
                            racks={racks.map((rack) => ({
                              rack,
                              items:
                                branch.racks.find((entry) => entry.rack.id === rack.id)?.items ??
                                [],
                            }))}
                          />
                        )
                      ) : (
                        <NodeList
                          label={t('racks_page.racks')}
                          nameLabel="Rack"
                          index={index}
                          connections={links}
                          emptyIcon="rack"
                          emptyText={t('room_page.no_racks_in_this_room')}
                          entries={racks.map((rack) => ({
                            id: rack.id,
                            href: nodeHref('rack', rack.id),
                            title: rack.name,
                            icon: 'rack',
                            facts: [
                              { label: 'Size', value: rackDimensions(rack) },
                              { label: 'Units in use', value: rackSpace(rack, branch) },
                            ],
                          }))}
                        />
                      )}
                    </Section>

                    <Section
                      title={t('room_page.cable_drops')}
                      count={drops.length}
                      addLabel={t('room_page.add_drop')}
                      // Cable runs, one or a batch, are a field seat's capture.
                      addWrite={{ method: 'POST', path: `/api/rooms/${data.id}/drops` }}
                      addForm={(close) => (
                        <DropForm
                          origins={origins}
                          destinations={destinations}
                          portsFor={portsFor}
                          mutation={createDrop}
                          submitLabel={t('room_page.add_drop')}
                          onSaved={close}
                          onCancel={close}
                        />
                      )}
                      extra={{
                        label: 'Add runs from a pattern',
                        write: { method: 'POST', path: `/api/rooms/${data.id}/drops/batch` },
                        form: (close) => (
                          <DropBatchForm
                            origins={origins}
                            portsFor={portsFor}
                            mutation={createDropBatch}
                            submitLabel={t('room_page.add_runs')}
                            onSaved={close}
                            onCancel={close}
                          />
                        ),
                      }}
                    >
                      <NodeList
                        label={t('room_page.cable_drops')}
                        nameLabel="Run"
                        index={index}
                        connections={links}
                        emptyIcon="cable"
                        emptyText={t('room_page.no_cable_drops_in_this')}
                        entries={drops.map((drop) => ({
                          id: drop.id,
                          href: nodeHref('drop', drop.id),
                          title: drop.label,
                          icon: 'cable',
                          facts: [
                            { label: 'Cable', value: CABLE_TYPE_LABELS[drop.cableType] },
                            {
                              label: 'Length',
                              value:
                                drop.lengthValue === null
                                  ? ''
                                  : `${String(drop.lengthValue)} ${drop.lengthUnit}`,
                            },
                          ],
                        }))}
                      />
                    </Section>

                    <Section
                      title={t('room_page.sub_rooms')}
                      count={rooms.length}
                      addLabel={t('room_page.add_sub_room')}
                      addForm={(close) => (
                        <RoomForm
                          propertyId={propertyId ?? undefined}
                          mutation={createSubRoom}
                          submitLabel={t('room_page.add_sub_room')}
                          onSaved={close}
                          onCancel={close}
                        />
                      )}
                    >
                      <NodeList
                        label={t('room_page.sub_rooms')}
                        nameLabel="Sub-room"
                        index={index}
                        connections={links}
                        emptyIcon="door"
                        emptyText={t('room_page.no_sub_rooms')}
                        entries={rooms.map((sub) => ({
                          id: sub.id,
                          href: nodeHref('room', sub.id),
                          title: sub.name,
                          icon: 'door',
                          facts: [{ label: 'Floor', value: floorOf(sub) }],
                          // The column is headed "Floor", so the value stands alone
                          // there; the phone line says which fact it is.
                          subtitle: floorOf(sub) === '' ? undefined : `Floor: ${floorOf(sub)}`,
                        }))}
                      />
                    </Section>
                  </Abreast>
                </PageLayout>
              }
            />
          </>
        );
      }}
    />
  );
}
