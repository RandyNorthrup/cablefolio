// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  CENTS_PER_UNIT,
  CURRENCY_DECIMALS,
  DEFAULT_PORT_MODE,
  DEFAULT_PORT_POE_MODE,
} from '../../../shared/constants.ts';
import {
  type Cassette,
  type Extra,
  hasTransceiver,
  isCassetteList,
  isTextChoice,
  isWlanList,
  ITEM_TYPE_DEFINITIONS,
  type ItemType,
  type Port,
  portEnabled,
  portMode,
  portPoeMode,
  portPositions,
  type Transceiver,
} from '../../../shared/item-types.ts';
import { isRadioList } from '../../../shared/radio.ts';
import { customValuesSchema, type CustomValues } from '../../../shared/schemas/custom-type.ts';
import {
  DEFAULT_ITEM_STATUS,
  type ExtraMac,
  type Item,
  type ItemFace,
  type ItemInput,
  type ItemStatus,
} from '../../../shared/schemas/item.ts';
import {
  templateLayoutSchema,
  type TemplateLayout,
} from '../../../shared/schemas/template-layout.ts';
import { isWanList, wanText } from '../../../shared/wan.ts';
import type { ItemPreset, ItemPresetInput } from '../../../shared/schemas/item-preset.ts';

// Form state for an item is all strings and booleans (what inputs hold);
// this module converts between that and the typed `ItemInput` the API
// wants, using the registry so a number field becomes a number and an
// empty number field is omitted rather than sent as 0.

export interface PortRow {
  readonly number: string;
  readonly label: string;
  readonly vlan: string;
  readonly connectedTo: string;
  readonly poe: boolean;
  /** Watts as typed; blank means none. */
  readonly poeWatts: string;
  /** The physical connector, a PORT_CONNECTORS value or '' for none. */
  readonly connector: string;
  /** The link speed, a PORT_SPEEDS value or '' for none. */
  readonly speed: string;
  /** The duplex, a PORT_DUPLEXES value or '' for none. */
  readonly duplex: string;
  /** Whether the port is enabled; true unless disabled. */
  readonly enabled: boolean;
  /** access or trunk. */
  readonly mode: string;
  /** The tagged VLANs of a trunk, as typed. */
  readonly taggedVlans: string;
  /** The PoE mode, a PORT_POE_MODES value. */
  readonly poeMode: string;
  /** How many positions the port fans out to, as typed; blank or '1' is a plain port. */
  readonly positions: string;
  /** The transceiver in the port's cage, each field as typed; all blank for none. */
  readonly module: Transceiver;
}

/** A port with no module recorded: every field blank. */
export const EMPTY_TRANSCEIVER: Transceiver = {
  standard: '',
  partNumber: '',
  serial: '',
  wavelength: '',
  vendor: '',
};

/** A WAN link as typed: every cell a string. */
export interface WanRow {
  readonly label: string;
  readonly isp: string;
  readonly mode: string;
  readonly ipAddress: string;
  readonly gateway: string;
  readonly vlan: string;
  readonly interfaceName: string;
  readonly accountNumber: string;
  readonly supportPhone: string;
  /** The circuit this link lands on, by id; '' when not recorded. */
  readonly circuitId: string;
}

/** A radio as typed: every cell a string, the band and width from their lists. */
export interface RadioRow {
  readonly band: string;
  readonly channel: string;
  readonly width: string;
  readonly txPower: string;
}

export type DetailValue =
  | string
  | boolean
  | CustomValues
  | TemplateLayout
  | readonly string[]
  | readonly PortRow[]
  | readonly WanRow[]
  | readonly RadioRow[]
  | readonly Cassette[];

/** A `multi` field's chosen words. */
export function isWordList(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === 'string');
}

