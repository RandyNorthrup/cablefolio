// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useMemo, useState } from 'react';
import * as z from 'zod/mini';
import { ITEM_FACES } from '../../../shared/constants.ts';
import { nextItemName } from '../../../shared/item-names.ts';
import {
  isRackOnly,
  ITEM_TYPE_DEFINITIONS,
  ITEM_TYPES,
  itemTypeSchema,
  RACK_ITEM_TYPES,
} from '../../../shared/item-types.ts';
import {
  duplicateNotice,
  findItemDuplicates,
  formatMac,
  type ItemDuplicateCandidate,
} from '../../../shared/network.ts';
import { vendorForMac } from '../../../shared/oui.ts';
import { customAssignmentIssues, customValuesSchema } from '../../../shared/schemas/custom-type.ts';
import {
  ITEM_FACE_LABELS,
  itemFaceSchema,
  ITEM_STATUS_LABELS,
  ITEM_STATUSES,
  itemFormSchema,
  itemStatusSchema,
  type Item,
  type ItemInput,
} from '../../../shared/schemas/item.ts';
import { useCustomTypes } from '../../api/custom-types.ts';
import { t } from '../../i18n/index.ts';
import fields from '../form/fields.module.css';
import { CheckboxField, SelectField, TextField } from '../form/fields.tsx';
import { FormFrame } from '../form/FormFrame.tsx';
import { IdentifierField } from '../form/IdentifierField.tsx';
import { useDirty } from '../form/use-dirty.ts';
import { type FormMutation, useSubmit } from '../form/use-submit.ts';
import { firstErrorUnder } from '../form/validation.ts';
import { CustomFields } from './CustomFields.tsx';
import { DetailsFields } from './DetailsFields.tsx';
import editor from './editor.module.css';
import { ExtraMacsEditor } from './ExtraMacsEditor.tsx';
import { ExtrasEditor } from './ExtrasEditor.tsx';
import {
  type DetailValue,
  draftCustomValues,
  fromPreset,
  initialItemState,
  type ItemFormState,
  retype,
  toItemInput,
} from './item-form-state.ts';
import { UnitsField } from './UnitsField.tsx';
import type { Circuit } from '../../../shared/schemas/circuit.ts';
import type { Contact } from '../../../shared/schemas/contact.ts';
import type { ItemPreset } from '../../../shared/schemas/item-preset.ts';
import type { Vlan } from '../../../shared/schemas/vlan.ts';
import type { Wlan } from '../../../shared/schemas/wlan.ts';

/** The lifecycle dates, in the order the form asks for them. */
const LIFECYCLE_DATES: readonly {
  readonly key:
    | 'purchasedOn'
    | 'installedOn'
    | 'operationStart'
    | 'warrantyEnds'
    | 'supportEnds'
    | 'decommissionedOn';
  readonly label: string;
}[] = [
  { key: 'purchasedOn', label: 'Purchased' },
  { key: 'installedOn', label: 'Installed on' },
  // The day it went into service and the day it came out, in the order a life
  // runs: bought, fitted, live, covered, supported, retired.
  { key: 'operationStart', label: 'In service from' },
  { key: 'warrantyEnds', label: 'Warranty ends' },
  { key: 'supportEnds', label: 'Support ends' },
  { key: 'decommissionedOn', label: 'Decommissioned' },
];

/**
 * What a barcode read off the equipment's own label becomes in the field.
 * A serial is whatever the label says, trimmed; a MAC is put into the one
 * shape the app stores, and a reading that is not a MAC at all is kept as
 * it came for the person to correct rather than thrown away.
 */
function scannedSerial(scanned: string): string {
  return scanned.trim();
}

function scannedMac(scanned: string): string {
  return formatMac(scanned) ?? scanned.trim();
}

/**
 * What the MAC field says under itself: the maker the address's own prefix
 * names once three octets are typed or scanned, and otherwise the plain
 * instruction. The hint never fills the Make field in — the person reads the
 * suggestion and types it, so nothing is written that nobody chose.
 */
function macHint(mac: string): string {
  const vendor = vendorForMac(mac);
  return vendor === null
    ? 'Six pairs of hex digits; scanning a label fills it in'
    : `Looks like ${vendor}`;
}

