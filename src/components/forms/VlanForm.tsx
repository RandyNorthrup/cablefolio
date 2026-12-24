// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { VLAN_TAG_MAX, VLAN_TAG_MIN } from '../../../shared/constants.ts';
import {
  VLAN_FIELD_LABELS,
  type VlanInput,
  vlanInputSchema,
} from '../../../shared/schemas/vlan.ts';
import { t } from '../../i18n/index.ts';
import fields from '../form/fields.module.css';
import { NumberField, TextField } from '../form/fields.tsx';
import { FormFrame } from '../form/FormFrame.tsx';
import { type FormMutation, useEntityForm } from '../form/use-submit.ts';

// One row of a client's VLAN table: the 802.1Q tag, what the VLAN is called,
// the subnets it carries in either family, their gateways, the DHCP range
// handed out of it, what it is for, and the notes beside that. The tag is a
// stepper so it can be nudged on a phone; every address is checked by the
// shared schema, which says what shape it wanted.

/** The row as typed: the tag is text until it is submitted. */
export interface VlanFormValues {
  readonly tag: string;
  readonly name: string;
  readonly subnet: string;
  readonly gateway: string;
  readonly subnet6: string;
  readonly gateway6: string;
  readonly dhcpStart: string;
  readonly dhcpEnd: string;
  readonly purpose: string;
  readonly notes: string;
}

interface VlanFormProps {
  readonly initial?: VlanFormValues | undefined;
  readonly mutation: FormMutation<VlanInput>;
  readonly submitLabel: string;
  readonly onSaved: () => void;
  readonly onCancel?: (() => void) | undefined;
}

const EMPTY: VlanFormValues = {
  tag: '',
  name: '',
  subnet: '',
  gateway: '',
  subnet6: '',
  gateway6: '',
  dhcpStart: '',
  dhcpEnd: '',
  purpose: '',
  notes: '',
};

/** Below VLAN_TAG_MIN, so text that is not a whole number is refused with the range. */
const NOT_A_TAG = 0;

function tagNumber(text: string): number {
  const digits = text.trim();
  return /^\d+$/u.test(digits) ? Number(digits) : NOT_A_TAG;
}

export function VlanForm({ initial, mutation, submitLabel, onSaved, onCancel }: VlanFormProps) {
  const [values, setValues] = useState<VlanFormValues>(initial ?? EMPTY);
  const frame = useEntityForm(
    vlanInputSchema,
    mutation,
    { ...values, tag: tagNumber(values.tag) },
    onSaved,
  );
  const { errors } = frame;
  const set = (key: keyof VlanFormValues) => (value: string) => {
    setValues((previous) => ({ ...previous, [key]: value }));
  };
  return (
    <FormFrame {...frame} submitLabel={submitLabel} onCancel={onCancel}>
      <div className={fields['pairs']}>
        <NumberField
          label={VLAN_FIELD_LABELS.tag}
          value={values.tag}
          onChange={set('tag')}
          error={errors['tag']}
          min={VLAN_TAG_MIN}
          max={VLAN_TAG_MAX}
          hint={`The 802.1Q tag, ${String(VLAN_TAG_MIN)}–${String(VLAN_TAG_MAX)}`}
        />
        <TextField
          label={VLAN_FIELD_LABELS.name}
          value={values.name}
          onChange={set('name')}
          error={errors['name']}
          required
        />
        <TextField
          label={VLAN_FIELD_LABELS.subnet}
          value={values.subnet}
          onChange={set('subnet')}
          error={errors['subnet']}
          placeholder="10.0.20.0/24"
          hint={t('vlan_form.the_network_in_cidr_form')}
        />
        <TextField
          label={VLAN_FIELD_LABELS.gateway}
          value={values.gateway}
          onChange={set('gateway')}
          error={errors['gateway']}
          placeholder="10.0.20.1"
        />
        <TextField
          label={VLAN_FIELD_LABELS.subnet6}
          value={values.subnet6}
          onChange={set('subnet6')}
          error={errors['subnet6']}
          placeholder={t('vlan_form.2001_db8_20_64')}
          hint={t('vlan_form.the_ipv6_network_when_the')}
        />
        <TextField
          label={VLAN_FIELD_LABELS.gateway6}
          value={values.gateway6}
          onChange={set('gateway6')}
          error={errors['gateway6']}
          placeholder={t('vlan_form.2001_db8_20_1')}
        />
        <TextField
          label={VLAN_FIELD_LABELS.dhcpStart}
          value={values.dhcpStart}
          onChange={set('dhcpStart')}
          error={errors['dhcpStart']}
          placeholder="10.0.20.100"
          hint={t('vlan_form.the_first_address_the_router')}
        />
        <TextField
          label={VLAN_FIELD_LABELS.dhcpEnd}
          value={values.dhcpEnd}
          onChange={set('dhcpEnd')}
          error={errors['dhcpEnd']}
          placeholder="10.0.20.200"
        />
      </div>
      <TextField
        label={VLAN_FIELD_LABELS.purpose}
        value={values.purpose}
        onChange={set('purpose')}
        error={errors['purpose']}
        hint={t('vlan_form.cameras_guest_wi_fi_voice')}
      />
      <TextField
        label={VLAN_FIELD_LABELS.notes}
        value={values.notes}
        onChange={set('notes')}
        error={errors['notes']}
        multiline
        hint={t('vlan_form.what_routes_into_it_which')}
      />
    </FormFrame>
  );
}
