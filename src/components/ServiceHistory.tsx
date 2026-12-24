// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import {
  DEFICIENCY_KIND,
  describeServiceEntry,
  isOpenDeficiency,
  SERVICE_FIELD_LABELS,
  SERVICE_KIND_LABELS,
  SERVICE_KINDS,
  SERVICE_STATUS_LABELS,
  type ServiceEntry,
  type ServiceEntryInput,
  serviceEntryInputSchema,
  type ServiceKind,
} from '../../shared/schemas/service-entry.ts';
import {
  useAddServiceEntry,
  useDeleteServiceEntry,
  useServiceEntries,
  useUpdateServiceEntry,
} from '../api/service-entries.ts';
import { useMayWrite } from '../auth/session.ts';
import { t } from '../i18n/index.ts';
import { QueryState } from '../pages/query-state.tsx';
import buttons from '../styles/buttons.module.css';
import surfaces from '../styles/surfaces.module.css';
import { SelectField, TextField } from './form/fields.tsx';
import { FormFrame } from './form/FormFrame.tsx';
import { useDirty } from './form/use-dirty.ts';
import { type FormMutation, useSubmit } from './form/use-submit.ts';
import { Icon } from './Icon.tsx';
import { RemoveSheet } from './RemoveSheet.tsx';
import { RowAction } from './RowAction.tsx';
import { Section } from './Section.tsx';
import styles from './ServiceHistory.module.css';

// The "Service history" section on a device page: the visits, inspections,
// repairs, and deficiencies recorded against it, the newest work first. A
// deficiency starts open and is the one kind the property's "Needs attention"
// list counts, so closing one is a button of its own beside the row rather than
// an edit form nobody would open.

/**
 * A deficiency is something still wrong; everything else is work already done,
 * so each kind opens on the state it is usually in.
 */
function usualStatus(kind: ServiceKind): ServiceEntryInput['status'] {
  return kind === DEFICIENCY_KIND ? 'open' : 'closed';
}

/** A blank entry: a visit already made. */
const BLANK: ServiceEntryInput = {
  kind: 'service',
  status: usualStatus('service'),
  occurredOn: null,
  summary: '',
  notes: '',
  technician: '',
};

function ServiceForm({
  mutation,
  onSaved,
  onCancel,
}: {
  readonly mutation: FormMutation<ServiceEntryInput>;
  readonly onSaved: () => void;
  readonly onCancel: () => void;
}) {
  const [values, setValues] = useState(BLANK);
  const { errors, pending, submit } = useSubmit(serviceEntryInputSchema, mutation);
  const dirty = useDirty(values);
  const set = (key: 'summary' | 'notes' | 'technician') => (value: string) => {
    setValues((previous) => ({ ...previous, [key]: value }));
  };
  return (
    <FormFrame
      submitLabel={t('service_history.add_entry')}
      pending={pending}
      errors={errors}
      dirty={dirty}
      onSubmit={() => {
        submit(values, onSaved);
      }}
      onCancel={onCancel}
    >
      <SelectField
        label={SERVICE_FIELD_LABELS.kind}
        value={values.kind}
        onChange={(value) => {
          const kind = SERVICE_KINDS.find((entry) => entry === value) ?? 'service';
          setValues((previous) => ({ ...previous, kind, status: usualStatus(kind) }));
        }}
        options={SERVICE_KINDS.map((kind) => ({ value: kind, label: SERVICE_KIND_LABELS[kind] }))}
        error={errors['kind']}
      />
      <TextField
        label={SERVICE_FIELD_LABELS.summary}
        value={values.summary}
        onChange={set('summary')}
        error={errors['summary']}
        required
      />
      <TextField
        label={SERVICE_FIELD_LABELS.occurredOn}
        type="date"
        value={values.occurredOn ?? ''}
        onChange={(value) => {
          setValues((previous) => ({ ...previous, occurredOn: value === '' ? null : value }));
        }}
        error={errors['occurredOn']}
        hint={t('service_history.the_day_the_work_was')}
      />
      <TextField
        label={SERVICE_FIELD_LABELS.technician}
        value={values.technician}
        onChange={set('technician')}
        error={errors['technician']}
      />
      <TextField
        label={SERVICE_FIELD_LABELS.notes}
        value={values.notes}
        onChange={set('notes')}
        error={errors['notes']}
        multiline
      />
    </FormFrame>
  );
}

