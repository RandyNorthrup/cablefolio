// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { Link } from 'wouter';
import { CABLE_TYPE_LABELS, type CableType } from '../../shared/cable.ts';
import { ITEM_TYPE_DEFINITIONS, type ItemType } from '../../shared/item-types.ts';
import { midSentence } from '../../shared/mid-sentence.ts';
import { checklistProgress } from '../../shared/schemas/checklist.ts';
import { ITEM_STATUS_LABELS, ITEM_STATUSES, type ItemStatus } from '../../shared/schemas/item.ts';
import {
  WORK_ORDER_LINE_KIND_LABELS,
  WORK_ORDER_LINE_KINDS,
  type WorkOrderLineKind,
  workOrderLineInputSchema,
  type WorkOrderLineView,
  type WorkOrderSubject,
} from '../../shared/schemas/work-order.ts';
import { walkRooms } from '../../shared/tree.ts';
import { useChecklists } from '../api/checklists.ts';
import { useClientTree, useInventory } from '../api/hooks.ts';
import {
  useAddWorkOrderLine,
  useDeleteWorkOrderLine,
  useUpdateWorkOrderLine,
} from '../api/work-orders.ts';
import { useMayWrite } from '../auth/session.ts';
import { t } from '../i18n/index.ts';
import { checklistHref, nodeHref } from '../navigation.ts';
import confirm from '../styles/confirm.module.css';
import surfaces from '../styles/surfaces.module.css';
import { ConfirmSheet } from './ConfirmSheet.tsx';
import fields from './form/fields.module.css';
import { SelectField, TextField } from './form/fields.tsx';
import { FormFrame } from './form/FormFrame.tsx';
import { useEntityForm } from './form/use-submit.ts';
import { findProperty } from './forms/property-nodes.ts';
import { Icon } from './Icon.tsx';
import { RowAction } from './RowAction.tsx';
import styles from './WorkOrderLines.module.css';
import type { CableDrop } from '../../shared/schemas/cable-drop.ts';

// The lines of one work order (its tasks, on the page), built for a phone in one
// hand: a row per line whose box checks the moment it is touched, the subject as a
// link to its own page with what it is, its note, and Remove behind a confirm;
// and the form that adds another line from what the property already has — its
// devices, its cable runs, its checklists — so an order never names something
// the map does not know.

interface WorkOrderLinesProps {
  readonly lines: readonly WorkOrderLineView[];
  /**
   * The order is signed off: its lines are shown as they stand, with nothing to
   * check, add, or remove until a manager re-opens it.
   */
  readonly locked?: boolean | undefined;
}

const NO_SUBJECT = '';

function isItemStatus(value: string): value is ItemStatus {
  return (ITEM_STATUSES as readonly string[]).includes(value);
}

function typeLabel(type: string): string {
  return type in ITEM_TYPE_DEFINITIONS ? ITEM_TYPE_DEFINITIONS[type as ItemType].label : type;
}

function cableLabel(cableType: string): string {
  return cableType in CABLE_TYPE_LABELS ? CABLE_TYPE_LABELS[cableType as CableType] : cableType;
}

/** "Switch · Ubiquiti USW-24-PoE · Planned": what the subject is, under its name. */
function subjectDetail(subject: WorkOrderSubject): string {
  if (subject.item !== undefined) {
    return [
      typeLabel(subject.item.type),
      `${subject.item.make} ${subject.item.model}`.trim(),
      isItemStatus(subject.status) ? ITEM_STATUS_LABELS[subject.status] : subject.status,
    ]
      .filter((part) => part !== '')
      .join(' · ');
  }
  if (subject.drop !== undefined) {
    return [
      cableLabel(subject.drop.cableType),
      subject.drop.lengthValue === null
        ? ''
        : `${String(subject.drop.lengthValue)} ${subject.drop.lengthUnit}`,
    ]
      .filter((part) => part !== '')
      .join(' · ');
  }
  return subject.checklist === undefined ? '' : checklistProgress(subject.checklist);
}

function subjectHref(subject: WorkOrderSubject): string {
  return subject.kind === 'checklist'
    ? checklistHref(subject.id)
    : nodeHref(subject.kind, subject.id);
}

function Line({
  line,
  locked,
  onRemove,
}: {
  readonly line: WorkOrderLineView;
  readonly locked: boolean;
  readonly onRemove: () => void;
}) {
  const update = useUpdateWorkOrderLine();
  // A field seat signs a work order off and changes none of its lines: it reads
  // each line's check as a signed order shows it.
  const mayWrite = useMayWrite();
  const path = `/api/work-order-lines/${line.id}`;
  const ticks = !locked && mayWrite({ method: 'PATCH', path });
  const removes = !locked && mayWrite({ method: 'DELETE', path });
  const { subject } = line;
  return (
    <li className={surfaces['row']}>
      <label className={`${fields['checkbox'] ?? ''} ${styles['tick'] ?? ''}`}>
        <input
          type="checkbox"
          checked={line.done}
          disabled={update.isPending || !ticks}
          aria-label={`Done: ${subject.name}`}
          onChange={(event) => {
            update.mutate({ id: line.id, patch: { done: event.target.checked } });
          }}
        />
      </label>
      <div className={`${surfaces['row-text'] ?? ''} ${surfaces['row-lines'] ?? ''}`}>
        <span className={surfaces['row-name']}>
          <Link href={subjectHref(subject)}>{subject.name}</Link>
          <span className={surfaces['tag']}>{WORK_ORDER_LINE_KIND_LABELS[line.kind]}</span>
        </span>
        <span className={surfaces['facts']}>
          {[subjectDetail(subject), line.note].filter((part) => part !== '').join(' · ')}
        </span>
      </div>
      {removes ? (
        <span className={surfaces['row-actions']}>
          <RowAction
            kind="remove"
            label={`Remove ${subject.name} from the work order`}
            onClick={onRemove}
          />
        </span>
      ) : null}
    </li>
  );
}