export interface ItemFormState {
  readonly type: ItemType;
  readonly name: string;
  readonly identifier: string;
  readonly make: string;
  readonly model: string;
  readonly serial: string;
  readonly ipAddress: string;
  readonly macAddress: string;
  /** The device's other MACs, as typed; checked and formatted on save. */
  readonly extraMacs: readonly ExtraMac[];
  readonly firmware: string;
  readonly locationNote: string;
  readonly status: ItemStatus;
  /** Dates as a date input holds them ('YYYY-MM-DD'); empty means not set. */
  readonly purchasedOn: string;
  readonly installedOn: string;
  readonly warrantyEnds: string;
  readonly supportEnds: string;
  readonly supplier: string;
  readonly orderRef: string;
  /** The purchase details; the two dates read like the four above. */
  readonly operationStart: string;
  readonly decommissionedOn: string;
  /** What it cost, as typed in whole units of the account's currency; '' when unknown. */
  readonly cost: string;
  readonly poNumber: string;
  /** The vendor as one of the client's contacts; '' when it is only a name. */
  readonly supplierContactId: string;
  readonly details: Readonly<Record<string, DetailValue>>;
  readonly extras: readonly Extra[];
  /** Height in rack units as typed; empty means not set. */
  readonly units: string;
  readonly parentItemId: string | null;
  /**
   * The device this hangs off and its port. The item form has no field for
   * them, so they are carried through untouched — set and cleared on the device
   * page — and an edit preserves whatever was there.
   */
  readonly portParentItemId: string | null;
  readonly portParentPort: number | null;
  /** Which rack face it sits on. */
  readonly face: ItemFace;
  /** Whether it takes the full depth of the rack. */
  readonly fullDepth: boolean;
}

export const EMPTY_PORT_ROW: PortRow = {
  number: '',
  label: '',
  vlan: '',
  connectedTo: '',
  poe: false,
  poeWatts: '',
  connector: '',
  speed: '',
  duplex: '',
  enabled: true,
  mode: DEFAULT_PORT_MODE,
  taggedVlans: '',
  poeMode: DEFAULT_PORT_POE_MODE,
  positions: '',
  module: EMPTY_TRANSCEIVER,
};

export const EMPTY_WAN_ROW: WanRow = {
  label: '',
  isp: '',
  mode: '',
  ipAddress: '',
  gateway: '',
  vlan: '',
  interfaceName: '',
  accountNumber: '',
  supportPhone: '',
  circuitId: '',
};

export const EMPTY_RADIO_ROW: RadioRow = { band: '', channel: '', width: '', txPower: '' };

function isPortArray(value: unknown): value is readonly Port[] {
  return Array.isArray(value);
}

/** A row with nothing typed in any cell (a WAN, a radio) is nothing; it is left out. */
function isBlankRow(row: RadioRow | WanRow): boolean {
  return Object.values(row).every((cell) => cell === '');
}

/** A date input's value from a stored date, or blank when there is none. */
function dateText(date: string | null): string {
  return date ?? '';
}

/** A stored date from a date input's value: blank means not set. */
function dateValue(text: string): string | null {
  return text.trim() === '' ? null : text.trim();
}

/**
 * A cost as the field shows it: whole units of the account's currency with two
 * decimals, from the cents it is stored in. Money is stored in cents so a sum
 * of costs cannot drift, and converted only at this edge.
 */
function centsText(cents: number | null): string {
  return cents === null ? '' : (cents / CENTS_PER_UNIT).toFixed(CURRENCY_DECIMALS);
}

/**
 * The cost in whole cents from what was typed, or null when the field is
 * blank or holds something that is not a number. A figure that is not one is
 * not a cost, and is not stored as zero.
 */
function centsValue(text: string): number | null {
  const typed = text.trim();
  if (typed === '') {
    return null;
  }
  const value = Number(typed);
  return Number.isFinite(value) && value >= 0 ? Math.round(value * CENTS_PER_UNIT) : null;
}

/**
 * Form state for a new item of `type`, or seeded from what is known of one:
 * a whole item when editing, and only the model's facts when a preset is
 * the seed. Anything the seed leaves out starts blank.
 */
