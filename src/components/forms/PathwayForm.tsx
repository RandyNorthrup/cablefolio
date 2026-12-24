// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import {
  type PathwayInput,
  pathwayInputSchema,
  PATHWAY_KIND_LABELS,
  PATHWAY_KINDS,
} from '../../../shared/schemas/pathway.ts';
import { t } from '../../i18n/index.ts';
import fields from '../form/fields.module.css';
import { NumberField, SelectField, TextField } from '../form/fields.tsx';
import { FormFrame } from '../form/FormFrame.tsx';
import { useDirty } from '../form/use-dirty.ts';
import { type FormMutation, useSubmit } from '../form/use-submit.ts';

// The form that adds or edits a pathway: a conduit, tray, or the rest, with a
// capacity of how many cables it should hold. Shared by the "Add" sheet and the
// per-pathway "Edit" sheet, so the two never drift.

interface PathwayFormProps {
  readonly initial?:
    { name: string; kind: string; capacity: number; tradeSize: string; notes: string } | undefined;
  readonly mutation: FormMutation<PathwayInput>;
  readonly submitLabel: string;
  readonly onSaved: () => void;
  readonly onCancel?: (() => void) | undefined;
}

export function PathwayForm({
  initial,
  mutation,
  submitLabel,
  onSaved,
  onCancel,
}: PathwayFormProps) {
  const [name, setName] = useState(initial?.name ?? '');
  const [kind, setKind] = useState<string>(initial?.kind ?? 'conduit');
  const [capacity, setCapacity] = useState(initial ? String(initial.capacity) : '');
  const [tradeSize, setTradeSize] = useState(initial?.tradeSize ?? '');
  const [notes, setNotes] = useState(initial?.notes ?? '');
  const { errors, pending, submit } = useSubmit(pathwayInputSchema, mutation);
  const dirty = useDirty({ name, kind, capacity, tradeSize, notes });

  return (
    <FormFrame
      submitLabel={submitLabel}
      pending={pending}
      errors={errors}
      onSubmit={() => {
        submit(
          {
            name,
            kind: kind as PathwayInput['kind'],
            capacity: capacity.trim() === '' ? 0 : Number(capacity),
            tradeSize,
            notes,
          },
          onSaved,
        );
      }}
      onCancel={onCancel}
      dirty={dirty}
    >
      <TextField
        label={t('port_groups.name')}
        value={name}
        onChange={setName}
        error={errors['name']}
        required
        hint={t('pathway_form.e_g_riser_a_idf')}
      />
      <SelectField
        label={t('attachments.kind')}
        value={kind}
        onChange={setKind}
        options={PATHWAY_KINDS.map((entry) => ({
          value: entry,
          label: PATHWAY_KIND_LABELS[entry],
        }))}
        error={errors['kind']}
      />
      <div className={fields['pairs']}>
        <NumberField
          label={t('pathway_form.capacity_cables')}
          value={capacity}
          onChange={setCapacity}
          error={errors['capacity']}
          hint={t('pathway_form.how_many_cables_it_should')}
        />
        <TextField
          label={t('pathway_form.trade_size')}
          value={tradeSize}
          onChange={setTradeSize}
          error={errors['tradeSize']}
          hint={t('pathway_form.e_g_1_in_emt')}
        />
      </div>
      <TextField
        label={t('notes_log.notes_2')}
        value={notes}
        onChange={setNotes}
        error={errors['notes']}
      />
    </FormFrame>
  );
}
