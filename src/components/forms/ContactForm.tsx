// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import {
  CONTACT_FIELD_LABELS,
  type ContactInput,
  contactInputSchema,
} from '../../../shared/schemas/contact.ts';
import { t } from '../../i18n/index.ts';
import fields from '../form/fields.module.css';
import { CheckboxField, TextField } from '../form/fields.tsx';
import { FormFrame } from '../form/FormFrame.tsx';
import { type FormMutation, useEntityForm } from '../form/use-submit.ts';

// Who to call: a name, what they are to the site, and how to reach them.
// The phone and email fields take the keyboard their content wants; the
// preferred switch puts this contact first and takes the star from any other.

interface ContactFormProps {
  readonly initial?: ContactInput | undefined;
  readonly mutation: FormMutation<ContactInput>;
  readonly submitLabel: string;
  readonly onSaved: () => void;
  readonly onCancel?: (() => void) | undefined;
}

const EMPTY: ContactInput = { name: '', role: '', phone: '', email: '', preferred: false };

export function ContactForm({
  initial,
  mutation,
  submitLabel,
  onSaved,
  onCancel,
}: ContactFormProps) {
  const [values, setValues] = useState<ContactInput>(initial ?? EMPTY);
  const frame = useEntityForm(contactInputSchema, mutation, values, onSaved);
  const { errors } = frame;
  const set = (key: keyof Omit<ContactInput, 'preferred'>) => (value: string) => {
    setValues((previous) => ({ ...previous, [key]: value }));
  };
  return (
    <FormFrame {...frame} submitLabel={submitLabel} onCancel={onCancel}>
      <TextField
        label={CONTACT_FIELD_LABELS.name}
        value={values.name}
        onChange={set('name')}
        error={errors['name']}
        required
        autoComplete="name"
      />
      <TextField
        label={CONTACT_FIELD_LABELS.role}
        value={values.role}
        onChange={set('role')}
        error={errors['role']}
        hint={t('contact_form.office_manager_landlord_it_lead')}
      />
      <div className={fields['pairs']}>
        <TextField
          label={CONTACT_FIELD_LABELS.phone}
          value={values.phone}
          onChange={set('phone')}
          error={errors['phone']}
          inputMode="tel"
          autoComplete="tel"
        />
        <TextField
          label={CONTACT_FIELD_LABELS.email}
          value={values.email}
          onChange={set('email')}
          error={errors['email']}
          inputMode="email"
          autoComplete="email"
        />
      </div>
      <CheckboxField
        label={t('contact_form.preferred_contact_try_this_person')}
        checked={values.preferred}
        onChange={(preferred) => {
          setValues((previous) => ({ ...previous, preferred }));
        }}
      />
    </FormFrame>
  );
}