export function initialItemState(type: ItemType, item?: Partial<Item>): ItemFormState {
  const details: Record<string, DetailValue> = {};
  for (const field of ITEM_TYPE_DEFINITIONS[type].fields) {
    const stored = item?.details?.[field.key];
    switch (field.kind) {
      case 'text': {
        details[field.key] = typeof stored === 'string' ? stored : '';
        break;
      }
      case 'number': {
        details[field.key] = typeof stored === 'number' ? String(stored) : '';
        break;
      }
      case 'choice': {
        const fromStored =
          typeof stored === 'number' ? String(stored) : typeof stored === 'string' ? stored : '';
        // A required choice (a switch's port count) can never be blank: fall
        // back to its first option so "no ports" is not a state a switch has.
        const first = field.options?.[0];
        details[field.key] =
          fromStored === '' && field.required === true && first !== undefined
            ? String(first)
            : fromStored;
        break;
      }
      case 'multi': {
        details[field.key] = isWordList(stored) ? [...stored] : [];
        break;
      }
      case 'boolean': {
        details[field.key] = stored === true;
        break;
      }
      case 'ports': {
        details[field.key] = isPortArray(stored)
          ? stored.map((port) => ({
              number: String(port.number),
              label: port.label,
              vlan: port.vlan,
              connectedTo: port.connectedTo,
              poe: port.poe,
              poeWatts: port.poeWatts === undefined ? '' : String(port.poeWatts),
              connector: port.connector ?? '',
              speed: port.speed ?? '',
              duplex: port.duplex ?? '',
              enabled: portEnabled(port),
              mode: portMode(port),
              taggedVlans: port.taggedVlans ?? '',
              poeMode: portPoeMode(port),
              positions: port.positions === undefined ? '' : String(portPositions(port)),
              module: port.module === undefined ? EMPTY_TRANSCEIVER : { ...port.module },
            }))
          : [];
        break;
      }
      case 'cassettes': {
        details[field.key] = isCassetteList(stored)
          ? stored.map((cassette) => ({ ...cassette }))
          : [];
        break;
      }
      case 'wans': {
        details[field.key] = isWanList(stored)
          ? stored.map((wan) => ({
              ...wan,
              accountNumber: wanText(wan.accountNumber),
              supportPhone: wanText(wan.supportPhone),
              circuitId: wanText(wan.circuitId),
            }))
          : [];
        break;
      }
      case 'radios': {
        details[field.key] = isRadioList(stored) ? stored.map((radio) => ({ ...radio })) : [];
        break;
      }
      case 'wlans': {
        // The WLANs a device broadcasts are ids from its client's table;
        // anything else stored here is not a list of them.
        details[field.key] = isWlanList(stored) ? [...stored] : [];
        break;
      }
      case 'wlan': {
        details[field.key] = typeof stored === 'string' ? stored : '';
        break;
      }
    }
  }
  const customType = item?.details?.['customType'];
  if (typeof customType === 'string') details['customType'] = customType;
  const custom = item?.details?.['custom'];
  if (custom !== undefined) details['custom'] = customValuesSchema.parse(custom);
  const layout = item?.details?.['templateLayout'];
  if (layout !== undefined) details['templateLayout'] = templateLayoutSchema.parse(layout);
  return {
    type,
    name: item?.name ?? '',
    identifier: item?.identifier ?? '',
    make: item?.make ?? '',
    model: item?.model ?? '',
    serial: item?.serial ?? '',
    ipAddress: item?.ipAddress ?? '',
    macAddress: item?.macAddress ?? '',
    extraMacs: item?.extraMacs ?? [],
    firmware: item?.firmware ?? '',
    locationNote: item?.locationNote ?? '',
    status: item?.status ?? DEFAULT_ITEM_STATUS,
    purchasedOn: dateText(item?.purchasedOn ?? null),
    installedOn: dateText(item?.installedOn ?? null),
    warrantyEnds: dateText(item?.warrantyEnds ?? null),
    supportEnds: dateText(item?.supportEnds ?? null),
    supplier: item?.supplier ?? '',
    orderRef: item?.orderRef ?? '',
    operationStart: dateText(item?.operationStart ?? null),
    decommissionedOn: dateText(item?.decommissionedOn ?? null),
    cost: centsText(item?.costCents ?? null),
    poNumber: item?.poNumber ?? '',
    supplierContactId: item?.supplierContactId ?? '',
    details,
    extras: item?.extras ?? [],
    units: item?.units === null || item?.units === undefined ? '' : String(item.units),
    parentItemId: item?.parentItemId ?? null,
    portParentItemId: item?.portParentItemId ?? null,
    portParentPort: item?.portParentPort ?? null,
    face: item?.face ?? 'front',
    fullDepth: item?.fullDepth ?? false,
  };
}

/**
 * The same state with a preset's model facts filled in: its type, make,
 * model, height, typed details, and extra fields. What names this one
 * device — the name, serial, addresses, firmware, lifecycle — is left
 * exactly as typed, since a preset says nothing about it.
 */
