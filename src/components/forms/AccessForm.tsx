// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import {
  ACCESS_LABELS,
  type PropertyAccess,
  propertyAccessSchema,
} from '../../../shared/schemas/property-access.ts';
import { t } from '../../i18n/index.ts';
import { FormActions, TextField } from '../form/fields.tsx';
import { type FormMutation, useSubmit } from '../form/use-submit.ts';
import editor from './editor.module.css';
import { SealedFieldsHeader } from './SealedFieldsHeader.tsx';

// A property's access codes: alarm, gate, lockbox, and a note on where and
// how. The codes are typed into password inputs (`new-password`, so a
// browser never offers the person's own saved sign-in for them); one
// switch shows them all while the form is open. Nothing here is sent
// anywhere but PUT /access.

interface AccessFormProps {
  readonly initial: PropertyAccess;
  readonly mutation: FormMutation<PropertyAccess>;
  readonly onSaved: () => void;
  readonly onCancel: () => void;
}

const CODES = ['alarmCode', 'gateCode', 'lockboxCode'] as const;

export function AccessForm({ initial, mutation, onSaved, onCancel }: AccessFormProps) {
  const [codes, setCodes] = useState<PropertyAccess>(initial);
  const [visible, setVisible] = useState(false);
  const { errors, pending, submit } = useSubmit(propertyAccessSchema, mutation);
  const update = (key: keyof PropertyAccess) => (value: string) => {
    setCodes((previous) => ({ ...previous, [key]: value }));
  };

  return (
    <form
      aria-label={t('access_form.access_codes')}
      onSubmit={(event) => {
        event.preventDefault();
        submit(codes, onSaved);
      }}
    >
      <SealedFieldsHeader
        visible={visible}
        onToggle={() => {
          setVisible((previous) => !previous);
        }}
        showLabel="Show codes"
        hideLabel="Hide codes"
      />
      <fieldset className={editor['group']}>
        <legend className={editor['legend']}>{t('access_form.codes')}</legend>
        {CODES.map((key) => (
          <TextField
            key={key}
            label={ACCESS_LABELS[key]}
            type={visible ? 'text' : 'password'}
            value={codes[key]}
            onChange={update(key)}
            error={errors[key]}
            autoComplete="new-password"
          />
        ))}
      </fieldset>
      <TextField
        label={ACCESS_LABELS.notes}
        value={codes.notes}
        onChange={update('notes')}
        error={errors['notes']}
        multiline
        hint={t('access_form.which_keypad_where_the_key')}
      />
      <FormActions
        submitLabel={t('access_form.save_access_codes')}
        pending={pending}
        onCancel={onCancel}
        error={errors['_form']}
      />
    </form>
  );
}
