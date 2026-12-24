// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import {
  DEFAULT_WORK_ORDER_STATE,
  WORK_ORDER_STATE_LABELS,
  WORK_ORDER_STATES,
  type WorkOrder,
  type WorkOrderInput,
  workOrderInputSchema,
} from '../../../shared/schemas/work-order.ts';
import { t } from '../../i18n/index.ts';
import { SelectField, TextField } from '../form/fields.tsx';
import { FormFrame } from '../form/FormFrame.tsx';
import { type FormMutation, useEntityForm } from '../form/use-submit.ts';

// A work order's own fields: what it is, where it stands, the day it is planned
// for, who is doing it, and notes. The same form adds one and edits one; the
// lines are managed on the order's page, and so is closing it: Complete checks
// each record on the order first, so an open order being edited is not offered
// Done here.

interface WorkOrderFormProps {
  /** The order being edited; absent when adding one. */
  readonly initial?: WorkOrder | undefined;
  readonly mutation: FormMutation<WorkOrderInput>;
  readonly submitLabel: string;
  readonly onSaved: () => void;
  readonly onCancel?: (() => void) | undefined;
}

const NO_DATE = '';

export function WorkOrderForm({
  initial,
  mutation,
  submitLabel,
  onSaved,
  onCancel,
}: WorkOrderFormProps) {
  const [title, setTitle] = useState(initial?.title ?? '');
  const [state, setState] = useState<string>(initial?.state ?? DEFAULT_WORK_ORDER_STATE);
  const [scheduledOn, setScheduledOn] = useState(initial?.scheduledOn ?? NO_DATE);
  const [assignee, setAssignee] = useState(initial?.assignee ?? '');
  const [ticketRef, setTicketRef] = useState(initial?.ticketRef ?? '');
  const [ticketUrl, setTicketUrl] = useState(initial?.ticketUrl ?? '');
  const [notes, setNotes] = useState(initial?.notes ?? '');
  const frame = useEntityForm(
    workOrderInputSchema,
    mutation,
    {
      title,
      state,
      scheduledOn: scheduledOn === NO_DATE ? null : scheduledOn,
      assignee,
      ticketRef,
      ticketUrl,
      notes,
    },
    onSaved,
  );
  const { errors } = frame;
  const closesElsewhere = initial !== undefined && initial.state !== 'done';
  return (
    <FormFrame {...frame} submitLabel={submitLabel} onCancel={onCancel}>
      <TextField
        label={t('attachments.title')}
        value={title}
        onChange={setTitle}
        error={errors['title']}
        required
      />
      <SelectField
        label={t('panel_schedule.state')}
        value={state}
        onChange={setState}
        options={WORK_ORDER_STATES.filter((value) => value !== 'done' || !closesElsewhere).map(
          (value) => ({ value, label: WORK_ORDER_STATE_LABELS[value] }),
        )}
        error={errors['state']}
        hint={closesElsewhere ? t('work_order_form.complete_closes_it') : undefined}
      />
      <TextField
        label={t('work_order_form.scheduled_for')}
        type="date"
        value={scheduledOn}
        onChange={setScheduledOn}
        error={errors['scheduledOn']}
        hint={t('work_order_form.leave_blank_while_the_day')}
      />
      <TextField
        label={t('work_order_form.assigned_to')}
        value={assignee}
        onChange={setAssignee}
        error={errors['assignee']}
        hint={t('work_order_form.a_technician_a_crew_or')}
      />
      <TextField
        label={t('ticket.reference')}
        value={ticketRef}
        onChange={setTicketRef}
        error={errors['ticketRef']}
        placeholder={t('ticket.reference_example')}
        hint={t('ticket.reference_hint')}
      />
      <TextField
        label={t('ticket.url')}
        value={ticketUrl}
        onChange={setTicketUrl}
        error={errors['ticketUrl']}
        placeholder="https://"
        hint={t('ticket.url_hint')}
      />
      <TextField
        label={t('notes_log.notes_2')}
        value={notes}
        onChange={setNotes}
        error={errors['notes']}
        multiline
      />
    </FormFrame>
  );
}