export function fromPreset(state: ItemFormState, preset: ItemPreset): ItemFormState {
  const details = { ...preset.details };
  delete details['templateLayout'];
  if (preset.layout != null) details['templateLayout'] = structuredClone(preset.layout);
  const typed = initialItemState(preset.type, {
    details,
    extras: [...preset.extras],
  });
  return {
    ...state,
    type: preset.type,
    make: preset.make,
    model: preset.model,
    units:
      (preset.layout?.heightU ?? preset.units) === null
        ? ''
        : String(preset.layout?.heightU ?? preset.units),
    details: typed.details,
    extras: typed.extras,
  };
}

/** Same state, re-keyed for a different type; shared field values survive. */
export function retype(state: ItemFormState, type: ItemType): ItemFormState {
  const next = initialItemState(type);
  const details: Record<string, DetailValue> = { ...next.details };
  for (const key of ['customType', 'custom']) {
    if (state.details[key] !== undefined) details[key] = state.details[key];
  }
  const before = new Map(ITEM_TYPE_DEFINITIONS[state.type].fields.map((f) => [f.key, f.kind]));
  for (const field of ITEM_TYPE_DEFINITIONS[type].fields) {
    const previous = state.details[field.key];
    // A value carries over only between fields of one kind: a switch's
    // required port-count choice must not become a router's LAN-port count.
    if (previous !== undefined && before.get(field.key) === field.kind) {
      details[field.key] = previous;
    }
  }
  return { ...state, type, details };
}

/** Build the API payload; numbers parsed, empty numbers omitted. */
export function toItemInput(state: ItemFormState): ItemInput {
  const details: Record<string, unknown> = {};
  for (const key of ['customType', 'custom', 'templateLayout']) {
    if (state.details[key] !== undefined) details[key] = state.details[key];
  }
  for (const field of ITEM_TYPE_DEFINITIONS[state.type].fields) {
    const value = state.details[field.key];
    switch (field.kind) {
      case 'text': {
        if (typeof value === 'string' && value !== '') {
          details[field.key] = value;
        }
        break;
      }
      case 'number': {
        if (typeof value === 'string' && value.trim() !== '') {
          details[field.key] = Number(value);
        }
        break;
      }
      case 'choice': {
        if (typeof value === 'string' && value.trim() !== '') {
          details[field.key] = isTextChoice(field) ? value : Number(value);
        }
        break;
      }
      case 'multi': {
        if (isWordList(value) && value.length > 0) {
          details[field.key] = [...value];
        }
        break;
      }
      case 'boolean': {
        details[field.key] = value === true;
        break;
      }
      case 'ports': {
        if (isPortRows(value) && value.length > 0) {
          details[field.key] = value.map((row) => {
            const poeMode = row.poeMode === '' ? DEFAULT_PORT_POE_MODE : row.poeMode;
            const trunk = row.mode === 'trunk';
            return {
              number: Number(row.number),
              label: row.label,
              vlan: row.vlan,
              connectedTo: row.connectedTo,
              // `poe` stays the backward-compatible flag: on for any live mode.
              poe: poeMode !== DEFAULT_PORT_POE_MODE,
              // Each new field is left out at its default, so a port recorded
              // before it reads the same and the stored JSON stays lean.
              ...(row.poeWatts.trim() === '' ? {} : { poeWatts: Number(row.poeWatts) }),
              ...(row.connector === '' ? {} : { connector: row.connector }),
              ...(row.speed === '' ? {} : { speed: row.speed }),
              ...(row.duplex === '' ? {} : { duplex: row.duplex }),
              ...(row.enabled ? {} : { enabled: false }),
              ...(trunk ? { mode: 'trunk' } : {}),
              ...(trunk && row.taggedVlans.trim() !== ''
                ? { taggedVlans: row.taggedVlans.trim() }
                : {}),
              ...(poeMode === DEFAULT_PORT_POE_MODE ? {} : { poeMode }),
              // A single-position port leaves `positions` out, so a port
              // recorded before I2 reads the same and the JSON stays lean.
              ...(row.positions.trim() === '' || Number(row.positions) <= 1
                ? {}
                : { positions: Number(row.positions) }),
              // A module with every field blank is no module, so it is left out.
              ...(hasTransceiver(row.module) ? { module: trimmedTransceiver(row.module) } : {}),
            };
          });
        }
        break;
      }
      case 'cassettes': {
        const kept = isCassetteList(value) ? value.filter((row) => row.portCount >= 1) : [];
        if (kept.length > 0) {
          details[field.key] = kept.map((row) => ({ ...row }));
        }
        break;
      }
      case 'wans': {
        const kept = isWanRows(value) ? value.filter((row) => !isBlankRow(row)) : [];
        if (kept.length > 0) {
          details[field.key] = kept.map((row) => ({ ...row, vlan: row.vlan.trim() }));
        }
        break;
      }
      case 'radios': {
        const kept = isRadioRows(value) ? value.filter((row) => !isBlankRow(row)) : [];
        if (kept.length > 0) {
          details[field.key] = kept.map((row) => ({ ...row }));
        }
        break;
      }
      case 'wlans': {
        if (isWlanList(value) && value.length > 0) {
          details[field.key] = [...value];
        }
        break;
      }
      case 'wlan': {
        if (typeof value === 'string' && value !== '') {
          details[field.key] = value;
        }
        break;
      }
    }
  }
  const {
    details: _details,
    units,
    parentItemId,
    purchasedOn,
    installedOn,
    warrantyEnds,
    supportEnds,
    operationStart,
    decommissionedOn,
    cost,
    supplierContactId,
    ...rest
  } = state;
  return {
    ...rest,
    purchasedOn: dateValue(purchasedOn),
    installedOn: dateValue(installedOn),
    warrantyEnds: dateValue(warrantyEnds),
    supportEnds: dateValue(supportEnds),
    operationStart: dateValue(operationStart),
    decommissionedOn: dateValue(decommissionedOn),
    costCents: centsValue(cost),
    supplierContactId: supplierContactId === '' ? null : supplierContactId,
    details,
    extras: [...state.extras],
    extraMacs: state.extraMacs.map((entry) => ({ ...entry })),
    units: units.trim() === '' ? null : Number(units),
    parentItemId,
  };
}

