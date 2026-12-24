// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { Link } from 'wouter';
import {
  brokenLinks,
  describeConnection,
  indexClient,
  movedIndex,
  occupiedPorts,
  portCapacity,
  viewConnection,
} from '../../shared/connections.ts';
import { formatDay } from '../../shared/date-format.ts';
import { itemNamesIn } from '../../shared/item-names.ts';
import {
  activeFields,
  type FieldKind,
  isContainer,
  ITEM_TYPE_DEFINITIONS,
} from '../../shared/item-types.ts';
import { LABEL_PATH_SEPARATOR, takesLabel } from '../../shared/labels.ts';
import { midSentence } from '../../shared/mid-sentence.ts';
import { formatCost, PENDING_FIGURE } from '../../shared/number-format.ts';
import {
  layoutNumbering,
  positionInRack,
  rackLayout,
  rackPositionLabel,
} from '../../shared/rack-layout.ts';
import {
  describeMounting,
  describeRadio,
  isRadioList,
  MOUNTING_FIELD_KEYS,
  MOUNTING_LABEL,
  radioName,
} from '../../shared/radio.ts';
import { type Attachment, attachmentLabel, INVOICE_KIND } from '../../shared/schemas/attachment.ts';
import {
  effectiveSupportEnd,
  type ItemPreset,
  modelKey,
  modelLifecycles,
  supportEndText,
} from '../../shared/schemas/item-preset.ts';
import { describeExtraMacs } from '../../shared/schemas/item.ts';
import { stockPlaceName } from '../../shared/schemas/stock-place.ts';
import { itemStatusMark } from '../../shared/status-marks.ts';
import { findRackTree } from '../../shared/tree.ts';
import { isWanList } from '../../shared/wan.ts';
import { useAttachments } from '../api/attachments.ts';
import { useCircuits } from '../api/circuits.ts';
import { useContacts } from '../api/contacts.ts';
import {
  useClientTree,
  useConnections,
  useCreateItem,
  useItem,
  useMoveItem,
  useUpdateItem,
} from '../api/hooks.ts';
import { usePresetOptions, usePresetPictures, useSavePresetFromItem } from '../api/item-presets.ts';
import { useMakeOptions } from '../api/makes.ts';
import { usePowerFeeds } from '../api/power.ts';
import { useMoveItemStock, useStockPlaceOptions } from '../api/stock.ts';
import { useVlans } from '../api/vlans.ts';
import { useWlans } from '../api/wlans.ts';
import { useMayWrite } from '../auth/session.ts';
import { Breadcrumb } from '../components/Breadcrumb.tsx';
import { ConfigDiff } from '../components/ConfigDiff.tsx';
import { ConfirmDelete } from '../components/ConfirmDelete.tsx';
import { Credentials } from '../components/Credentials.tsx';
import { DeviceIcon } from '../components/DeviceIcon.tsx';
import { DuplicateButton } from '../components/DuplicateButton.tsx';
import { EntityHeader } from '../components/EntityHeader.tsx';
import { type Fact, Facts, recordedFacts } from '../components/Facts.tsx';
import { CustomValuesView } from '../components/forms/CustomFields.tsx';
import { ItemForm } from '../components/forms/ItemForm.tsx';
import { MoveItemForm } from '../components/forms/MoveItemForm.tsx';
import { MoveToStockForm } from '../components/forms/MoveToStockForm.tsx';
import {
  containerOptions,
  findProperty,
  propertyItems,
} from '../components/forms/property-nodes.ts';
import { SavePresetForm } from '../components/forms/SavePresetForm.tsx';
import { SwapDeviceSheet } from '../components/forms/SwapDeviceSheet.tsx';
import { Icon, itemIcon } from '../components/Icon.tsx';
import { ItemLinks } from '../components/ItemLinks.tsx';
import { ItemPower } from '../components/ItemPower.tsx';
import { lastVerifiedFact } from '../components/last-verified.ts';
import { NodeNotices } from '../components/NodeNotices.tsx';
import { Columns, PageLayout } from '../components/PageLayout.tsx';
import { PortGroups } from '../components/PortGroups.tsx';
import { PortParent } from '../components/PortParent.tsx';
import { RecordAside } from '../components/RecordAside.tsx';
import { RecordNav, RecordPart, recordTitle } from '../components/RecordNav.tsx';
import { RecordFiles, RecordHistory } from '../components/RecordParts.tsx';
import { Section } from '../components/Section.tsx';
import { ServiceHistory } from '../components/ServiceHistory.tsx';
import { Sheet } from '../components/Sheet.tsx';
import { SwitchStack } from '../components/SwitchStack.tsx';
import { WanList } from '../components/WanList.tsx';
import { useReportCurrentClient } from '../context/current-client.tsx';
import { useDocumentTitle } from '../hooks/use-document-title.ts';
import { t, useCurrency } from '../i18n/index.ts';
import { nodeHref, parentEntry, type RecordSection } from '../navigation.ts';
import { WriteNfcTag } from '../scan/WriteNfcTag.tsx';
import buttons from '../styles/buttons.module.css';
import factStyles from '../styles/facts.module.css';
import surfaces from '../styles/surfaces.module.css';
import styles from './ItemPage.module.css';
import { QueriesState, QueryState } from './query-state.tsx';
import type { Contact } from '../../shared/schemas/contact.ts';
import type { Item, ItemMove } from '../../shared/schemas/item.ts';
import type { PropertyTree } from '../../shared/schemas/responses.ts';
import type { Wlan } from '../../shared/schemas/wlan.ts';