interface ItemFormProps {
  /** Rack containers accept every type; rooms exclude rack-only parts. */
  readonly inRack: boolean;
  readonly item?: Item | undefined;
  /** Every item name at the property, for the generated-name preview. */
  readonly existingNames?: readonly string[] | undefined;
  /** Other devices at the property, for live duplicate IP/MAC/serial notices. */
  readonly existingItems?: readonly ItemDuplicateCandidate[] | undefined;
  /** The shelf or drawer a new item goes inside. */
  readonly parentItemId?: string | null | undefined;
  /**
   * Saved device models to start from, offered while adding. Editing an
   * existing device does not offer them: a preset fills a whole device in,
   * which is not what changing one field is for.
   */
  readonly presets?: readonly ItemPreset[] | undefined;
  /** The property's VLAN table, offered where a tag is typed (the WAN links). */
  readonly vlans?: readonly Vlan[] | undefined;
  /** The client's WLAN table: what an AP broadcasts, what a wireless port joined. */
  readonly wlans?: readonly Wlan[] | undefined;
  /** The client's circuits, offered on a gateway's WAN links. */
  readonly circuits?: readonly Circuit[] | undefined;
  /** Manufacturers already used, offered as suggestions on the make field. */
  readonly makes?: readonly string[] | undefined;
  /**
   * The client's contacts, so the vendor can be one of them. Left out, the
   * field is not offered at all and whatever vendor contact the device already
   * has is carried through untouched — better than a picker that cannot show
   * the name it holds.
   */
  readonly contacts?: readonly Contact[] | undefined;
  readonly mutation: FormMutation<ItemInput>;
  readonly submitLabel: string;
  readonly onSaved: () => void;
  readonly onCancel?: (() => void) | undefined;
}

/** The types to choose from: rack gear leads in a rack, and rack-only parts stay out of a room. */
function typeOptions(inRack: boolean) {
  const types = inRack ? RACK_ITEM_TYPES : ITEM_TYPES.filter((type) => !isRackOnly(type));
  return types.map((type) => ({
    value: type,
    label: ITEM_TYPE_DEFINITIONS[type].label,
  }));
}

