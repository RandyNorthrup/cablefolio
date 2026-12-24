// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import {
  CREDENTIAL_LABELS,
  type Credentials,
  credentialsSchema,
} from '../../../shared/schemas/credentials.ts';
import { t } from '../../i18n/index.ts';
import buttons from '../../styles/buttons.module.css';
import fields from '../form/fields.module.css';
import { FormActions, TextField } from '../form/fields.tsx';
import { type FormMutation, useSubmit } from '../form/use-submit.ts';
import editor from './editor.module.css';

// The hidden login of a device and how to reach it over SSH. Secrets are
// typed into password inputs; one switch shows them all while the form is
// open. Nothing here is sent anywhere but PUT /credentials.

interface CredentialsFormProps {
  readonly initial: Credentials;
  readonly mutation: FormMutation<Credentials>;
  readonly onSaved: () => void;
  readonly onCancel: () => void;
}

// The secret fields are `new-password`: browsers ignore `off` on a
// username/password pair and fill the person's own saved sign-in to
// this app into it, which is not what a device's admin login is.
export function CredentialsForm({ initial, mutation, onSaved, onCancel }: CredentialsFormProps) {
  const [state, setState] = useState<Credentials>(initial);
  const [shown, setShown] = useState(false);
  const { errors, pending, submit } = useSubmit(credentialsSchema, mutation);
  const set = (key: keyof Credentials) => (value: string) => {
    setState((previous) => ({ ...previous, [key]: value }));
  };
  const secretType = shown ? 'text' : 'password';

  return (
    <form
      aria-label={t('credentials_form.credentials')}
      onSubmit={(event) => {
        event.preventDefault();
        submit(state, onSaved);
      }}
    >
      <div className={editor['header']}>
        <p className={editor['empty']}>{t('credentials_form.stored_encrypted_shown_only_when')}</p>
        <button
          className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
          type="button"
          aria-pressed={shown}
          onClick={() => {
            setShown((previous) => !previous);
          }}
        >
          {shown ? 'Hide secrets' : 'Show secrets'}
        </button>
      </div>
      <fieldset className={editor['group']}>
        <legend className={editor['legend']}>{t('credentials_form.admin_login')}</legend>
        <div className={fields['pairs']}>
          <TextField
            label={CREDENTIAL_LABELS.username}
            value={state.username}
            onChange={set('username')}
            error={errors['username']}
            autoComplete="off"
          />
          <TextField
            label={CREDENTIAL_LABELS.password}
            type={secretType}
            value={state.password}
            onChange={set('password')}
            error={errors['password']}
            autoComplete="new-password"
          />
        </div>
      </fieldset>
      <fieldset className={editor['group']}>
        <legend className={editor['legend']}>{t('credentials_form.ssh')}</legend>
        <div className={fields['pairs']}>
          <TextField
            label={CREDENTIAL_LABELS.sshUsername}
            value={state.sshUsername}
            onChange={set('sshUsername')}
            error={errors['sshUsername']}
            autoComplete="off"
          />
          <TextField
            label={CREDENTIAL_LABELS.sshPort}
            value={state.sshPort}
            onChange={set('sshPort')}
            error={errors['sshPort']}
            inputMode="numeric"
            placeholder="22"
            hint={t('credentials_form.leave_blank_for_22')}
          />
          <TextField
            label={CREDENTIAL_LABELS.sshPassword}
            type={secretType}
            value={state.sshPassword}
            onChange={set('sshPassword')}
            error={errors['sshPassword']}
            autoComplete="new-password"
          />
        </div>
        <TextField
          label={CREDENTIAL_LABELS.sshKey}
          value={state.sshKey}
          onChange={set('sshKey')}
          error={errors['sshKey']}
          multiline
          hint={t('credentials_form.a_private_key_or_a')}
        />
      </fieldset>
      <TextField
        label={CREDENTIAL_LABELS.notes}
        value={state.notes}
        onChange={set('notes')}
        error={errors['notes']}
        multiline
        hint={t('credentials_form.recovery_codes_a_console_pin')}
      />
      <FormActions
        submitLabel={t('credentials_form.save_credentials')}
        pending={pending}
        onCancel={onCancel}
        error={errors['_form']}
      />
    </form>
  );
}
