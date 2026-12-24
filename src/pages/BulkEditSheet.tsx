// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import * as z from 'zod/mini';
import { DROP_STATUS_LABELS, DROP_STATUSES, dropStatusSchema } from '../../shared/cable.ts';
import { midSentence } from '../../shared/mid-sentence.ts';
import { plural } from '../../shared/plural.ts';
import {
  LINK_STATUS_LABELS,
  LINK_STATUSES,
  linkStatusSchema,
} from '../../shared/schemas/connection.ts';
import { ITEM_STATUS_LABELS, ITEM_STATUSES, itemStatusSchema } from '../../shared/schemas/item.ts';
import { RESOURCE_TABS, type ResourceRow } from '../../shared/schemas/resources.ts';
import { walkRooms } from '../../shared/tree.ts';
import { useResponsibleChoices } from '../api/annotations.ts';
import { refreshAll, useClientTree } from '../api/hooks.ts';
import { useMayWrite } from '../auth/session.ts';
import { SelectField, TextField } from '../components/form/fields.tsx';
import { FormFrame } from '../components/form/FormFrame.tsx';
import { findProperty } from '../components/forms/property-nodes.ts';
import { Sheet } from '../components/Sheet.tsx';
import { t } from '../i18n/index.ts';
import { offlineState } from '../offline/state.ts';
import buttons from '../styles/buttons.module.css';
import surfaces from '../styles/surfaces.module.css';
import {
  BULK_ONE,
  type BulkChanges,
  type BulkOutcome,
  type BulkType,
  changesAnything,
  type DeviceChanges,
  runBulk,
} from './bulk-edit.ts';
import styles from './ResourcesPage.module.css';
import type { ResponsiblePerson } from '../../shared/schemas/responsibility.ts';

// The "Set…" sheet of a Resources table: what to set on every chosen row — a
// device's status, a tag, who is responsible, its room; a run's or a link's
// status — then the rows one by one with the count done so far, and at the end
// what went through and, by name, what did not and why. A field left at "Leave
// as it is" is not touched on any row.

const LEAVE = '';
const CLEAR = 'clear';

interface BulkEditSheetProps {
  readonly type: BulkType;
  readonly rows: readonly ResourceRow[];
  readonly onClose: () => void;
}

/** The one value every row shares, or null when they differ or none has it. */
function shared(rows: readonly ResourceRow[], pick: (row: ResourceRow) => string | undefined) {
  const values = new Set(rows.map((row) => pick(row) ?? ''));
  const [only] = values;
  return values.size === 1 && only !== undefined && only !== '' ? only : null;
}

/** A person as a select value: "contact:<id>" or "account:<id>". */
function personValue(person: Pick<ResponsiblePerson, 'kind' | 'id'>): string {
  return `${person.kind}:${person.id}`;
}

function StatusField({
  type,
  value,
  onChange,
}: {
  readonly type: BulkType;
  readonly value: string;
  readonly onChange: (value: string) => void;
}) {
  const options =
    type === 'devices'
      ? ITEM_STATUSES.map((status) => ({ value: status, label: ITEM_STATUS_LABELS[status] }))
      : type === 'runs'
        ? DROP_STATUSES.map((status) => ({ value: status, label: DROP_STATUS_LABELS[status] }))
        : LINK_STATUSES.map((status) => ({ value: status, label: LINK_STATUS_LABELS[status] }));
  return (
    <SelectField
      label={t('connect_form.status')}
      value={value}
      onChange={onChange}
      options={[{ value: LEAVE, label: 'Leave as it is' }, ...options]}
    />
  );
}

/** The device fields beyond the status: a tag, the responsible person, the room. */
function DeviceFields({
  rows,
  tag,
  onTag,
  person,
  onPerson,
  roomId,
  onRoom,
}: {
  readonly rows: readonly ResourceRow[];
  readonly tag: string;
  readonly onTag: (value: string) => void;
  readonly person: string;
  readonly onPerson: (value: string) => void;
  readonly roomId: string;
  readonly onRoom: (value: string) => void;
}) {
  const clientId = shared(rows, (row) => row.clientId);
  const propertyId = shared(rows, (row) => row.propertyId);
  const first = rows[0]?.id ?? null;
  // The people the first row can take; a contact belongs to one client, so
  // rows across clients are offered the accounts alone, which any can take.
  const choices = useResponsibleChoices('item', first);
  const people = (choices.data?.people ?? []).filter(
    (entry) => clientId !== null || entry.kind === 'account',
  );
  const tree = useClientTree(clientId);
  const property =
    tree.data === undefined || propertyId === null
      ? undefined
      : findProperty(tree.data, propertyId);
  const rooms: { value: string; label: string }[] = [];
  if (property !== undefined) {
    walkRooms(property.rooms, property.property.id, (room, context) => {
      rooms.push({ value: room.room.id, label: context.path.join(' › ') });
    });
  }
  return (
    <>
      <TextField
        label={t('tags_field.add_a_tag')}
        value={tag}
        onChange={onTag}
        hint={t('bulk_edit_sheet.added_to_each_device_the')}
      />
      <SelectField
        label={t('responsible.responsible_person')}
        value={person}
        onChange={onPerson}
        options={[
          { value: LEAVE, label: 'Leave as it is' },
          { value: CLEAR, label: 'Nobody' },
          ...people.map((entry) => ({ value: personValue(entry), label: entry.name })),
        ]}
        hint={
          clientId === null
            ? 'These devices are at more than one client, so only accounts are offered'
            : undefined
        }
      />
      <SelectField
        label={t('bulk_edit_sheet.move_to_room')}
        value={roomId}
        onChange={onRoom}
        options={[{ value: LEAVE, label: 'Leave where it is' }, ...rooms]}
        hint={
          propertyId === null
            ? 'Choose devices at one property to move them to one of its rooms'
            : 'A device in a rack leaves the rack for the room'
        }
      />
    </>
  );
}