/** "shelf" or "drawer", for the empty-contents sentence. */
function kindWord(type: Item['type']): string {
  return midSentence(ITEM_TYPE_DEFINITIONS[type].label);
}

/**
 * "U12–11": where the item sits in its rack, read off the rack's order the
 * way the elevation draws it. Empty for an item in a room.
 */
function rackPositionOf(item: Item, property: PropertyTree | undefined): string {
  if (property === undefined || item.rackId === null) {
    return '';
  }
  const rack = findRackTree(property.rooms, item.rackId);
  if (rack === undefined) {
    return '';
  }
  const layout = rackLayout(rack.rack.units, rack.items);
  const position = positionInRack(layout, item.id);
  // In the rack's own numbering: "U1–2" on a rack counted from the top.
  return position === null
    ? ''
    : rackPositionLabel(position, layoutNumbering(layout, rack.rack.numbering));
}

interface ItemPageProps {
  readonly id: string;
  /** The part of the page to show; undefined for its overview. */
  readonly section?: RecordSection<'item'> | undefined;
}

/**
 * What the Supplier line says: the vendor contact's own name when the device
 * names one and the client's contacts are to hand, else the free text beside
 * it. A contact id whose contact has gone says so rather than showing the id or
 * silently falling back to a different answer.
 */
function vendorName(item: Item, contacts: readonly Contact[] | undefined): string {
  if (item.supplierContactId === null) {
    return item.supplier;
  }
  if (contacts === undefined) {
    return item.supplier;
  }
  const contact = contacts.find((entry) => entry.id === item.supplierContactId);
  if (contact === undefined) {
    return item.supplier === ''
      ? 'A contact that is no longer recorded'
      : `${item.supplier} (contact no longer recorded)`;
  }
  return item.supplier === '' || item.supplier === contact.name
    ? contact.name
    : `${contact.name} (${item.supplier})`;
}

/**
 * The device's support end and its model's vendor dates. The support end is the
 * device's own, or its model's — from the presets of this make and model —
 * marked "(model)" when it has none of its own. Beside an own date that
 * differs, the model's is shown too, so an extended contract reads as one; the
 * model's end of sale is shown whenever a preset records it.
 */
function lifecycleFacts(item: Item, presets: readonly ItemPreset[]): Fact[] {
  const models = modelLifecycles(presets);
  const model = models.get(modelKey(item));
  const modelSupport = model?.supportEnds ?? null;
  return [
    { label: 'Support ends', value: supportEndText(effectiveSupportEnd(item, models), formatDay) },
    {
      label: 'Model support ends',
      value:
        item.supportEnds === null || modelSupport === null || modelSupport === item.supportEnds
          ? ''
          : formatDay(modelSupport),
    },
    { label: 'Model end of sale', value: dayText(model?.saleEnds ?? null) },
  ];
}

