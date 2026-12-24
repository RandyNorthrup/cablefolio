// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { CENTS_PER_UNIT, CIRCUIT_HANDOFFS } from '../../../shared/constants.ts';
import {
  CIRCUIT_FIELD_LABELS,
  type CircuitInput,
  circuitInputSchema,
} from '../../../shared/schemas/circuit.ts';
import { t } from '../../i18n/index.ts';
import fields from '../form/fields.module.css';
import { NumberField, SelectField, TextField } from '../form/fields.tsx';
import { FormFrame } from '../form/FormFrame.tsx';
import { type FormMutation, useEntityForm } from '../form/use-submit.ts';

// One ISP circuit of a client. The bandwidths are typed as Mbps because that is
// what an order form says; a gateway's WAN link then points at this row rather
// than repeating the provider and the account on every link.

/** The row as the form holds it: every cell text until it is submitted. */
export interface CircuitFormValues {
  readonly provider: string;
  readonly reference: string;
  readonly bandwidthDownMbps: string;
  readonly bandwidthUpMbps: string;
  readonly handoff: string;
  readonly aEnd: string;
  readonly zEnd: string;
  readonly supportPhone: string;
  readonly accountNumber: string;
  readonly monthlyCost: string;
  readonly contractStart: string;
  readonly contractEnd: string;
  readonly notes: string;
}

interface CircuitFormProps {
  readonly initial?: CircuitFormValues | undefined;
  readonly mutation: FormMutation<CircuitInput>;
  readonly submitLabel: string;
  readonly onSaved: () => void;
  readonly onCancel?: (() => void) | undefined;
}

const EMPTY: CircuitFormValues = {
  provider: '',
  reference: '',
  bandwidthDownMbps: '',
  bandwidthUpMbps: '',
  handoff: '',
  aEnd: '',
  zEnd: '',
  supportPhone: '',
  accountNumber: '',
  monthlyCost: '',
  contractStart: '',
  contractEnd: '',
  notes: '',
};

/** A speed as the schema takes it: a number, or null while nothing is typed. */
function speed(text: string): number | null {
  const typed = text.trim();
  return typed === '' ? null : Number(typed);
}

/** Monthly recurring cost in whole cents, null when blank, or NaN so Zod rejects non-numbers. */
function costCents(text: string): number | null {
  const typed = text.trim();
  if (typed === '') {
    return null;
  }
  const value = Number(typed);
  return Number.isFinite(value) ? Math.round(value * CENTS_PER_UNIT) : Number.NaN;
}

export function CircuitForm({
  initial,
  mutation,
  submitLabel,
  onSaved,
  onCancel,
}: CircuitFormProps) {
  const [values, setValues] = useState<CircuitFormValues>(initial ?? EMPTY);
  const { monthlyCost, ...rest } = values;
  const frame = useEntityForm(
    circuitInputSchema,
    mutation,
    {
      ...rest,
      bandwidthDownMbps: speed(values.bandwidthDownMbps),
      bandwidthUpMbps: speed(values.bandwidthUpMbps),
      monthlyCostCents: costCents(monthlyCost),
    },
    onSaved,
  );
  const { errors } = frame;
  const set = (key: keyof CircuitFormValues) => (value: string) => {
    setValues((previous) => ({ ...previous, [key]: value }));
  };
  return (
    <FormFrame {...frame} submitLabel={submitLabel} onCancel={onCancel}>
      <TextField
        label={CIRCUIT_FIELD_LABELS.provider}
        value={values.provider}
        onChange={set('provider')}
        error={errors['provider']}
        required
        placeholder={t('circuit_form.spectrum')}
      />
      <TextField
        label={CIRCUIT_FIELD_LABELS.reference}
        value={values.reference}
        onChange={set('reference')}
        error={errors['reference']}
        hint={t('circuit_form.the_provider_s_own_reference')}
      />
      <div className={fields['pairs']}>
        <NumberField
          label={CIRCUIT_FIELD_LABELS.bandwidthDownMbps}
          value={values.bandwidthDownMbps}
          onChange={set('bandwidthDownMbps')}
          error={errors['bandwidthDownMbps']}
        />
        <NumberField
          label={CIRCUIT_FIELD_LABELS.bandwidthUpMbps}
          value={values.bandwidthUpMbps}
          onChange={set('bandwidthUpMbps')}
          error={errors['bandwidthUpMbps']}
        />
        <SelectField
          label={CIRCUIT_FIELD_LABELS.handoff}
          value={values.handoff}
          onChange={set('handoff')}
          options={[
            { value: '', label: 'Not set' },
            ...CIRCUIT_HANDOFFS.map((handoff) => ({ value: handoff, label: handoff })),
          ]}
          error={errors['handoff']}
        />
        <TextField
          label={CIRCUIT_FIELD_LABELS.monthlyCostCents}
          value={values.monthlyCost}
          onChange={set('monthlyCost')}
          inputMode="decimal"
          error={errors['monthlyCostCents']}
          placeholder={t('circuit_form.monthly_cost_example')}
          hint={t('circuit_form.monthly_cost_hint')}
        />
        <TextField
          label={CIRCUIT_FIELD_LABELS.aEnd}
          value={values.aEnd}
          onChange={set('aEnd')}
          error={errors['aEnd']}
          hint={t('circuit_form.where_it_lands_on_site')}
        />
        <TextField
          label={CIRCUIT_FIELD_LABELS.zEnd}
          value={values.zEnd}
          onChange={set('zEnd')}
          error={errors['zEnd']}
          hint={t('circuit_form.where_it_lands_at_the')}
        />
        <TextField
          label={CIRCUIT_FIELD_LABELS.supportPhone}
          value={values.supportPhone}
          onChange={set('supportPhone')}
          error={errors['supportPhone']}
        />
        <TextField
          label={CIRCUIT_FIELD_LABELS.accountNumber}
          value={values.accountNumber}
          onChange={set('accountNumber')}
          error={errors['accountNumber']}
        />
        <TextField
          label={CIRCUIT_FIELD_LABELS.contractStart}
          value={values.contractStart}
          onChange={set('contractStart')}
          error={errors['contractStart']}
          type="date"
        />
        <TextField
          label={CIRCUIT_FIELD_LABELS.contractEnd}
          value={values.contractEnd}
          onChange={set('contractEnd')}
          error={errors['contractEnd']}
          type="date"
          hint={t('circuit_form.a_contract_ending_soon_is')}
        />
      </div>
      <TextField
        label={CIRCUIT_FIELD_LABELS.notes}
        value={values.notes}
        onChange={set('notes')}
        error={errors['notes']}
        multiline
      />
    </FormFrame>
  );
}
