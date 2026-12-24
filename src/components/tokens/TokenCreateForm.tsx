// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { API_TOKEN_SCOPES } from '../../../shared/constants.ts';
import {
  API_TOKEN_SCOPE_LABELS,
  type ApiTokenCreated,
  type ApiTokenInput,
  apiTokenInputSchema,
} from '../../../shared/schemas/api-token.ts';
import {
  TOKEN_EXPIRY_DAY_CHOICES,
  TOKEN_EXPIRY_DEFAULT_DAYS,
  TOKEN_EXPIRY_NEVER,
} from '../../constants.ts';
import { t } from '../../i18n/index.ts';
import { SelectField, TextField } from '../form/fields.tsx';
import { FormFrame } from '../form/FormFrame.tsx';
import { type FormMutation, useEntityForm } from '../form/use-submit.ts';
import { SecretReveal } from '../SecretReveal.tsx';

// Minting a token: a name, what it may do, and how long it lives. Once the
// Worker answers, the form gives way to the secret, shown this once.

interface TokenCreateFormProps {
  /** The create mutation; its `data` is the reply, which carries the secret. */
  readonly mutation: FormMutation<ApiTokenInput> & { readonly data: ApiTokenCreated | undefined };
  readonly onDone: () => void;
}

/** What the new token may do, for the hint under it. */
function describeAccess(created: ApiTokenCreated): string {
  return created.token.scope === 'read' ? 'read the map' : 'read and change the map';
}

const EXPIRY_OPTIONS = [
  ...TOKEN_EXPIRY_DAY_CHOICES.map((days) => ({
    value: String(days),
    label: `${String(days)} days`,
  })),
  { value: TOKEN_EXPIRY_NEVER, label: 'Never' },
];

const SCOPE_OPTIONS = API_TOKEN_SCOPES.map((scope) => ({
  value: scope,
  label: API_TOKEN_SCOPE_LABELS[scope],
}));

export function TokenCreateForm({ mutation, onDone }: TokenCreateFormProps) {
  const [name, setName] = useState('');
  const [scope, setScope] = useState<string>('read');
  const [expiry, setExpiry] = useState(String(TOKEN_EXPIRY_DEFAULT_DAYS));
  const values = {
    name,
    scope,
    expiresInDays: expiry === TOKEN_EXPIRY_NEVER ? null : Number(expiry),
  };
  const frame = useEntityForm(apiTokenInputSchema, mutation, values, () => {
    // The secret is on screen now; the sheet closes when the person says so.
  });
  if (mutation.data !== undefined) {
    return (
      <SecretReveal
        label={t('token_create_form.api_token')}
        secret={mutation.data.secret}
        hint={`Send it as "Authorization: Bearer …" on every request. This token can ${describeAccess(mutation.data)}.`}
        onDone={onDone}
      />
    );
  }
  return (
    <FormFrame {...frame} submitLabel={t('token_create_form.create_token')} onCancel={onDone}>
      <TextField
        label={t('port_groups.name')}
        value={name}
        onChange={setName}
        error={frame.errors['name']}
        hint={t('token_create_form.what_will_use_it_a')}
        required
      />
      <SelectField
        label={t('property_form.access')}
        value={scope}
        onChange={setScope}
        options={SCOPE_OPTIONS}
        error={frame.errors['scope']}
        hint={t('token_create_form.read_only_tokens_are_refused')}
      />
      <SelectField
        label={t('token_create_form.expires_in')}
        value={expiry}
        onChange={setExpiry}
        options={EXPIRY_OPTIONS}
        error={frame.errors['expiresInDays']}
      />
    </FormFrame>
  );
}