/** The person a select value names, or what to do instead. */
function personChoice(value: string): DeviceChanges['responsible'] {
  if (value === LEAVE) {
    return null;
  }
  if (value === CLEAR) {
    return CLEAR;
  }
  const separator = value.indexOf(':');
  return {
    kind: value.slice(0, separator) === 'contact' ? 'contact' : 'account',
    id: value.slice(separator + 1),
  };
}

export function BulkEditSheet({ type, rows, onClose }: BulkEditSheetProps) {
  const queryClient = useQueryClient();
  // A tag, the responsible person, and a move are not a field seat's writes: it
  // sets a device's status, and nothing beside it.
  const mayWrite = useMayWrite();
  const annotates =
    mayWrite({ method: 'POST', path: '/api/annotations/item/:id/tags' }) &&
    mayWrite({ method: 'PUT', path: '/api/annotations/item/:id/responsible' }) &&
    mayWrite({ method: 'POST', path: '/api/items/:id/move' });
  const [status, setStatus] = useState(LEAVE);
  const [tag, setTag] = useState('');
  const [person, setPerson] = useState(LEAVE);
  const [roomId, setRoomId] = useState(LEAVE);
  const [problem, setProblem] = useState<string | undefined>();
  const [running, setRunning] = useState(false);
  const [finished, setFinished] = useState(0);
  const [outcome, setOutcome] = useState<(BulkOutcome & { queued: number }) | null>(null);
  const what = midSentence(RESOURCE_TABS[type].label);
  const subject = plural(rows.length, BULK_ONE[type], what);

  const changes = (): BulkChanges => {
    const chosen = status === LEAVE ? null : status;
    switch (type) {
      case 'devices': {
        return {
          type,
          set: {
            status: chosen === null ? null : z.parse(itemStatusSchema, chosen),
            tag,
            responsible: personChoice(person),
            roomId: roomId === LEAVE ? null : roomId,
          },
        };
      }
      case 'runs': {
        return {
          type,
          set: { status: chosen === null ? null : z.parse(dropStatusSchema, chosen) },
        };
      }
      case 'links': {
        return {
          type,
          set: { status: chosen === null ? null : z.parse(linkStatusSchema, chosen) },
        };
      }
    }
  };

  const apply = async () => {
    const set = changes();
    if (!changesAnything(set)) {
      setProblem('Choose something to set');
      return;
    }
    setProblem(undefined);
    setRunning(true);
    const queuedBefore = offlineState().queuedEver;
    const result = await runBulk(type, rows, set, setFinished);
    setOutcome({ ...result, queued: offlineState().queuedEver - queuedBefore });
    setRunning(false);
    await refreshAll(queryClient);
  };

  return (
    <Sheet title={`Set on ${subject}`} onClose={onClose} initialFocus="first-field">
      {outcome === null ? (
        <FormFrame
          submitLabel={running ? 'Setting…' : `Set on ${subject}`}
          pending={running}
          errors={problem === undefined ? {} : { _form: problem }}
          dirty={false}
          onSubmit={() => {
            void apply();
          }}
          onCancel={running ? undefined : onClose}
        >
          <StatusField type={type} value={status} onChange={setStatus} />
          {type === 'devices' && annotates ? (
            <DeviceFields
              rows={rows}
              tag={tag}
              onTag={setTag}
              person={person}
              onPerson={setPerson}
              roomId={roomId}
              onRoom={setRoomId}
            />
          ) : null}
          {running ? (
            <p className={styles['bulk-progress']} role="status">
              {t('bulk_edit_sheet.setting')} {finished} {t('completeness.of')} {rows.length}…
            </p>
          ) : null}
        </FormFrame>
      ) : (
        <div className={styles['bulk-result']}>
          <p role="status">
            {outcome.failures.length === 0
              ? `Set on ${plural(outcome.done, BULK_ONE[type], what)}.`
              : `Set on ${String(outcome.done)} of ${subject}; ${String(outcome.failures.length)} could not be changed.`}
            {outcome.queued > 0
              ? ` ${String(outcome.queued)} ${outcome.queued === 1 ? 'change waits' : 'changes wait'} offline and will sync.`
              : ''}
          </p>
          {outcome.failures.length === 0 ? null : (
            <ul className={surfaces['rows']} aria-label={t('bulk_edit_sheet.not_changed')}>
              {outcome.failures.map((failure) => (
                <li key={failure.id} className={surfaces['row']}>
                  <span className={styles['bulk-failure']}>
                    <strong>{failure.name}</strong> — {failure.reason}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <button className={buttons['primary']} type="button" onClick={onClose}>
            {t('service_history.close')}
          </button>
        </div>
      )}
    </Sheet>
  );
}
