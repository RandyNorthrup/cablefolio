// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import {
  type ServiceRequestInput,
  serviceRequestInputSchema,
} from '../../../shared/schemas/service-request.ts';
import { t } from '../../i18n/index.ts';
import { SelectField, TextField } from '../form/fields.tsx';
import { FormFrame } from '../form/FormFrame.tsx';
import { type FormMutation, useEntityForm } from '../form/use-submit.ts';

// Raising a service request: what is needed in a line, which property it is
// about (or the account as a whole), and the details. The portal and the client
// page share it.

/** The select's value for a request about the client as a whole: null on the wire. */
const WHOLE_CLIENT = '';

interface ServiceRequestFormProps {
  readonly properties: readonly { readonly id: string; readonly name: string }[];
  readonly mutation: FormMutation<ServiceRequestInput>;
  readonly submitLabel: string;
  readonly onSaved: () => void;
  readonly onCancel?: (() => void) | undefined;
}

export function ServiceRequestForm({
  properties,
  mutation,
  submitLabel,
  onSaved,
  onCancel,
}: ServiceRequestFormProps) {
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [propertyId, setPropertyId] = useState(WHOLE_CLIENT);
  const frame = useEntityForm(
    serviceRequestInputSchema,
    mutation,
    { title, body, propertyId: propertyId === WHOLE_CLIENT ? null : propertyId },
    onSaved,
  );
  const { errors } = frame;
  return (
    <FormFrame {...frame} submitLabel={submitLabel} onCancel={onCancel}>
      <TextField
        label={t('service_request_form.what_do_you_need')}
        value={title}
        onChange={setTitle}
        error={errors['title']}
        required
        hint={t('service_request_form.one_line_the_team_can')}
      />
      <SelectField
        label={t('service_request_form.about')}
        value={propertyId}
        onChange={setPropertyId}
        options={[
          { value: WHOLE_CLIENT, label: 'The account as a whole' },
          ...properties.map((property) => ({ value: property.id, label: property.name })),
        ]}
        error={errors['propertyId']}
      />
      <TextField
        label={t('service_request_form.details')}
        value={body}
        onChange={setBody}
        error={errors['body']}
        multiline
        hint={t('service_request_form.what_is_wrong_where_and')}
      />
    </FormFrame>
  );
}