interface Choice {
  readonly value: string;
  readonly label: string;
}

interface AddWorkOrderLineProps {
  readonly workOrderId: string;
  readonly lines: readonly WorkOrderLineView[];
  readonly clientId: string | null;
  readonly propertyId: string;
  readonly onDone: () => void;
}

/** One more task: a device, a run, or a checklist the property already has, and a note on it. */
export function AddWorkOrderLine({
  workOrderId,
  lines,
  clientId,
  propertyId,
  onDone,
}: AddWorkOrderLineProps) {
  const [kind, setKind] = useState<string>(WORK_ORDER_LINE_KINDS[0]);
  const [subjectId, setSubjectId] = useState(NO_SUBJECT);
  const [note, setNote] = useState('');
  const add = useAddWorkOrderLine(workOrderId);
  const inventory = useInventory(propertyId);
  const checklists = useChecklists(propertyId);
  const tree = useClientTree(clientId);
  const frame = useEntityForm(workOrderLineInputSchema, add, { kind, subjectId, note }, onDone);
  const listed = new Set(lines.map((line) => `${line.kind}:${line.subjectId}`));
  const drops: CableDrop[] = [];
  const branch = tree.data === undefined ? undefined : findProperty(tree.data, propertyId);
  if (branch !== undefined) {
    walkRooms(branch.rooms, '', (room) => {
      drops.push(...room.drops);
    });
  }
  const choices: Readonly<Record<WorkOrderLineKind, readonly Choice[]>> = {
    item: (inventory.data?.items ?? []).map((item) => ({
      value: item.id,
      label: [
        item.name,
        typeLabel(item.type),
        item.status === 'installed' ? '' : ITEM_STATUS_LABELS[item.status],
      ]
        .filter((part) => part !== '')
        .join(' · '),
    })),
    drop: drops.map((drop) => ({
      value: drop.id,
      label: `${drop.cableId === '' ? drop.label : drop.cableId} · ${cableLabel(drop.cableType)}`,
    })),
    checklist: (checklists.data?.checklists ?? []).map((list) => ({
      value: list.id,
      label: list.name,
    })),
  };
  const kindOf = (value: string): WorkOrderLineKind =>
    (WORK_ORDER_LINE_KINDS as readonly string[]).includes(value)
      ? (value as WorkOrderLineKind)
      : WORK_ORDER_LINE_KINDS[0];
  const available = choices[kindOf(kind)].filter(
    (choice) => !listed.has(`${kindOf(kind)}:${choice.value}`),
  );
  return (
    <FormFrame
      {...frame}
      submitLabel={t('work_order_lines.add_to_the_work_order')}
      onCancel={onDone}
    >
      <SelectField
        label={t('attachments.kind')}
        value={kind}
        onChange={(value) => {
          setKind(value);
          setSubjectId(NO_SUBJECT);
        }}
        options={WORK_ORDER_LINE_KINDS.map((value) => ({
          value,
          label: WORK_ORDER_LINE_KIND_LABELS[value],
        }))}
        error={frame.errors['kind']}
      />
      <SelectField
        label={WORK_ORDER_LINE_KIND_LABELS[kindOf(kind)]}
        value={subjectId}
        onChange={setSubjectId}
        options={[
          {
            value: NO_SUBJECT,
            label:
              available.length === 0
                ? `Nothing on this property to add`
                : `Choose a ${midSentence(WORK_ORDER_LINE_KIND_LABELS[kindOf(kind)])}`,
          },
          ...available,
        ]}
        error={frame.errors['subjectId']}
        hint={t('work_order_lines.only_what_the_property_already')}
      />
      <TextField
        label={t('article_review.note')}
        value={note}
        onChange={setNote}
        error={frame.errors['note']}
      />
    </FormFrame>
  );
}

export function WorkOrderLines({ lines, locked = false }: WorkOrderLinesProps) {
  const remove = useDeleteWorkOrderLine();
  const [removing, setRemoving] = useState<WorkOrderLineView | null>(null);
  return (
    <>
      {lines.length === 0 ? (
        <div className={surfaces['empty']}>
          <Icon name="file-text" size="1.5rem" />
          <p>{t('work_order_lines.nothing_listed_yet_add_the')}</p>
        </div>
      ) : (
        <ul className={surfaces['rows']} aria-label={t('work_order_lines.work_order_lines')}>
          {lines.map((line) => (
            <Line
              key={line.id}
              line={line}
              locked={locked}
              onRemove={() => {
                setRemoving(line);
              }}
            />
          ))}
        </ul>
      )}
      {removing === null ? null : (
        <ConfirmSheet
          title={`Remove ${removing.subject.name} from the work order?`}
          groupLabel={`Confirm removing ${removing.subject.name}`}
          confirmLabel={remove.isPending ? 'Removing…' : 'Remove'}
          disabled={remove.isPending}
          error={remove.isError ? remove.error.message : undefined}
          onConfirm={() => {
            remove.mutate(removing.id, {
              onSuccess: () => {
                setRemoving(null);
              },
            });
          }}
          onClose={() => {
            setRemoving(null);
          }}
        >
          <p className={confirm['text']}>
            {t('expiring_records.the')} {midSentence(WORK_ORDER_LINE_KIND_LABELS[removing.kind])}{' '}
            {t('work_order_lines.itself_stays_on_the_map')}
          </p>
        </ConfirmSheet>
      )}
    </>
  );
}