export function ItemForm({
  inRack,
  item,
  existingNames = [],
  existingItems = [],
  parentItemId,
  presets = [],
  vlans,
  wlans,
  circuits,
  makes = [],
  contacts,
  mutation,
  submitLabel,
  onSaved,
  onCancel,
}: ItemFormProps) {
  const [state, setState] = useState<ItemFormState>(() => ({
    ...initialItemState(item?.type ?? (inRack ? 'switch' : 'access_point'), item),
    parentItemId: parentItemId ?? item?.parentItemId ?? null,
  }));
  const types = useCustomTypes();
  const schema = itemFormSchema.check(
    z.superRefine<ItemInput>((input, context) => {
      const id =
        typeof input.details['customType'] === 'string' ? input.details['customType'] : null;
      const definition = types.data?.types.find((entry) => entry.id === id) ?? null;
      const previous = item?.details['customType'];
      const values = customValuesSchema.safeParse(input.details['custom'] ?? {});
      const issues = values.success
        ? customAssignmentIssues(
            definition,
            'item',
            id,
            values.data,
            typeof previous === 'string' ? previous : null,
          )
        : ['Custom fields contain an invalid value or exceed the allowed size'];
      if (issues.length > 0) context.addIssue({ code: 'custom', message: issues.join('; ') });
    }),
  );
  const { errors, pending, submit } = useSubmit(schema, mutation);
  const dirty = useDirty(state);

  const setField =
    (key: keyof Omit<ItemFormState, 'type' | 'status' | 'details' | 'extras' | 'extraMacs'>) =>
    (value: string) => {
      setState((previous) => ({ ...previous, [key]: value }));
    };
  const setStatus = (value: string) => {
    const parsed: unknown = value;
    const status = itemStatusSchema.parse(parsed);
    setState((previous) => ({ ...previous, status }));
  };
  const setFace = (value: string) => {
    const parsed: unknown = value;
    const face = itemFaceSchema.parse(parsed);
    setState((previous) => ({ ...previous, face }));
  };
  const setDetail = (key: string, value: DetailValue) => {
    setState((previous) => ({ ...previous, details: { ...previous.details, [key]: value } }));
  };
  const onTypeChange = (value: string) => {
    const parsed: unknown = value;
    const next = itemTypeSchema.parse(parsed);
    setState((previous) => retype(previous, next));
  };

  const startFrom = (id: string) => {
    const preset = presets.find((entry) => entry.id === id);
    if (preset !== undefined) {
      setState((previous) => fromPreset(previous, preset));
    }
  };

  const preview = nextItemName(state.type, existingNames);
  const duplicates = useMemo(
    () =>
      findItemDuplicates(
        { ipAddress: state.ipAddress, macAddress: state.macAddress, serial: state.serial },
        existingItems,
        item?.id,
      ),
    [state.ipAddress, state.macAddress, state.serial, existingItems, item?.id],
  );
  const offered = item === undefined ? presets : [];

  return (
    <FormFrame
      submitLabel={submitLabel}
      pending={pending}
      errors={errors}
      onSubmit={() => {
        submit(toItemInput(state), onSaved);
      }}
      onCancel={onCancel}
      dirty={dirty}
    >
      {offered.length === 0 ? null : (
        <SelectField
          label={t('item_form.start_from_preset')}
          value=""
          onChange={startFrom}
          options={[
            { value: '', label: 'Start from scratch' },
            ...offered.map((preset) => ({ value: preset.id, label: preset.name })),
          ]}
          hint={t('item_form.copies_this_model_and_its')}
        />
      )}
      {/* Short fields pair up where there is room; a field with a long
          hint or a long answer, and a list editor, keep the whole row. The
          order keeps every pair whole: a hole beside a lone field reads as
          a missing one. */}
      <div className={fields['pairs']}>
        <SelectField
          label={t('organization_platform_sections.type')}
          value={state.type}
          onChange={onTypeChange}
          options={typeOptions(inRack)}
          error={errors['type']}
        />
        <TextField
          label={t('port_groups.name')}
          value={state.name}
          onChange={setField('name')}
          error={errors['name']}
          placeholder={preview}
          hint={`Leave blank to call it "${preview}"`}
        />
      </div>
      <IdentifierField
        type={state.type}
        value={state.identifier}
        onChange={setField('identifier')}
        error={errors['identifier']}
      />

      <fieldset className={editor['group']}>
        <legend className={editor['legend']}>{t('devices_connections_panel.device')}</legend>
        {inRack && state.parentItemId === null ? (
          <>
            <div className={fields['pairs']}>
              <UnitsField
                value={state.units}
                onChange={(value) => {
                  setState((previous) => ({ ...previous, units: value }));
                }}
                error={errors['units']}
                hint={t('item_form.rack_units_the_device_takes')}
              />
              <SelectField
                label={t('rack_elevation.rack_face')}
                value={state.face}
                onChange={setFace}
                options={ITEM_FACES.map((face) => ({
                  value: face,
                  label: ITEM_FACE_LABELS[face],
                }))}
                error={errors['face']}
                hint={t('item_form.which_side_of_the_rack')}
              />
            </div>
            <CheckboxField
              label={t('item_form.full_depth_uses_both_faces')}
              checked={state.fullDepth}
              onChange={(next) => {
                setState((previous) => ({ ...previous, fullDepth: next }));
              }}
            />
          </>
        ) : null}
        <div className={fields['pairs']}>
          <TextField
            label={t('item_form.make')}
            value={state.make}
            onChange={setField('make')}
            error={errors['make']}
            list={makes}
          />
          <TextField
            label={t('item_form.model')}
            value={state.model}
            onChange={setField('model')}
            error={errors['model']}
          />
          <TextField
            label={t('item_form.serial_number')}
            value={state.serial}
            onChange={setField('serial')}
            error={errors['serial']}
            warning={duplicateNotice(duplicates.serial)}
            scan={scannedSerial}
            readAs="serial"
          />
          <TextField
            label={t('item_form.firmware')}
            value={state.firmware}
            onChange={setField('firmware')}
            error={errors['firmware']}
          />
          <TextField
            label={t('item_form.ip_address')}
            value={state.ipAddress}
            onChange={setField('ipAddress')}
            error={errors['ipAddress']}
            warning={duplicateNotice(duplicates.ipAddress)}
          />
          <TextField
            label={t('item_form.mac_address')}
            value={state.macAddress}
            onChange={setField('macAddress')}
            error={errors['macAddress']}
            warning={duplicateNotice(duplicates.macAddress)}
            scan={scannedMac}
            readAs="mac"
            hint={macHint(state.macAddress)}
          />
        </div>
        <ExtraMacsEditor
          macs={state.extraMacs}
          onChange={(extraMacs) => {
            setState((previous) => ({ ...previous, extraMacs }));
          }}
          error={firstErrorUnder(errors, 'extraMacs')}
        />
        <TextField
          label={t('item_form.physical_location')}
          value={state.locationNote}
          onChange={setField('locationNote')}
          error={errors['locationNote']}
          hint={t('item_form.where_exactly_it_is_mounted')}
        />
      </fieldset>

      <fieldset className={editor['group']}>
        <legend className={editor['legend']}>{t('item_form.lifecycle')}</legend>
        <SelectField
          label={t('connect_form.status')}
          value={state.status}
          onChange={setStatus}
          options={ITEM_STATUSES.map((status) => ({
            value: status,
            label: ITEM_STATUS_LABELS[status],
          }))}
          error={errors['status']}
          hint={t('item_form.installed_is_the_norm_anything')}
        />
        <div className={fields['pairs']}>
          {LIFECYCLE_DATES.map((date) => (
            <TextField
              key={date.key}
              label={date.label}
              type="date"
              value={state[date.key]}
              onChange={setField(date.key)}
              error={errors[date.key]}
            />
          ))}
          <TextField
            label={t('item_form.supplier')}
            value={state.supplier}
            onChange={setField('supplier')}
            error={errors['supplier']}
          />
          <TextField
            label={t('item_form.order_reference')}
            value={state.orderRef}
            onChange={setField('orderRef')}
            error={errors['orderRef']}
            hint={t('item_form.the_order_or_invoice_number')}
          />
          <TextField
            label={t('item_form.po_number')}
            value={state.poNumber}
            onChange={setField('poNumber')}
            error={errors['poNumber']}
          />
          <TextField
            label={t('item_form.cost')}
            value={state.cost}
            onChange={setField('cost')}
            inputMode="decimal"
            error={errors['costCents']}
            hint={t('item_form.what_it_cost_in_whole')}
          />
        </div>
        {contacts === undefined ? null : (
          <SelectField
            label={t('item_form.vendor_contact')}
            value={state.supplierContactId}
            onChange={setField('supplierContactId')}
            options={[
              { value: '', label: 'Not a contact' },
              ...contacts.map((contact) => ({
                value: contact.id,
                label: contact.role === '' ? contact.name : `${contact.name} (${contact.role})`,
              })),
            ]}
            error={errors['supplierContactId']}
            hint={t('item_form.one_of_the_client_s')}
          />
        )}
      </fieldset>

      <DetailsFields
        type={state.type}
        details={state.details}
        errors={errors}
        onChange={setDetail}
        vlans={vlans}
        wlans={wlans}
        circuits={circuits}
      />

      <CustomFields
        target="item"
        typeId={
          typeof state.details['customType'] === 'string' ? state.details['customType'] : null
        }
        values={draftCustomValues(state.details['custom'])}
        onChange={(customType, custom) => {
          setState((previous) => {
            const details = { ...previous.details };
            if (customType === null) {
              delete details['customType'];
              delete details['custom'];
            } else {
              details['customType'] = customType;
              details['custom'] = custom;
            }
            return { ...previous, details };
          });
        }}
      />
      <ExtrasEditor
        extras={state.extras}
        onChange={(extras) => {
          setState((previous) => ({ ...previous, extras }));
        }}
        error={firstErrorUnder(errors, 'extras')}
      />
    </FormFrame>
  );
}
