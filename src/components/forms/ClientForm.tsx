// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { type ClientInput, clientInputSchema } from '../../../shared/schemas/client.ts';
import { t } from '../../i18n/index.ts';
import { TextField } from '../form/fields.tsx';
import { FormFrame } from '../form/FormFrame.tsx';
import { IdentifierField, type WithShortId } from '../form/IdentifierField.tsx';
import { type FormMutation, useEntityForm } from '../form/use-submit.ts';

interface ClientFormProps {
  /** The client being edited; none when adding one. */
  readonly initial?: WithShortId<ClientInput> | undefined;
  readonly mutation: FormMutation<ClientInput>;
  readonly submitLabel: string;
  readonly onSaved: () => void;
  readonly onCancel?: (() => void) | undefined;
}

export function ClientForm({ initial, mutation, submitLabel, onSaved, onCancel }: ClientFormProps) {
  const [identifier, setIdentifier] = useState(initial?.identifier ?? '');
  const [name, setName] = useState(initial?.name ?? '');
  const frame = useEntityForm(clientInputSchema, mutation, { name, identifier }, onSaved);
  return (
    <FormFrame {...frame} submitLabel={submitLabel} onCancel={onCancel}>
      <TextField
        label={t('client_form.client_name')}
        value={name}
        onChange={setName}
        error={frame.errors['name']}
        required
      />
      <IdentifierField
        type="client"
        value={identifier}
        onChange={setIdentifier}
        error={frame.errors['identifier']}
      />
    </FormFrame>
  );
}
