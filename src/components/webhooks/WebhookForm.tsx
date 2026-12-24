// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { WEBHOOK_EVENTS } from '../../../shared/constants.ts';
import {
  WEBHOOK_EVENT_LABELS,
  type WebhookEvent,
  type WebhookInput,
  webhookInputSchema,
} from '../../../shared/schemas/webhook.ts';
import { t } from '../../i18n/index.ts';
import fields from '../form/fields.module.css';
import { CheckboxField, TextField } from '../form/fields.tsx';
import { FormFrame } from '../form/FormFrame.tsx';
import { type FormMutation, useEntityForm } from '../form/use-submit.ts';
import editor from '../forms/editor.module.css';

// Where a webhook points and what it hears about. The same form adds one
// and edits one; the URL rule (https, nothing private) is the shared
// schema's, so the Worker's refusal and the field's message agree.

interface WebhookFormProps {
  readonly initial?: WebhookInput | undefined;
  readonly mutation: FormMutation<WebhookInput>;
  readonly submitLabel: string;
  readonly onSaved: () => void;
  readonly onCancel: () => void;
}

/** The events in their fixed order, with one turned on or off. */
function withEvent(
  events: readonly WebhookEvent[],
  event: WebhookEvent,
  checked: boolean,
): WebhookEvent[] {
  return WEBHOOK_EVENTS.filter((each) => (each === event ? checked : events.includes(each)));
}

export function WebhookForm({
  initial,
  mutation,
  submitLabel,
  onSaved,
  onCancel,
}: WebhookFormProps) {
  const [url, setUrl] = useState(initial?.url ?? '');
  const [events, setEvents] = useState<readonly WebhookEvent[]>(initial?.events ?? ['change']);
  const frame = useEntityForm(webhookInputSchema, mutation, { url, events }, onSaved);
  return (
    <FormFrame {...frame} submitLabel={submitLabel} onCancel={onCancel}>
      <TextField
        label={t('webhook_form.url')}
        value={url}
        onChange={setUrl}
        error={frame.errors['url']}
        hint={t('webhook_form.https_only_each_event_is')}
        inputMode="url"
        placeholder="https://"
        required
      />
      {/* The checkboxes in even columns, not a loose stack. */}
      <fieldset className={`${editor['group'] ?? ''} ${editor['choices'] ?? ''}`}>
        <legend className={editor['legend']}>{t('webhook_form.events')}</legend>
        {WEBHOOK_EVENTS.map((event) => (
          <CheckboxField
            key={event}
            label={WEBHOOK_EVENT_LABELS[event]}
            checked={events.includes(event)}
            onChange={(checked) => {
              setEvents((previous) => withEvent(previous, event, checked));
            }}
          />
        ))}
        {frame.errors['events'] === undefined ? null : (
          <p className={fields['error']} role="alert">
            {frame.errors['events']}
          </p>
        )}
      </fieldset>
    </FormFrame>
  );
}
