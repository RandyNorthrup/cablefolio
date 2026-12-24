// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { useLocation } from 'wouter';
import { midSentence } from '../../../shared/mid-sentence.ts';
import {
  type WorkOrderFromTemplateInput,
  workOrderFromTemplateInputSchema,
} from '../../../shared/schemas/starter.ts';
import {
  checklistEntryOf,
  deviceSetOf,
  WORK_ORDER_TEMPLATES,
  type WorkOrderTemplateKey,
} from '../../../shared/starter-templates.ts';
import { useWorkOrderFromTemplate } from '../../api/starter.ts';
import { t } from '../../i18n/index.ts';
import { workOrderHref } from '../../navigation.ts';
import { SelectField } from '../form/fields.tsx';
import { FormFrame } from '../form/FormFrame.tsx';
import { useSubmit } from '../form/use-submit.ts';
import { SegmentedControl } from '../SegmentedControl.tsx';
import { StatusMessage } from '../StatusMessage.tsx';
import styles from './starter.module.css';
import type { RoomChoice } from '../../../shared/tree.ts';

// Plan a job from a work-order template: pick the template and the room its
// rack goes in; the Worker adds the rack and its devices as planned, makes the
// checklist, and lists them all on one work order, which then opens.

interface Props {
  readonly propertyId: string;
  /** The property's rooms; undefined until they have been read. */
  readonly rooms: readonly RoomChoice[] | undefined;
  readonly onDone: () => void;
}

export function WorkOrderTemplateForm({ propertyId, rooms, onDone }: Props) {
  const [template, setTemplate] = useState<WorkOrderTemplateKey>('network-install');
  const [picked, setPicked] = useState<string | null>(null);
  const roomId = picked ?? rooms?.[0]?.id ?? '';
  const [, navigate] = useLocation();
  const plan = useWorkOrderFromTemplate(propertyId);
  const sender = useSubmit(workOrderFromTemplateInputSchema, {
    isPending: plan.isPending,
    mutate: (input: WorkOrderFromTemplateInput, options) => {
      plan.mutate(input, {
        onSuccess: ({ workOrder }) => {
          options?.onSuccess?.();
          navigate(workOrderHref(workOrder.id));
        },
        onError: (error) => options?.onError?.(error),
      });
    },
  });
  const chosen = WORK_ORDER_TEMPLATES.find((entry) => entry.key === template);
  if (rooms === undefined) {
    return <StatusMessage>{t('app_routes.loading')}</StatusMessage>;
  }
  if (rooms.length === 0) {
    return <p className={styles['muted']}>{t('work_order_template_form.add_a_room_first_the')}</p>;
  }
  return (
    <FormFrame
      errors={sender.errors}
      pending={sender.pending}
      dirty
      submitLabel={t('work_order_template_form.plan_the_work_order')}
      onCancel={onDone}
      onSubmit={() => {
        sender.submit({ template, roomId }, onDone);
      }}
    >
      <SegmentedControl
        label={t('checklist_form.template')}
        value={template}
        onChange={setTemplate}
        columns={1}
        options={WORK_ORDER_TEMPLATES.map((entry) => ({ value: entry.key, label: entry.name }))}
      />
      {chosen === undefined ? null : (
        <p className={styles['muted']}>
          {chosen.rack.name} ({chosen.rack.units}
          {t('property_template_form.u_with_the')} {midSentence(deviceSetOf(chosen.deviceSet).name)}{' '}
          {t('work_order_template_form.planned_in_it_and_the')}{' '}
          {checklistEntryOf(chosen.checklist).name}{' '}
          {t('work_order_template_form.checklist_on_one_work_order')}
        </p>
      )}
      <SelectField
        label={t('work_order_template_form.room')}
        value={roomId}
        onChange={setPicked}
        error={sender.errors['roomId']}
        hint={t('work_order_template_form.where_the_rack_goes')}
        options={rooms.map((room) => ({ value: room.id, label: room.name }))}
      />
    </FormFrame>
  );
}
