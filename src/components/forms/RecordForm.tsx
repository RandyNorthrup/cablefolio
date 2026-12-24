// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import * as z from 'zod/mini';
import { customAssignmentIssues } from '../../../shared/schemas/custom-type.ts';
import {
  RECORD_FIELD_LABELS,
  RECORD_KIND_LABELS,
  RECORD_KINDS,
  type RecordInput,
  recordInputSchema,
} from '../../../shared/schemas/record.ts';
import { useCustomTypes } from '../../api/custom-types.ts';
import { t } from '../../i18n/index.ts';
import fields from '../form/fields.module.css';
import { SelectField, TextField } from '../form/fields.tsx';
import { FormFrame } from '../form/FormFrame.tsx';
import { type FormMutation, useEntityForm } from '../form/use-submit.ts';
import { CustomFields } from './CustomFields.tsx';

// One expiring record: what it is, its name and identifier, when it expires,
// and how it is renewed. The expiry field opens the device's own date picker.

interface RecordFormProps {
  readonly initial?: RecordInput | undefined;
  readonly defaultKind?: RecordInput['kind'];
  readonly mutation: FormMutation<RecordInput>;
  readonly submitLabel: string;
  readonly onSaved: () => void;
  readonly onCancel?: (() => void) | undefined;
}

const KIND_OPTIONS = RECORD_KINDS.map((kind) => ({ value: kind, label: RECORD_KIND_LABELS[kind] }));

const EMPTY: RecordInput = {
  kind: 'ssl_certificate',
  name: '',
  identifier: '',
  expiresOn: '',
  renewalNotes: '',
};

export function RecordForm({
  initial,
  defaultKind = 'ssl_certificate',
  mutation,
  submitLabel,
  onSaved,
  onCancel,
}: RecordFormProps) {
  const [values, setValues] = useState<RecordInput>(initial ?? { ...EMPTY, kind: defaultKind });
  const types = useCustomTypes();
  const schema = recordInputSchema.check(
    z.superRefine<RecordInput>((input, context) => {
      const definition = types.data?.types.find((entry) => entry.id === input.customTypeId) ?? null;
      const issues = customAssignmentIssues(
        definition,
        'record',
        input.customTypeId,
        input.customValues ?? {},
        initial?.customTypeId,
      );
      if (issues.length > 0) context.addIssue({ code: 'custom', message: issues.join('; ') });
    }),
  );
  const frame = useEntityForm(schema, mutation, values, onSaved);
  const { errors } = frame;
  const set =
    (key: keyof Omit<RecordInput, 'kind' | 'customTypeId' | 'customValues'>) => (value: string) => {
      setValues((previous) => ({ ...previous, [key]: value }));
    };
  return (
    <FormFrame {...frame} submitLabel={submitLabel} onCancel={onCancel}>
      <SelectField
        label={RECORD_FIELD_LABELS.kind}
        value={values.kind}
        onChange={(kind) => {
          setValues((previous) => ({ ...previous, kind: kind as RecordInput['kind'] }));
        }}
        options={KIND_OPTIONS}
        error={errors['kind']}
      />
      <TextField
        label={RECORD_FIELD_LABELS.name}
        value={values.name}
        onChange={set('name')}
        error={errors['name']}
        required
        hint={t('record_form.acme_example_com_a_certificate')}
      />
      <div className={fields['pairs']}>
        <TextField
          label={RECORD_FIELD_LABELS.identifier}
          value={values.identifier}
          onChange={set('identifier')}
          error={errors['identifier']}
          hint={t('record_form.a_serial_a_fingerprint_an')}
        />
        <TextField
          label={RECORD_FIELD_LABELS.expiresOn}
          value={values.expiresOn}
          onChange={set('expiresOn')}
          error={errors['expiresOn']}
          type="date"
          hint={t('record_form.optional_for_records_without_a')}
        />
      </div>
      <TextField
        label={RECORD_FIELD_LABELS.renewalNotes}
        value={values.renewalNotes}
        onChange={set('renewalNotes')}
        error={errors['renewalNotes']}
        multiline
        hint={t('record_form.who_renews_it_where_and')}
      />
      <CustomFields
        target="record"
        typeId={values.customTypeId ?? null}
        values={values.customValues ?? {}}
        onChange={(customTypeId, customValues) => {
          setValues((previous) => ({ ...previous, customTypeId, customValues }));
        }}
      />
    </FormFrame>
  );
}