/** A stored day as the reader's locale writes it; '' when there is none. */
function dayText(stored: string | null): string {
  return stored === null || stored === '' ? '' : formatDay(stored);
}

/**
 * The invoice files filed on a device, by name. The bytes stay on the Photos &
 * files part, which is where every file of a device lives; this names them
 * beside what it cost so the purchase reads in one place.
 */
function invoiceNames(attachments: readonly Attachment[] | undefined): string {
  return (attachments ?? [])
    .filter((file) => file.kind === INVOICE_KIND)
    .map((file) => attachmentLabel(file))
    .join(', ');
}

/**
 * A detail as text: a WLAN field is a reference, so it reads as the network's
 * own SSID rather than its id, and an id whose WLAN is not in the client's
 * table says so rather than showing the id. Until that table is read, neither
 * is known.
 */
function detailText(kind: FieldKind, value: unknown, wlans: readonly Wlan[] | undefined): string {
  const ssid = (id: unknown): string =>
    wlans === undefined
      ? t('app_routes.loading')
      : (wlans.find((wlan) => wlan.id === id)?.ssid ?? 'A WLAN that is no longer recorded');
  if (kind === 'wlan') {
    return ssid(value);
  }
  if (kind === 'wlans') {
    return Array.isArray(value) ? value.map((id) => ssid(id)).join(', ') : '';
  }
  if (typeof value === 'boolean') {
    return value ? 'Yes' : 'No';
  }
  return Array.isArray(value) ? value.map(String).join(', ') : String(value);
}

