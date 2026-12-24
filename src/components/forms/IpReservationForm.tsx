// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import {
  IP_RESERVATION_FIELD_LABELS,
  type IpReservationInput,
  ipReservationInputSchema,
} from '../../../shared/schemas/ip.ts';
import { t } from '../../i18n/index.ts';
import { TextField } from '../form/fields.tsx';
import { FormFrame } from '../form/FormFrame.tsx';
import { type FormMutation, useEntityForm } from '../form/use-submit.ts';

// One address set aside inside a subnet, which is also how a DHCP reservation
// is recorded: the same row with the MAC filled in. The device is optional —
// half the point of a reservation is holding an address for something that is
// not installed yet. (The rack's own ReservationForm, beside this one, reserves
// units rather than addresses.)

/** The row as the form holds it; the device is '' rather than null while unset. */
export interface IpReservationFormValues {
  readonly address: string;
  readonly purpose: string;
  readonly itemId: string;
  readonly mac: string;
  readonly notes: string;
}

interface IpReservationFormProps {
  readonly initial?: IpReservationFormValues | undefined;
  readonly mutation: FormMutation<IpReservationInput>;
  readonly submitLabel: string;
  readonly onSaved: () => void;
  readonly onCancel?: (() => void) | undefined;
}

const EMPTY: IpReservationFormValues = {
  address: '',
  purpose: '',
  itemId: '',
  mac: '',
  notes: '',
};

export function IpReservationForm({
  initial,
  mutation,
  submitLabel,
  onSaved,
  onCancel,
}: IpReservationFormProps) {
  const [values, setValues] = useState<IpReservationFormValues>(initial ?? EMPTY);
  const frame = useEntityForm(
    ipReservationInputSchema,
    mutation,
    { ...values, itemId: values.itemId === '' ? null : values.itemId },
    onSaved,
  );
  const { errors } = frame;
  const set = (key: keyof IpReservationFormValues) => (value: string) => {
    setValues((previous) => ({ ...previous, [key]: value }));
  };
  return (
    <FormFrame {...frame} submitLabel={submitLabel} onCancel={onCancel}>
      <TextField
        label={IP_RESERVATION_FIELD_LABELS.address}
        value={values.address}
        onChange={set('address')}
        error={errors['address']}
        required
        placeholder="10.0.20.50"
        hint={t('ip_reservation_form.one_address_of_this_subnet')}
      />
      <TextField
        label={IP_RESERVATION_FIELD_LABELS.purpose}
        value={values.purpose}
        onChange={set('purpose')}
        error={errors['purpose']}
        hint={t('ip_reservation_form.held_for_the_new_nvr')}
      />
      <TextField
        label={IP_RESERVATION_FIELD_LABELS.mac}
        value={values.mac}
        onChange={set('mac')}
        error={errors['mac']}
        placeholder={t('extra_macs_editor.aa_bb_cc_dd_ee')}
        hint={t('ip_reservation_form.fill_this_in_when_the')}
      />
      <TextField
        label={IP_RESERVATION_FIELD_LABELS.notes}
        value={values.notes}
        onChange={set('notes')}
        error={errors['notes']}
        multiline
      />
    </FormFrame>
  );
}
