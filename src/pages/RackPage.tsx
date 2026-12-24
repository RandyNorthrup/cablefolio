// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation } from 'wouter';
import { indexClient } from '../../shared/connections.ts';
import { RACK_KIND_LABELS, HTTP_STATUS } from '../../shared/constants.ts';
import { itemNamesIn } from '../../shared/item-names.ts';
import { rackLayout } from '../../shared/rack-layout.ts';
import {
  canRedo,
  canUndo,
  initHistory,
  type OrderHistory,
  pushOrder,
  redoOrder,
  sameSet,
  undoOrder,
} from '../../shared/undo-stack.ts';
import { portsCarryingVlan, vlanNamesByTag, vlanTallies } from '../../shared/vlan.ts';
import {
  useClientTree,
  useConnections,
  useCreateItem,
  useCreateReservation,
  useDeleteNode,
  useDuplicateNode,
  useRack,
  useReorderRack,
  useUpdateRack,
} from '../api/hooks.ts';
import { ApiError } from '../api/http.ts';
import { usePresetOptions, usePresetPictures } from '../api/item-presets.ts';
import { useMakeOptions } from '../api/makes.ts';
import { useRecycleBinDays } from '../api/recycle-bin.ts';
import { useVlans } from '../api/vlans.ts';
import { useWlans } from '../api/wlans.ts';
import { useMayWrite } from '../auth/session.ts';
import { useAnnotationFilter } from '../components/AnnotationFilter.tsx';
import { Breadcrumb } from '../components/Breadcrumb.tsx';
import { ConfirmDelete, DeleteSheet } from '../components/ConfirmDelete.tsx';
import { ConfirmSheet } from '../components/ConfirmSheet.tsx';
import { DuplicateButton } from '../components/DuplicateButton.tsx';
import { EditorFrame } from '../components/EditorFrame.tsx';
import { EntityHeader } from '../components/EntityHeader.tsx';
import { ItemForm } from '../components/forms/ItemForm.tsx';
import { findProperty, propertyItems } from '../components/forms/property-nodes.ts';
import { RackForm } from '../components/forms/RackForm.tsx';
import { ReservationForm } from '../components/forms/ReservationForm.tsx';
import { Help } from '../components/Help.tsx';
import { Icon } from '../components/Icon.tsx';
import { lastVerifiedFact } from '../components/last-verified.ts';
import { MountedDevices } from '../components/MountedDevices.tsx';
import { NodeNotices } from '../components/NodeNotices.tsx';
import { PageLayout } from '../components/PageLayout.tsx';
import { droppedInput, type PalettePick } from '../components/rack-palette.ts';
import { RackConnections } from '../components/RackConnections.tsx';
import { insertedOrder, RackElevation } from '../components/RackElevation.tsx';
import { RackInspector } from '../components/RackInspector.tsx';
import { RackReservations } from '../components/RackReservations.tsx';
import { RecordAside } from '../components/RecordAside.tsx';
import { RecordNav, RecordPart, recordTitle } from '../components/RecordNav.tsx';
import { RecordFiles, RecordHistory } from '../components/RecordParts.tsx';
import { Section } from '../components/Section.tsx';
import { DeviceSetForm } from '../components/starter/DeviceSetForm.tsx';
import { useToast } from '../components/Toast.tsx';
import { ToolbarSelect } from '../components/Toolbar.tsx';
import { DESKTOP_WIDTH_QUERY } from '../constants.ts';
import { useReportCurrentClient } from '../context/current-client.tsx';
import { GUIDE_SECTIONS } from '../docs/guide-sections.ts';
import { useDocumentTitle } from '../hooks/use-document-title.ts';
import { useMediaQuery } from '../hooks/use-media-query.ts';
import { t } from '../i18n/index.ts';
import { nodeHref, type RecordSection } from '../navigation.ts';
import { WriteNfcTag } from '../scan/WriteNfcTag.tsx';
import buttons from '../styles/buttons.module.css';
import confirm from '../styles/confirm.module.css';
import { QueriesState, QueryState } from './query-state.tsx';
import type { Item, ItemInput } from '../../shared/schemas/item.ts';
import type { FormMutation } from '../components/form/use-submit.ts';

interface RackPageProps {
  readonly id: string;
  /** The part of the page to show; undefined for its overview. */
  readonly section?: RecordSection<'rack'> | undefined;
}