/** Read-only rendering of the typed details, driven by the registry. */
function DetailsView({
  item,
  wlans,
}: {
  readonly item: Item;
  /** Undefined until the client's networks have been read. */
  readonly wlans: readonly Wlan[] | undefined;
}) {
  const fields = activeFields(item.type, item.details);
  // How an access point hangs reads as one line, so its own keys are left out
  // of the fact list rather than repeated beside it.
  const mounting = describeMounting(item.details);
  const filled = fields.filter((field) => {
    const value = item.details[field.key];
    return (
      field.kind !== 'ports' &&
      field.kind !== 'wans' &&
      field.kind !== 'radios' &&
      !MOUNTING_FIELD_KEYS.has(field.key) &&
      value !== undefined &&
      value !== '' &&
      !(Array.isArray(value) && value.length === 0)
    );
  });
  const wanFields = fields.filter((field) => {
    const value = item.details[field.key];
    return field.kind === 'wans' && isWanList(value) && value.length > 0;
  });
  const radioFields = fields.filter((field) => {
    const value = item.details[field.key];
    return field.kind === 'radios' && isRadioList(value) && value.length > 0;
  });
  if (
    filled.length === 0 &&
    mounting === '' &&
    wanFields.length === 0 &&
    radioFields.length === 0 &&
    item.extras.length === 0 &&
    typeof item.details['customType'] !== 'string'
  ) {
    return (
      <div className={surfaces['empty']}>
        <Icon name="info" size="1.5rem" />
        <p>{t('item_page.no_details_yet_edit_the')}</p>
      </div>
    );
  }
  return (
    <div className={surfaces['card']}>
      {typeof item.details['customType'] === 'string' ? (
        <CustomValuesView
          typeId={item.details['customType']}
          values={item.details['custom'] ?? {}}
        />
      ) : null}
      {wanFields.map((field) => {
        const value = item.details[field.key];
        return isWanList(value) ? (
          <section key={field.key} className={styles['wans']} aria-label={field.label}>
            <h3 className={styles['wans-title']}>{field.label}</h3>
            <WanList wans={value} />
          </section>
        ) : null;
      })}
      {radioFields.map((field) => {
        const value = item.details[field.key];
        return isRadioList(value) ? (
          <section key={field.key} className={styles['wans']} aria-label={field.label}>
            <h3 className={styles['wans-title']}>{field.label}</h3>
            {/* Named rows, dressed like the WAN list: the same shape of fact. */}
            <dl className={factStyles['grid']} aria-label={field.label}>
              {value.map((radio, index) => (
                <div key={radioName(index)} className={factStyles['fact']} data-wide="">
                  <dt>{radioName(index)}</dt>
                  <dd>{describeRadio(radio) || 'Nothing recorded'}</dd>
                </div>
              ))}
            </dl>
          </section>
        ) : null;
      })}
      {filled.length === 0 && mounting === '' ? null : (
        <dl className={`${factStyles['grid'] ?? ''} ${styles['facts'] ?? ''}`}>
          {/* The mounting line and a list of several values (subnets,
              WLANs) read as sentences, so each takes the room of two facts. */}
          {mounting === '' ? null : (
            <div key={MOUNTING_LABEL} className={factStyles['fact']} data-wide="">
              <dt>{MOUNTING_LABEL}</dt>
              <dd>{mounting}</dd>
            </div>
          )}
          {filled.map((field) => {
            const value = item.details[field.key];
            return (
              <div
                key={field.key}
                className={factStyles['fact']}
                data-wide={Array.isArray(value) && value.length > 1 ? '' : undefined}
              >
                <dt>{field.label}</dt>
                <dd>{detailText(field.kind, value, wlans)}</dd>
              </div>
            );
          })}
        </dl>
      )}
      {item.extras.length === 0 ? null : (
        <dl
          className={`${factStyles['grid'] ?? ''} ${styles['facts'] ?? ''}`}
          aria-label={t('extras_editor.extra_fields')}
        >
          {item.extras.map((extra) => (
            <div key={extra.key} className={factStyles['fact']}>
              <dt>{extra.key}</dt>
              <dd>{extra.value}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}

export function ItemPage({ id, section }: ItemPageProps) {
  const currency = useCurrency();
  const item = useItem(id);
  const clientId = item.data?.path[0]?.id ?? null;
  const propertyId = item.data?.path[1]?.id ?? null;
  useReportCurrentClient(clientId);
  useDocumentTitle(recordTitle('item', item.data?.item.name, section));
  const tree = useClientTree(clientId);
  const connections = useConnections(clientId);
  const power = usePowerFeeds(clientId);
  const update = useUpdateItem(id);
  const move = useMoveItem(id);
  const createHeld = useCreateItem({ rackId: item.data?.item.rackId ?? '' });
  const savePreset = useSavePresetFromItem(id);
  const presets = usePresetOptions();
  // The product pictures the held-device list wears.
  const pictures = usePresetPictures();
  const makes = useMakeOptions();
  const vlans = useVlans(propertyId);
  // The client's WLANs: what an access point broadcasts, and what a wireless
  // device's port has joined.
  const wlans = useWlans(clientId);
  const circuits = useCircuits(clientId);
  // The client's contacts, so the vendor can be one of them.
  const contacts = useContacts('client', clientId);
  // The device's own files, so the purchase block can name its invoice; the
  // Files section below reads the same query.
  const files = useAttachments('item', id);
  // The account's stock places, so the header can name the one this device is
  // waiting in and the sheet can offer the rest.
  const stockPlaces = useStockPlaceOptions();
  const moveStock = useMoveItemStock(id);
  // A field seat edits a device's facts and adds devices found on site; it
  // moves, stocks, saves as a preset, and copies nothing.
  const mayWrite = useMayWrite();
  const [moving, setMoving] = useState(false);
  const [stocking, setStocking] = useState(false);
  const [swapping, setSwapping] = useState(false);
  const [saving, setSaving] = useState(false);

  return (
    <QueryState
      query={item}
      what="device"
      render={({ item: data, path, credentials }) => {
        const container = parentEntry(path);
        const afterHref = container === undefined ? '/' : nodeHref(container.type, container.id);
        const property =
          tree.data === undefined || propertyId === null
            ? undefined
            : findProperty(tree.data, propertyId);
        const holder = isContainer(data.type);
        const destinations =
          property === undefined
            ? []
            : containerOptions(property).filter((option) => {
                if (option.type === 'room') {
                  return option.id !== data.roomId;
                }
                if (option.type === 'rack') {
                  return option.id !== data.rackId || data.parentItemId !== null;
                }
                return !holder && option.id !== data.id && option.id !== data.parentItemId;
              });
        const index = tree.data === undefined ? null : indexClient(tree.data);
        const links = connections.data?.connections ?? [];
        const preview = (destination: ItemMove): string[] => {
          if (index === null || propertyId === null) {
            return [];
          }
          const placement =
            'roomId' in destination
              ? { propertyId, roomId: destination.roomId, rackId: null }
              : {
                  propertyId,
                  roomId: index.rackRooms.get(destination.rackId) ?? '',
                  rackId: destination.rackId,
                };
          return brokenLinks(movedIndex(index, data.id, placement), links, data.id).map((link) =>
            describeConnection(viewConnection(index, link, data.id)),
          );
        };
        const existingItems = propertyItems(property);
        const rackPos = rackPositionOf(data, property);
        const containerPath = path
          .slice(1, -1)
          .map((entry) => entry.name)
          .join(LABEL_PATH_SEPARATOR);
        const labelPath =
          rackPos === '' ? containerPath : `${containerPath}${LABEL_PATH_SEPARATOR}${rackPos}`;
        const itemLinkCount = links.filter(
          (link) => link.a.itemId === data.id || link.b.itemId === data.id,
        ).length;
        const itemFeedCount = (power.data?.feeds ?? []).filter(
          (entry) => entry.feed.sourceItemId === data.id || entry.feed.fedItemId === data.id,
        ).length;
        const formContext = {
          existingItems,
          vlans: vlans.data?.vlans,
          wlans: wlans.data?.wlans,
          circuits: circuits.data?.circuits,
          makes,
        };
        const held = existingItems.filter((entry) => entry.parentItemId === data.id);
        const capacity = portCapacity(data);
        const portsTaken =
          index !== null && connections.data !== undefined
            ? `${String(occupiedPorts(index, links, data.id).size)} of ${String(capacity)}`
            : tree.isError || connections.isError
              ? '' // Not known, so not said; a count without the links would be wrong.
              : PENDING_FIGURE;
        // What it cost and how long it is good for, apart from what it is.
        const purchase = recordedFacts([
          { label: 'Purchased', value: dayText(data.purchasedOn) },
          { label: 'Installed on', value: dayText(data.installedOn) },
          { label: 'In service from', value: dayText(data.operationStart) },
          { label: 'Warranty ends', value: dayText(data.warrantyEnds) },
          ...lifecycleFacts(data, presets),
          { label: 'Decommissioned', value: dayText(data.decommissionedOn) },
          { label: 'Supplier', value: vendorName(data, contacts.data?.contacts), wide: true },
          { label: 'Order reference', value: data.orderRef },
          { label: 'PO number', value: data.poNumber },
          { label: 'Cost', value: formatCost(data.costCents, currency) },
          { label: 'Invoice', value: invoiceNames(files.data?.attachments), wide: true },
        ]);
        return (
          <>
            <Breadcrumb path={path} />
            <NodeNotices key={data.id} type="item" id={data.id} path={path} />
            <EntityHeader
              node={{ type: 'item', id: data.id }}
              kind={ITEM_TYPE_DEFINITIONS[data.type].label}
              icon={itemIcon(data.type)}
              name={data.name}
              identifier={data.identifier}
              path={path}
              mark={itemStatusMark(data.status)}
              nav={<RecordNav type="item" id={data.id} section={section} />}
              summary={
                section === undefined
                  ? [
                      { label: 'Make', value: data.make },
                      { label: 'Model', value: data.model },
                      { label: 'Serial', value: data.serial },
                      { label: 'IP address', value: data.ipAddress },
                      { label: 'MAC address', value: data.macAddress },
                      {
                        label: 'Other MACs',
                        value: describeExtraMacs(data.extraMacs),
                        wide: true,
                      },
                      { label: 'Firmware', value: data.firmware },
                      { label: 'Ports in use', value: capacity === null ? '' : portsTaken },
                      {
                        label: 'Rack position',
                        // Its line is there from the start: added when the rack
                        // was read, it pushed the page down.
                        value: data.rackId !== null && tree.isPending ? PENDING_FIGURE : rackPos,
                      },
                      { label: 'Location', value: data.locationNote, wide: true },
                      // Where it physically is while it waits to be fitted.
                      { label: 'Stock', value: stockPlaceName(stockPlaces, data.stockPlaceId) },
                      lastVerifiedFact(data),
                    ]
                  : undefined
              }
              // A device's facts are a field seat's capture.
              editWrite={{ method: 'PATCH', path: `/api/items/${data.id}` }}
              // The device's form pairs its short fields on the wide sheet,
              // as adding one does.
              wideSheet
              editForm={(close) => (
                <ItemForm
                  inRack={data.rackId !== null}
                  item={data}
                  existingNames={property === undefined ? [] : itemNamesIn(property.rooms, data.id)}
                  {...formContext}
                  contacts={contacts.data?.contacts}
                  mutation={update}
                  submitLabel={t('rack_inspector.save_item')}
                  onSaved={close}
                  onCancel={close}
                />
              )}
              actions={
                mayWrite({ method: 'POST', path: `/api/items/${data.id}/move` }) ? (
                  <button
                    className={buttons['secondary']}
                    type="button"
                    onClick={() => {
                      setMoving(true);
                    }}
                  >
                    <Icon name="move" />
                    <span>{t('move_item_form.move_item')}</span>
                  </button>
                ) : undefined
              }
              more={
                <>
                  {takesLabel(data.type) ? (
                    <Link className={buttons['secondary']} href={`/items/${data.id}/labels`}>
                      <Icon name="panel" />
                      <span>{t('labels_page.print_label')}</span>
                    </Link>
                  ) : null}
                  <WriteNfcTag
                    nodeType="item"
                    nodeId={data.id}
                    name={data.name}
                    identifier={data.identifier}
                  />
                  {mayWrite({ method: 'POST', path: `/api/items/${data.id}/stock` }) ? (
                    <button
                      className={buttons['secondary']}
                      type="button"
                      onClick={() => {
                        setStocking(true);
                      }}
                    >
                      <Icon name="box" />
                      <span>{t('move_to_stock_form.move_to_stock')}</span>
                    </button>
                  ) : null}
                  {/* A swap rewrites the device's own facts in place. */}
                  {mayWrite({ method: 'PATCH', path: `/api/items/${data.id}` }) ? (
                    <button
                      className={buttons['secondary']}
                      type="button"
                      onClick={() => {
                        setSwapping(true);
                      }}
                    >
                      <Icon name="layers" />
                      <span>{t('item_page.swap_device')}</span>
                    </button>
                  ) : null}
                  {mayWrite({ method: 'POST', path: `/api/items/${data.id}/preset` }) ? (
                    <button
                      className={buttons['secondary']}
                      type="button"
                      onClick={() => {
                        setSaving(true);
                      }}
                    >
                      <Icon name="star" />
                      <span>{t('item_page.save_as_preset')}</span>
                    </button>
                  ) : null}
                  <DuplicateButton type="items" id={data.id} name={data.name} />
                  <ConfirmDelete type="items" id={data.id} name={data.name} afterHref={afterHref} />
                </>
              }
            />
            {saving ? (
              <Sheet
                title={t('item_page.save_as_preset')}
                onClose={() => {
                  setSaving(false);
                }}
                initialFocus="first-field"
              >
                <SavePresetForm
                  item={data}
                  mutation={savePreset}
                  onSaved={() => {
                    setSaving(false);
                  }}
                  onCancel={() => {
                    setSaving(false);
                  }}
                />
              </Sheet>
            ) : null}
            {stocking ? (
              <Sheet
                title={t('move_to_stock_form.move_to_stock')}
                onClose={() => {
                  setStocking(false);
                }}
                initialFocus="first-field"
              >
                <MoveToStockForm
                  places={stockPlaces}
                  current={data.stockPlaceId}
                  mutation={moveStock}
                  onSaved={() => {
                    setStocking(false);
                  }}
                  onCancel={() => {
                    setStocking(false);
                  }}
                />
              </Sheet>
            ) : null}
            {swapping ? (
              <SwapDeviceSheet
                item={data}
                placeLabel={
                  rackPos === '' ? (container?.name ?? '') : `${container?.name ?? ''} · ${rackPos}`
                }
                labelPath={labelPath}
                linkCount={itemLinkCount}
                feedCount={itemFeedCount}
                existingNames={property === undefined ? [] : itemNamesIn(property.rooms, data.id)}
                {...formContext}
                mutation={update}
                offersExport={mayWrite()}
                onClose={() => {
                  setSwapping(false);
                }}
              />
            ) : null}
            {moving ? (
              <Sheet
                title={t('move_item_form.move_item')}
                onClose={() => {
                  setMoving(false);
                }}
                initialFocus="first-field"
              >
                {tree.isPending ? <p>{t('move_node.loading_destinations')}</p> : null}
                <MoveItemForm
                  destinations={destinations}
                  hasPorts={portCapacity(data) !== null}
                  preview={preview}
                  mutation={move}
                  onSaved={() => {
                    setMoving(false);
                  }}
                  onCancel={() => {
                    setMoving(false);
                  }}
                />
              </Sheet>
            ) : null}
            <RecordPart
              section={section}
              parts={{
                connections: () => (
                  <QueriesState
                    queries={[tree, connections, power]}
                    what="links and power"
                    render={() =>
                      index === null ? null : (
                        <>
                          <ItemLinks
                            item={data}
                            tree={tree.data}
                            connections={connections.data?.connections ?? []}
                          />
                          <Columns
                            first={
                              <>
                                <PortGroups item={data} index={index} clientId={clientId ?? ''} />
                                <SwitchStack item={data} tree={tree.data} />
                                <PortParent item={data} index={index} />
                              </>
                            }
                            second={
                              <ItemPower
                                item={data}
                                tree={tree.data}
                                feeds={power.data?.feeds ?? []}
                              />
                            }
                          />
                        </>
                      )
                    }
                  />
                ),
                files: () => (
                  <>
                    <RecordFiles type="item" id={data.id} />
                    <Section title={t('item_page.config_history')}>
                      <ConfigDiff itemId={data.id} />
                    </Section>
                  </>
                ),
                history: () => (
                  <>
                    <ServiceHistory itemId={data.id} />
                    <RecordHistory type="item" id={data.id} />
                  </>
                ),
              }}
              overview={
                <PageLayout aside={<RecordAside type="item" id={id} />}>
                  <Section title={t('service_request_form.details')}>
                    <DetailsView item={data} wlans={wlans.data?.wlans} />
                  </Section>
                  <Credentials itemId={data.id} itemName={data.name} status={credentials} />
                  {holder ? (
                    <Section
                      title={t('item_page.contents')}
                      count={held.length}
                      addLabel={t('item_page.add_item')}
                      // Held devices are added through the rack the holder sits in.
                      addWrite={{ method: 'POST', path: `/api/racks/${data.rackId ?? ''}/items` }}
                      wideSheet
                      addForm={(close) => (
                        <ItemForm
                          inRack
                          parentItemId={data.id}
                          presets={presets}
                          existingNames={property === undefined ? [] : itemNamesIn(property.rooms)}
                          {...formContext}
                          mutation={createHeld}
                          submitLabel={t('item_page.add_item')}
                          onSaved={close}
                          onCancel={close}
                        />
                      )}
                    >
                      {held.length === 0 ? (
                        <div className={surfaces['empty']}>
                          <Icon name={itemIcon(data.type)} size="1.5rem" />
                          <p>
                            {t('item_page.nothing_in_it_yet_add')} {kindWord(data.type)}.
                          </p>
                        </div>
                      ) : (
                        <ul className={surfaces['rows']} aria-label={t('item_page.contents')}>
                          {held.map((entry) => (
                            <li key={entry.id} className={surfaces['row']}>
                              <Link className={styles['held']} href={nodeHref('item', entry.id)}>
                                <DeviceIcon
                                  type={entry.type}
                                  make={entry.make}
                                  model={entry.model}
                                  pictures={pictures}
                                />
                                <span>{entry.name}</span>
                                <span className={styles['muted']}>
                                  {ITEM_TYPE_DEFINITIONS[entry.type].label}
                                </span>
                              </Link>
                            </li>
                          ))}
                        </ul>
                      )}
                    </Section>
                  ) : null}
                  {purchase.length === 0 ? null : (
                    <Section title={t('item_page.purchase_and_lifecycle')}>
                      <Facts facts={purchase} />
                    </Section>
                  )}
                </PageLayout>
              }
            />
          </>
        );
      }}
    />
  );
}
