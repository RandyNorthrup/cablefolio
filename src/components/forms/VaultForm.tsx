// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import {
  VAULT_CATEGORIES,
  VAULT_CATEGORY_LABELS,
  type VaultEntryInput,
  vaultEntryInputSchema,
} from '../../../shared/schemas/vault.ts';
import { t } from '../../i18n/index.ts';
import { FormActions, SelectField, TextField } from '../form/fields.tsx';
import { type FormMutation, useSubmit } from '../form/use-submit.ts';
import { SealedFieldsHeader } from './SealedFieldsHeader.tsx';

// One client vault entry: a label, a category, a username in the clear, and
// the secret fields (password, one-time-code seed, notes) that are sealed on
// the server. The secrets are typed into password inputs (`new-password`, so
// a browser never offers the person's own saved sign-in for them); one switch
// shows them all while the form is open. Nothing here is sent anywhere but
// the vault route.

interface VaultFormProps {
  readonly initial: VaultEntryInput;
  readonly mutation: FormMutation<VaultEntryInput>;
  readonly onSaved: () => void;
  readonly onCancel: () => void;
}

const CATEGORY_OPTIONS = VAULT_CATEGORIES.map((value) => ({
  value,
  label: VAULT_CATEGORY_LABELS[value],
}));

export function VaultForm({ initial, mutation, onSaved, onCancel }: VaultFormProps) {
  const [values, setValues] = useState<VaultEntryInput>(initial);
  const [visible, setVisible] = useState(false);
  const { errors, pending, submit } = useSubmit(vaultEntryInputSchema, mutation);
  const update = (key: keyof VaultEntryInput) => (value: string) => {
    setValues((previous) => ({ ...previous, [key]: value }));
  };

  return (
    <form
      aria-label={t('vault_form.vault_entry')}
      onSubmit={(event) => {
        event.preventDefault();
        submit(values, onSaved);
      }}
    >
      <TextField
        label={t('item_links.label')}
        value={values.label}
        onChange={update('label')}
        error={errors['label']}
        required
        placeholder={t('vault_form.spectrum_business_portal')}
      />
      <SelectField
        label={t('credential_request_form.category')}
        value={values.category}
        onChange={(value) => {
          setValues((previous) => ({
            ...previous,
            category: VAULT_CATEGORIES.find((option) => option === value) ?? previous.category,
          }));
        }}
        options={CATEGORY_OPTIONS}
        error={errors['category']}
      />
      <TextField
        label={t('credential_request_form.username')}
        value={values.username}
        onChange={update('username')}
        error={errors['username']}
        autoComplete="off"
      />
      <SealedFieldsHeader
        visible={visible}
        onToggle={() => {
          setVisible((previous) => !previous);
        }}
        showLabel="Show secrets"
        hideLabel="Hide secrets"
      />
      <TextField
        label={t('vault.password')}
        type={visible ? 'text' : 'password'}
        value={values.password}
        onChange={update('password')}
        error={errors['password']}
        autoComplete="new-password"
      />
      <TextField
        label={t('vault.one_time_code_seed')}
        type={visible ? 'text' : 'password'}
        value={values.totpSeed}
        onChange={update('totpSeed')}
        error={errors['totpSeed']}
        autoComplete="new-password"
        hint={t('vault_form.paste_the_authenticator_secret_base32')}
      />
      <TextField
        label={t('notes_log.notes_2')}
        value={values.notes}
        onChange={update('notes')}
        error={errors['notes']}
        multiline
      />
      <FormActions
        submitLabel={t('vault_form.save_entry')}
        pending={pending}
        onCancel={onCancel}
        error={errors['_form']}
      />
    </form>
  );
}