/** Swap positions `from` and `to` in a list of ids. */
export function moved(ids: readonly string[], from: number, to: number): string[] {
  const next = [...ids];
  const [picked] = next.splice(from, 1);
  if (picked !== undefined) {
    next.splice(to, 0, picked);
  }
  return next;
}

export function RackPage({ id, section }: RackPageProps) {
  const annotationFilter = useAnnotationFilter();
  const rack = useRack(id);
  const clientId = rack.data?.path[0]?.id ?? null;
  const propertyId = rack.data?.path[1]?.id ?? null;
  useReportCurrentClient(clientId);
  useDocumentTitle(recordTitle('rack', rack.data?.rack.name, section));
  const tree = useClientTree(clientId);
  const property =
    tree.data === undefined || propertyId === null
      ? undefined
      : findProperty(tree.data, propertyId);
  const update = useUpdateRack(id);
  const createItem = useCreateItem({ rackId: id });
  const createItemForced = useCreateItem({ rackId: id }, { allowReserved: true });
  const createReservation = useCreateReservation(id);
  const reorder = useReorderRack(id);
  const presets = usePresetOptions();
  // Product pictures by model: the rack blocks, the palette's preset chips, and
  // the device list wear them where the type icon was.
  const pictures = usePresetPictures();
  const makes = useMakeOptions();
  const connections = useConnections(clientId);
  const vlans = useVlans(propertyId);
  const vlanNames = vlanNamesByTag(vlans.data?.vlans ?? []);
  // The client's WLANs, offered on the wireless fields of a new device.
  const wlans = useWlans(clientId);
  const { notify } = useToast();
  // A field seat adds a device to the rack and edits a device's facts; it
  // arranges, copies, and removes nothing. The toolbar stands before a device
  // is chosen, so a device's routes are asked by their shape.
  const mayWrite = useMayWrite();
  const arranges = mayWrite({ method: 'PUT', path: `/api/racks/${id}/order` });
  const duplicatesRack = mayWrite({ method: 'POST', path: `/api/racks/${id}/duplicate` });
  const copiesDevice = mayWrite({ method: 'POST', path: '/api/items/:id/duplicate' });
  const removesDevice = mayWrite({ method: 'DELETE', path: '/api/items/:id' });
  const [selectedVlan, setSelectedVlan] = useState<string | null>(null);
  const clientIndex = useMemo(
    () => (tree.data === undefined ? undefined : indexClient(tree.data)),
    [tree.data],
  );

  // On a wide screen a device's settings open in an inspector beside the
  // elevation; on a phone pressing one opens the device's own page.
  const wide = useMediaQuery(DESKTOP_WIDTH_QUERY);
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  // Copy/paste and Backspace/Delete over the selected device.
  const [clipboard, setClipboard] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<Item | null>(null);
  // A reservation clash on add offers a clear override.
  const [reservedPrompt, setReservedPrompt] = useState<{
    readonly input: ItemInput;
    readonly reason: string;
    /** Called with the created device once the override places it. */
    readonly done: (created: Item | null) => void;
  } | null>(null);

  const rackItems = rack.data?.items ?? [];
  const reservations = rack.data?.reservations ?? [];
  const mountedIds = rackItems.filter((item) => item.parentItemId === null).map((item) => item.id);
  const heldIds = rackItems.filter((item) => item.parentItemId !== null).map((item) => item.id);
  // Key on the SET of mounted ids, not their order, so a reorder keeps the
  // history while an add or remove resets it. Adjusting the state during render
  // (React's documented pattern) avoids an effect; the reset guarantees an undo
  // can never apply an order that names a device the rack no longer holds.
  const mountedSetKey = mountedIds.toSorted((a, b) => a.localeCompare(b)).join(',');
  const [history, setHistory] = useState<OrderHistory | null>(null);
  const [historyBase, setHistoryBase] = useState<string | null>(null);
  if (historyBase !== mountedSetKey) {
    setHistoryBase(mountedSetKey);
    setHistory(initHistory(mountedIds));
  }

  const selectedItem = rackItems.find((item) => item.id === selectedItemId) ?? null;
  const duplicate = useDuplicateNode('racks', id);
  const pasteItem = useDuplicateNode('items', clipboard ?? '');
  const removeItem = useDeleteNode('items', deleting?.id ?? '', () => {
    setSelectedItemId(null);
    setDeleting(null);
  });
  const binDays = useRecycleBinDays();
  const [, navigate] = useLocation();

  const applyOrder = (order: readonly string[]) => {
    reorder.mutate([...order, ...heldIds]);
  };
  // An undo or redo only applies an order over the current set (belt and braces
  // beside the set-key reset), so a stale order can never name a missing device.
  const validForNow = (order: readonly string[]) => sameSet(order, mountedIds);
  const reorderTo = (order: readonly string[]) => {
    setHistory((prev) => pushOrder(prev ?? initHistory(mountedIds), order));
    applyOrder(order);
  };
  const undo = () => {
    const step = history === null ? null : undoOrder(history, validForNow);
    if (step !== null) {
      applyOrder(step.order);
      setHistory(step.history);
    }
  };
  const redo = () => {
    const step = history === null ? null : redoOrder(history, validForNow);
    if (step !== null) {
      applyOrder(step.order);
      setHistory(step.history);
    }
  };
  const duplicateRack = () => {
    duplicate.mutate(undefined, {
      onSuccess: (copyId) => {
        navigate(nodeHref('rack', copyId));
      },
    });
  };
  const copyDevice = () => {
    if (selectedItem !== null) {
      setClipboard(selectedItem.id);
      notify(`Copied ${selectedItem.name}. Press Ctrl+V to paste a copy into this rack.`);
    }
  };
  const pasteDevice = () => {
    if (clipboard !== null) {
      pasteItem.mutate();
    }
  };
  const askDelete = () => {
    if (selectedItem !== null) {
      setDeleting(selectedItem);
    }
  };
  // A keydown listener wired once; a ref (kept current in an effect) lets it
  // call the latest handlers without re-subscribing on every render.
  const handlers = useRef({
    drawn: section === undefined,
    undo,
    redo,
    duplicateRack,
    copyDevice,
    pasteDevice,
    askDelete,
    hasSelection: selectedItem !== null,
    hasClipboard: clipboard !== null,
    arranges,
    duplicatesRack,
    copiesDevice,
    removesDevice,
  });
  useEffect(() => {
    handlers.current = {
      drawn: section === undefined,
      undo,
      redo,
      duplicateRack,
      copyDevice,
      pasteDevice,
      askDelete,
      hasSelection: selectedItem !== null,
      hasClipboard: clipboard !== null,
      arranges,
      duplicatesRack,
      copiesDevice,
      removesDevice,
    };
  });
  useEffect(() => {
    const editingField = (target: EventTarget | null): boolean =>
      target instanceof HTMLElement && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
    const onKey = (event: KeyboardEvent) => {
      // The keys work on the drawing, which the rack's other parts do not show.
      if (!handlers.current.drawn || editingField(event.target)) {
        return;
      }
      const key = event.key.toLowerCase();
      const mod = event.ctrlKey || event.metaKey;
      // Each shortcut is the write its button makes, so an account that is
      // not offered the button (a field seat) is not given the key either.
      const may = handlers.current;
      if (mod && key === 'z' && may.arranges) {
        event.preventDefault();
        (event.shiftKey ? handlers.current.redo : handlers.current.undo)();
      } else if (mod && key === 'd' && may.duplicatesRack) {
        event.preventDefault();
        handlers.current.duplicateRack();
      } else if (mod && key === 'c' && handlers.current.hasSelection && may.copiesDevice) {
        event.preventDefault();
        handlers.current.copyDevice();
      } else if (mod && key === 'v' && handlers.current.hasClipboard && may.copiesDevice) {
        event.preventDefault();
        handlers.current.pasteDevice();
      } else if (
        !mod &&
        (key === 'backspace' || key === 'delete') &&
        handlers.current.hasSelection &&
        may.removesDevice
      ) {
        event.preventDefault();
        handlers.current.askDelete();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  // The add form saves through this wrapper: a reservation clash comes back a
  // 409, which opens the override prompt rather than a field error.
  const guardedCreate: FormMutation<ItemInput> = {
    isPending: createItem.isPending || createItemForced.isPending,
    mutate: (input, options) => {
      createItem.mutate(input, {
        onSuccess: () => {
          options?.onSuccess?.();
        },
        onError: (error) => {
          if (error instanceof ApiError && error.status === HTTP_STATUS.CONFLICT) {
            setReservedPrompt({
              input,
              reason: error.message,
              done: () => {
                options?.onSuccess?.();
              },
            });
          } else {
            options?.onError?.(error);
          }
        },
      });
    },
  };

  // A device dragged from the palette onto the elevation is created through the
  // same path the "Add device" form uses, then reordered into the drop position;
  // a reservation clash offers the same "Place anyway" override.
  const placeCreated = (createdId: string, beforeId: string | null) => {
    reorder.mutate([...insertedOrder(mountedIds, createdId, beforeId), ...heldIds]);
  };
  const placeDropped = (pick: PalettePick, beforeId: string | null) => {
    const input = droppedInput(
      pick,
      presets,
      property === undefined ? [] : itemNamesIn(property.rooms),
    );
    if (input === null) {
      notify('That preset is no longer saved. Reload the page and try again.', 'error');
      return;
    }
    createItem.mutate(input, {
      onSuccess: ({ item }) => {
        placeCreated(item.id, beforeId);
      },
      onError: (error) => {
        if (error instanceof ApiError && error.status === HTTP_STATUS.CONFLICT) {
          setReservedPrompt({
            input,
            reason: error.message,
            done: (created) => {
              if (created !== null) {
                placeCreated(created.id, beforeId);
              }
            },
          });
        } else {
          notify(
            error instanceof Error ? error.message : 'The device could not be added.',
            'error',
          );
        }
      },
    });
  };

  return (
    <QueryState
      query={rack}
      what="rack"
      render={({ rack: data, items, path }) => {
        const mounted = items.filter((item) => item.parentItemId === null);
        const ids = mounted.map((item) => item.id);
        const tallies = vlanTallies(items);
        const vlanPorts =
          selectedVlan === null
            ? undefined
            : new Map(
                items.map(
                  (item) => [item.id, new Set(portsCarryingVlan(item, selectedVlan))] as const,
                ),
              );
        const elevation = (
          <RackElevation
            pictures={pictures}
            units={data.units}
            numbering={data.numbering}
            items={items}
            onReorder={arranges ? reorderTo : undefined}
            busy={reorder.isPending}
            index={clientIndex}
            connections={connections.data?.connections}
            vlanPorts={vlanPorts}
            reservations={reservations}
            stacks={tree.data?.stacks}
            selectedId={wide ? (selectedItemId ?? undefined) : undefined}
            onSelect={wide ? setSelectedItemId : undefined}
            // A palette device is added and then put in its place, and the
            // placing is an arranging a field seat does not make.
            onPlaceDevice={arranges ? placeDropped : undefined}
            presets={presets}
          />
        );
        return (
          <>
            <Breadcrumb path={path} />
            <NodeNotices key={id} type="rack" id={id} path={path} />
            <EntityHeader
              node={{ type: 'rack', id: data.id }}
              kind="Rack"
              icon="rack"
              name={data.name}
              identifier={data.identifier}
              path={path}
              nav={<RecordNav type="rack" id={data.id} section={section} />}
              summary={
                section === undefined
                  ? [
                      {
                        label: 'Height',
                        value: data.units === null ? '' : `${String(data.units)}U`,
                      },
                      { label: 'Type', value: data.kind === '' ? '' : RACK_KIND_LABELS[data.kind] },
                      { label: 'Role', value: data.role },
                      { label: 'Depth', value: data.depth },
                      { label: 'Mount', value: data.mountType },
                      lastVerifiedFact(data),
                    ]
                  : undefined
              }
              editForm={(close) => (
                <RackForm
                  initial={{
                    name: data.name,
                    identifier: data.identifier,
                    depth: data.depth,
                    mountType: data.mountType,
                    kind: data.kind,
                    role: data.role,
                    units: data.units,
                    numbering: data.numbering,
                  }}
                  mutation={update}
                  submitLabel={t('rack_inspector.save_rack')}
                  onSaved={close}
                  onCancel={close}
                />
              )}
              more={
                <>
                  <Link className={buttons['secondary']} href={`/racks/${data.id}/labels`}>
                    <Icon name="panel" />
                    <span>{t('property_page.labels')}</span>
                  </Link>
                  <Link className={buttons['secondary']} href={`/racks/${data.id}/door-sheet`}>
                    <Icon name="file-text" />
                    <span>{t('door_sheet_page.door_sheet')}</span>
                  </Link>
                  <WriteNfcTag
                    nodeType="rack"
                    nodeId={data.id}
                    name={data.name}
                    identifier={data.identifier}
                  />
                  <DuplicateButton type="racks" id={data.id} name={data.name} />
                  <ConfirmDelete
                    type="racks"
                    id={data.id}
                    name={data.name}
                    afterHref={nodeHref('room', data.roomId)}
                  />
                </>
              }
            />
            <RecordPart
              section={section}
              parts={{
                connections: () => (
                  <QueriesState
                    queries={[tree, connections]}
                    what="links"
                    render={() =>
                      clientIndex === undefined ? null : (
                        <RackConnections
                          items={items}
                          index={clientIndex}
                          connections={connections.data?.connections ?? []}
                        />
                      )
                    }
                  />
                ),
                files: () => <RecordFiles type="rack" id={data.id} />,
                history: () => <RecordHistory type="rack" id={data.id} />,
              }}
              overview={
                <PageLayout aside={<RecordAside type="rack" id={id} />}>
                  <Section
                    title={t('rack_page.rack_contents')}
                    count={items.length}
                    // The note on the list sits beside the heading it explains
                    // (Section's help slot), not alone on a line above the table
                    // nor across the row among the controls.
                    help={
                      <Help label={t('rack_page.the_rack_list')} guide={GUIDE_SECTIONS.rack}>
                        <p>
                          {t('rack_page.top_to_bottom_as_mounted')}
                          {arranges ? '. Ctrl+Z undoes a reorder' : ''}
                          {wide && copiesDevice && removesDevice
                            ? '; select a device to copy (Ctrl+C), paste (Ctrl+V), or delete it'
                            : ''}
                          .
                        </p>
                      </Help>
                    }
                    addLabel={t('item_page.add_item')}
                    // A device found on site is a field seat's capture.
                    addWrite={{ method: 'POST', path: `/api/racks/${data.id}/items` }}
                    // A gallery device set: the standard devices of a closet in one
                    // action, beside adding one device at a time.
                    extra={{
                      label: 'Add a device set',
                      form: (close) => (
                        <DeviceSetForm
                          rackId={data.id}
                          free={data.units === null ? null : rackLayout(data.units, items).free}
                          onDone={close}
                        />
                      ),
                    }}
                    // A device's form pairs its short fields on a wide sheet, as it
                    // does when added to a room.
                    wideSheet
                    addForm={(close) => (
                      <ItemForm
                        inRack
                        presets={presets}
                        makes={makes}
                        vlans={vlans.data?.vlans ?? []}
                        wlans={wlans.data?.wlans ?? []}
                        existingNames={property === undefined ? [] : itemNamesIn(property.rooms)}
                        existingItems={propertyItems(property)}
                        mutation={guardedCreate}
                        submitLabel={t('item_page.add_item')}
                        onSaved={close}
                        onCancel={close}
                      />
                    )}
                  >
                    <EditorFrame
                      label={t('rack_page.rack_editor')}
                      canvasLabel="Rack drawing"
                      inspectorLabel="Rack inspector"
                      // The rack's drawing stops at a 19-inch front, so the
                      // inspector stands beside it on any width of screen.
                      fit
                      toolbar={
                        !arranges &&
                        !(wide && (copiesDevice || removesDevice)) &&
                        tallies.length === 0 ? undefined : (
                          <>
                            {arranges ? (
                              <>
                                <button
                                  type="button"
                                  className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
                                  aria-label={t('plan_palette.undo')}
                                  disabled={
                                    history === null || !canUndo(history) || reorder.isPending
                                  }
                                  onClick={undo}
                                >
                                  <Icon name="undo" />
                                  <span>{t('plan_palette.undo')}</span>
                                </button>
                                <button
                                  type="button"
                                  className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
                                  aria-label={t('rack_page.redo')}
                                  disabled={
                                    history === null || !canRedo(history) || reorder.isPending
                                  }
                                  onClick={redo}
                                >
                                  <Icon name="redo" />
                                  <span>{t('rack_page.redo')}</span>
                                </button>
                              </>
                            ) : null}
                            {wide && copiesDevice ? (
                              <>
                                <button
                                  type="button"
                                  className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
                                  aria-label={t('rack_page.copy_device')}
                                  disabled={selectedItem === null}
                                  onClick={copyDevice}
                                >
                                  <Icon name="copy" />
                                  <span>{t('rack_page.copy')}</span>
                                </button>
                                <button
                                  type="button"
                                  className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
                                  aria-label={t('rack_page.paste_device')}
                                  disabled={clipboard === null || pasteItem.isPending}
                                  onClick={pasteDevice}
                                >
                                  <Icon name="clipboard" />
                                  <span>{t('rack_page.paste')}</span>
                                </button>
                              </>
                            ) : null}
                            {/* Outlined like the rest of the row: borderless, it read as a label. */}
                            {wide && removesDevice ? (
                              <button
                                type="button"
                                className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
                                aria-label={t('rack_page.delete_device')}
                                disabled={selectedItem === null}
                                onClick={askDelete}
                              >
                                <Icon name="trash" />
                                <span>{t('confirm_delete.delete')}</span>
                              </button>
                            ) : null}
                            {/* Beside the drawing whose ports it lights. */}
                            {tallies.length === 0 ? null : (
                              <ToolbarSelect
                                label={t('rack_page.light_vlan')}
                                value={selectedVlan ?? ''}
                                onChange={(tag) => {
                                  setSelectedVlan(tag === '' ? null : tag);
                                }}
                              >
                                <option value="">{t('rack_page.no_vlan')}</option>
                                {tallies.map(({ tag, ports }) => (
                                  <option key={tag} value={tag}>
                                    {t('rack_page.vlan_on_ports', {
                                      vlan: [tag, vlanNames.get(tag) ?? '']
                                        .filter((part) => part !== '')
                                        .join(' · '),
                                      count: ports,
                                    })}
                                  </option>
                                ))}
                              </ToolbarSelect>
                            )}
                          </>
                        )
                      }
                      canvas={elevation}
                      inspector={
                        <>
                          {wide && selectedItem !== null ? (
                            <RackInspector
                              key={selectedItem.id}
                              item={selectedItem}
                              onClose={() => {
                                setSelectedItemId(null);
                              }}
                              property={property}
                              makes={makes}
                              vlans={vlans.data?.vlans ?? []}
                            />
                          ) : null}
                          <Section title={t('rack_page.mounted_devices')} count={mounted.length}>
                            <MountedDevices
                              rack={data}
                              items={items}
                              filter={annotationFilter}
                              pictures={pictures}
                              pending={reorder.isPending}
                              onMove={
                                arranges
                                  ? (from, to) => {
                                      reorderTo(moved(ids, from, to));
                                    }
                                  : undefined
                              }
                            />
                          </Section>
                          <Section
                            title={t('rack_reservations.reserved_units')}
                            count={reservations.length}
                            addLabel={t('rack_page.reserve_units')}
                            addForm={(close) => (
                              <ReservationForm
                                maxUnit={data.units ?? undefined}
                                numbering={data.numbering}
                                mutation={createReservation}
                                submitLabel={t('rack_page.reserve_units')}
                                onSaved={close}
                                onCancel={close}
                              />
                            )}
                          >
                            <RackReservations
                              reservations={reservations}
                              maxUnit={data.units}
                              numbering={data.numbering}
                            />
                          </Section>
                        </>
                      }
                    />
                  </Section>
                </PageLayout>
              }
            />
            {deleting === null ? null : (
              <DeleteSheet
                name={deleting.name}
                remove={removeItem}
                onClose={() => {
                  setDeleting(null);
                }}
              >
                <p className={confirm['text']}>
                  {t('attachments.this_removes')} <strong>{deleting.name}</strong>{' '}
                  {t('rack_page.from_the_rack_with_its')} {binDays}{' '}
                  {t('confirm_delete.days_where_it_can_be')}
                </p>
              </DeleteSheet>
            )}
            {reservedPrompt === null ? null : (
              <ConfirmSheet
                title={t('rack_page.place_on_reserved_units')}
                confirmLabel={createItemForced.isPending ? 'Placing…' : 'Place anyway'}
                confirmClassName={buttons['primary']}
                disabled={createItemForced.isPending}
                onConfirm={() => {
                  createItemForced.mutate(reservedPrompt.input, {
                    onSuccess: ({ item }) => {
                      reservedPrompt.done(item);
                      setReservedPrompt(null);
                    },
                  });
                }}
                onClose={() => {
                  setReservedPrompt(null);
                }}
              >
                <p className={confirm['text']}>{reservedPrompt.reason}</p>
              </ConfirmSheet>
            )}
          </>
        );
      }}
    />
  );
}