/** A module as stored: every field trimmed, as the other port cells are. */
function trimmedTransceiver(module: Transceiver): Transceiver {
  return {
    standard: module.standard.trim(),
    partNumber: module.partNumber.trim(),
    serial: module.serial.trim(),
    wavelength: module.wavelength.trim(),
    vendor: module.vendor.trim(),
  };
}

export function isPortRows(value: DetailValue | undefined): value is readonly PortRow[] {
  return Array.isArray(value) && value.every((row) => typeof row === 'object' && 'poe' in row);
}

export function isWanRows(value: DetailValue | undefined): value is readonly WanRow[] {
  return Array.isArray(value) && value.every((row) => typeof row === 'object' && 'isp' in row);
}

export function isRadioRows(value: DetailValue | undefined): value is readonly RadioRow[] {
  return Array.isArray(value) && value.every((row) => typeof row === 'object' && 'band' in row);
}

/**
 * A model's vendor dates as the preset form holds them: the date inputs' text,
 * blank for none. They are the preset's own fields, never the item form's
 * support end, which belongs to one device.
 */
export interface ModelDatesText {
  readonly saleEnds: string;
  readonly supportEnds: string;
}

/**
 * The preset fields out of the item form's state: what a model has, under
 * the name the preset is saved as, with the model's vendor dates from the
 * preset form's own fields. Nothing that names one device travels with it,
 * because nothing that names one device is read here — the state's own
 * lifecycle dates included.
 */
export function toPresetInput(
  name: string,
  state: ItemFormState,
  dates: ModelDatesText,
): ItemPresetInput {
  const { type, make, model, units, details, extras } = toItemInput(state);
  return {
    name,
    type,
    make,
    model,
    units,
    details,
    extras,
    saleEnds: dateValue(dates.saleEnds),
    supportEnds: dateValue(dates.supportEnds),
  };
}

function isCustomDraftMap(value: unknown): value is CustomValues {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.values(value).every(
      (entry: unknown) =>
        typeof entry === 'string' || typeof entry === 'number' || typeof entry === 'boolean',
    )
  );
}

/** Draft strings remain editable past a limit; the submit schema reports the error. */
export function draftCustomValues(value: unknown): CustomValues {
  if (value === undefined) return {};
  if (isCustomDraftMap(value)) return value;
  throw new TypeError('Custom field draft values must be text, numbers, or booleans');
}
