// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import {
  type CredentialRequestInput,
  credentialRequestInputSchema,
  type CredentialSubmission,
  credentialSubmissionSchema,
} from '../../../shared/schemas/credential-request.ts';
import { VAULT_CATEGORIES, VAULT_CATEGORY_LABELS } from '../../../shared/schemas/vault.ts';
import { t } from '../../i18n/index.ts';
import { SelectField, TextField } from '../form/fields.tsx';
import { FormFrame } from '../form/FormFrame.tsx';
import { type FormMutation, useEntityForm } from '../form/use-submit.ts';
import { SealedFieldsHeader } from './SealedFieldsHeader.tsx';

// The two forms of a credential request: the team asking a client for a login,
// and the client answering from the portal. The answer's password is typed into
// a password input (`new-password`, so a browser never offers the person's own
// saved sign-in), with one switch to show it while the form is open; it goes to
// the submit route and nowhere else.

const CATEGORY_OPTIONS = VAULT_CATEGORIES.map((value) => ({
  value,
  label: VAULT_CATEGORY_LABELS[value],
}));

interface AskFormProps {
  readonly mutation: FormMutation<CredentialRequestInput>;
  readonly onSaved: () => void;
  readonly onCancel: () => void;
}

/** What the team asks for: the vault label the answer is filed under, its kind, and a note. */
export function CredentialRequestForm({ mutation, onSaved, onCancel }: AskFormProps) {
  const [label, setLabel] = useState('');
  const [category, setCategory] = useState<CredentialRequestInput['category']>('other');
  const [message, setMessage] = useState('');
  const frame = useEntityForm(
    credentialRequestInputSchema,
    mutation,
    { label, category, message },
    onSaved,
  );
  const { errors } = frame;
  return (
    <FormFrame
      {...frame}
      submitLabel={t('credential_request_form.ask_the_client')}
      onCancel={onCancel}
    >
      <TextField
        label={t('credential_request_form.what_you_need')}
        value={label}
        onChange={setLabel}
        error={errors['label']}
        required
        placeholder={t('credential_request_form.isp_admin_login')}
        hint={t('credential_request_form.the_answer_is_filed_in')}
      />
      <SelectField
        label={t('credential_request_form.category')}
        value={category}
        onChange={(value) => {
          setCategory(VAULT_CATEGORIES.find((option) => option === value) ?? category);
        }}
        options={CATEGORY_OPTIONS}
        error={errors['category']}
      />
      <TextField
        label={t('credential_request_form.note_to_the_client')}
        value={message}
        onChange={setMessage}
        error={errors['message']}
        multiline
        hint={t('credential_request_form.where_they_will_find_it')}
      />
    </FormFrame>
  );
}

interface AnswerFormProps {
  readonly mutation: FormMutation<CredentialSubmission>;
  readonly onSaved: () => void;
  readonly onCancel: () => void;
}

/** The client's answer: a username, the password, and anything the team should know. */
export function CredentialAnswerForm({ mutation, onSaved, onCancel }: AnswerFormProps) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [notes, setNotes] = useState('');
  const [visible, setVisible] = useState(false);
  const frame = useEntityForm(
    credentialSubmissionSchema,
    mutation,
    { username, password, notes },
    onSaved,
  );
  const { errors } = frame;
  return (
    <FormFrame
      {...frame}
      submitLabel={t('credential_request_form.send_to_the_team')}
      onCancel={onCancel}
    >
      <TextField
        label={t('credential_request_form.username')}
        value={username}
        onChange={setUsername}
        error={errors['username']}
        autoComplete="off"
      />
      <SealedFieldsHeader
        visible={visible}
        onToggle={() => {
          setVisible((previous) => !previous);
        }}
        showLabel="Show password"
        hideLabel="Hide password"
      />
      <TextField
        label={t('vault.password')}
        type={visible ? 'text' : 'password'}
        value={password}
        onChange={setPassword}
        error={errors['password']}
        required
        autoComplete="new-password"
      />
      <TextField
        label={t('notes_log.notes_2')}
        value={notes}
        onChange={setNotes}
        error={errors['notes']}
        multiline
        hint={t('credential_request_form.anything_the_team_should_know')}
      />
    </FormFrame>
  );
}