/**
 * One entry, with the button that closes an open deficiency and the one that
 * removes it, for an account that may change it (a field seat may not).
 */
function Row({
  entry,
  itemId,
  onRemove,
}: {
  readonly entry: ServiceEntry;
  readonly itemId: string;
  readonly onRemove: () => void;
}) {
  const close = useUpdateServiceEntry(entry.id, itemId);
  const mayWrite = useMayWrite();
  const path = `/api/service/${entry.id}`;
  const changes = mayWrite({ method: 'PATCH', path }) && mayWrite({ method: 'DELETE', path });
  const open = isOpenDeficiency(entry);
  return (
    <li className={surfaces['row']}>
      <div className={`${surfaces['row-text'] ?? ''} ${surfaces['row-lines'] ?? ''}`}>
        <span className={surfaces['row-name']}>
          {entry.summary}
          {open ? (
            <span className={`${surfaces['pill'] ?? ''} ${surfaces['pill-wait'] ?? ''}`}>
              {SERVICE_STATUS_LABELS.open}
            </span>
          ) : null}
        </span>
        <span className={surfaces['facts']}>
          {describeServiceEntry(entry, { standing: !open })}
        </span>
        {entry.notes === '' ? null : <p className={styles['notes']}>{entry.notes}</p>}
      </div>
      {changes ? (
        <span className={surfaces['row-actions']}>
          {open ? (
            <button
              className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
              type="button"
              disabled={close.isPending}
              onClick={() => {
                close.mutate({ status: 'closed' });
              }}
            >
              <Icon name="check" />
              {t('service_history.close')}
            </button>
          ) : null}
          <RowAction kind="remove" label={`Remove ${entry.summary}`} onClick={onRemove} />
        </span>
      ) : null}
    </li>
  );
}

export function ServiceHistory({ itemId }: { readonly itemId: string }) {
  const entries = useServiceEntries(itemId);
  const add = useAddServiceEntry(itemId);
  const remove = useDeleteServiceEntry(itemId);
  const [removing, setRemoving] = useState<ServiceEntry | null>(null);
  return (
    <Section
      title={t('service_history.service_history')}
      count={entries.data?.entries.length}
      addLabel={t('service_history.add_entry')}
      addForm={(close) => <ServiceForm mutation={add} onSaved={close} onCancel={close} />}
    >
      <QueryState
        query={entries}
        what="service history"
        render={({ entries: list }) =>
          list.length === 0 ? (
            <div className={surfaces['empty']}>
              <Icon name="clock" size="1.5rem" />
              <p>{t('service_history.nothing_recorded_yet_add_a')}</p>
            </div>
          ) : (
            <ul className={surfaces['rows']} aria-label={t('service_history.service_history')}>
              {list.map((entry) => (
                <Row
                  key={entry.id}
                  entry={entry}
                  itemId={itemId}
                  onRemove={() => {
                    setRemoving(entry);
                  }}
                />
              ))}
            </ul>
          )
        }
      />
      {removing === null ? null : (
        <RemoveSheet
          title={`Remove ${removing.summary}?`}
          verb="Remove"
          pendingLabel="Removing…"
          id={removing.id}
          mutation={remove}
          onClose={() => {
            setRemoving(null);
          }}
        >
          <p>
            <strong>{removing.summary}</strong> {t('service_history.is_no_longer_recorded')}
          </p>
        </RemoveSheet>
      )}
    </Section>
  );
}
