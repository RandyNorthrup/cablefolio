// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { WLAN_BANDS, WLAN_SECURITY_MODES } from '../../../shared/constants.ts';
import { type Vlan } from '../../../shared/schemas/vlan.ts';
import {
  WLAN_FIELD_LABELS,
  type WlanInput,
  wlanInputSchema,
} from '../../../shared/schemas/wlan.ts';
import { vlanLabel } from '../../../shared/vlan.ts';
import { t } from '../../i18n/index.ts';
import fields from '../form/fields.module.css';
import { CheckboxField, SelectField, TextField } from '../form/fields.tsx';
import { FormFrame } from '../form/FormFrame.tsx';
import { type FormMutation, useEntityForm } from '../form/use-submit.ts';

// One row of a client's WLAN table: the SSID, the band it is broadcast on, how
// it is secured, the VLAN it lands on, and whether it is hidden. The VLAN
// picker offers the client's own table, so a WLAN can only map to a VLAN that
// is recorded; no passphrase is asked for, because a key is a secret and
// secrets are sealed elsewhere or not kept at all.

/** The row as the form holds it; the VLAN is '' rather than null while unset. */
export interface WlanFormValues {
  readonly ssid: string;
  readonly band: string;
  readonly security: string;
  readonly vlanId: string;
  readonly hidden: boolean;
  readonly notes: string;
}

interface WlanFormProps {
  readonly initial?: WlanFormValues | undefined;
  /** The client's VLANs, offered as what this WLAN lands on. */
  readonly vlans?: readonly Vlan[] | undefined;
  readonly mutation: FormMutation<WlanInput>;
  readonly submitLabel: string;
  readonly onSaved: () => void;
  readonly onCancel?: (() => void) | undefined;
}

const EMPTY: WlanFormValues = {
  ssid: '',
  band: '',
  security: '',
  vlanId: '',
  hidden: false,
  notes: '',
};

export function WlanForm({
  initial,
  vlans = [],
  mutation,
  submitLabel,
  onSaved,
  onCancel,
}: WlanFormProps) {
  const [values, setValues] = useState<WlanFormValues>(initial ?? EMPTY);
  const frame = useEntityForm(
    wlanInputSchema,
    mutation,
    { ...values, vlanId: values.vlanId === '' ? null : values.vlanId },
    onSaved,
  );
  const { errors } = frame;
  const set =
    <K extends keyof WlanFormValues>(key: K) =>
    (value: WlanFormValues[K]) => {
      setValues((previous) => ({ ...previous, [key]: value }));
    };
  return (
    <FormFrame {...frame} submitLabel={submitLabel} onCancel={onCancel}>
      <TextField
        label={WLAN_FIELD_LABELS.ssid}
        value={values.ssid}
        onChange={set('ssid')}
        error={errors['ssid']}
        required
        hint={t('wlan_form.the_network_name_as_it')}
      />
      <div className={fields['pairs']}>
        <SelectField
          label={WLAN_FIELD_LABELS.band}
          value={values.band}
          onChange={set('band')}
          options={[
            { value: '', label: 'Not set' },
            ...WLAN_BANDS.map((band) => ({ value: band, label: band })),
          ]}
          error={errors['band']}
        />
        <SelectField
          label={WLAN_FIELD_LABELS.security}
          value={values.security}
          onChange={set('security')}
          options={[
            { value: '', label: 'Not set' },
            ...WLAN_SECURITY_MODES.map((mode) => ({ value: mode, label: mode })),
          ]}
          error={errors['security']}
        />
        <SelectField
          label={WLAN_FIELD_LABELS.vlanId}
          value={values.vlanId}
          onChange={set('vlanId')}
          options={[
            { value: '', label: 'No VLAN' },
            ...vlans.map((vlan) => ({ value: vlan.id, label: vlanLabel(vlan) })),
          ]}
          error={errors['vlanId']}
        />
        <CheckboxField
          label={WLAN_FIELD_LABELS.hidden}
          checked={values.hidden}
          onChange={set('hidden')}
        />
      </div>
      <TextField
        label={WLAN_FIELD_LABELS.notes}
        value={values.notes}
        onChange={set('notes')}
        error={errors['notes']}
        multiline
        hint={t('wlan_form.what_joins_it_which_controller')}
      />
    </FormFrame>
  );
}
