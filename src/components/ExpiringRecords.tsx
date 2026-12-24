// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import {
  ATTENTION_RECORD_DAYS,
  MILLISECONDS_PER_SECOND,
  SECONDS_PER_DAY,
} from '../../shared/constants.ts';
import { formatDay } from '../../shared/date-format.ts';
import { midSentence } from '../../shared/mid-sentence.ts';
import {
  type ExpiringRecord,
  RECORD_KIND_LABELS,
  recordExpiry,
} from '../../shared/schemas/record.ts';
import { useDeleteRecord, useRecords, useUpdateRecord } from '../api/records.ts';
import { useMayWrite } from '../auth/session.ts';
import { t } from '../i18n/index.ts';
import { QueryState } from '../pages/query-state.tsx';
import surfaces from '../styles/surfaces.module.css';
import styles from './ExpiringRecords.module.css';
import { CustomValuesView } from './forms/CustomFields.tsx';
import { RecordForm } from './forms/RecordForm.tsx';
import { Icon } from './Icon.tsx';
import { RelationshipButton } from './Relationships.tsx';
import { RemoveSheet } from './RemoveSheet.tsx';
import { EditRemove } from './RowAction.tsx';
import { Sheet } from './Sheet.tsx';

// The "Records" section on a client page: things with a renewal date that are
// not devices — SSL certificates, domains, licenses, contracts, warranties —
// the soonest to expire first, each flagged when its expiry is near or past
// (which also puts it on the dashboard's "Needs attention" list, K4). Adding
// is the section's own button (the client page owns that mutation); editing and
// removing are here, per row.

interface ExpiringRecordsProps {
  readonly clientId: string;
  readonly propertyId?: string | undefined;
}

const MS_PER_DAY = SECONDS_PER_DAY * MILLISECONDS_PER_SECOND;
const PAD = 2;

/** A date as 'YYYY-MM-DD' in the browser's own zone. */
function isoDay(date: Date): string {
  const part = (value: number) => String(value).padStart(PAD, '0');
  return `${String(date.getFullYear())}-${part(date.getMonth() + 1)}-${part(date.getDate())}`;
}

/** The row's edit and remove; none for an account that may not change the record (a field seat). */
function RowActions({
  record,
  onEdit,
  onRemove,
}: {
  readonly record: ExpiringRecord;
  readonly onEdit: () => void;
  readonly onRemove: () => void;
}) {
  const mayWrite = useMayWrite();
  const path = `/api/records/${record.id}`;
  if (!mayWrite({ method: 'PATCH', path }) || !mayWrite({ method: 'DELETE', path })) {
    return null;
  }
  const kind = midSentence(RECORD_KIND_LABELS[record.kind]);
  return <EditRemove subject={`the ${kind} ${record.name}`} onEdit={onEdit} onRemove={onRemove} />;
}

function Row({
  record,
  today,
  horizon,
  onEdit,
  onRemove,
}: {
  readonly record: ExpiringRecord;
  readonly today: string;
  readonly horizon: string;
  readonly onEdit: () => void;
  readonly onRemove: () => void;
}) {
  const state = recordExpiry(record.expiresOn, today, horizon);
  const when = record.expiresOn === '' ? '' : formatDay(record.expiresOn);
  return (
    <li className={surfaces['row']}>
      <div className={styles['what']}>
        <span className={styles['name']}>
          {record.name}
          {state === 'expired' ? (
            <span className={`${styles['chip'] ?? ''} ${styles['expired'] ?? ''}`}>
              {t('expiring_records.expired')}
            </span>
          ) : null}
          {state === 'soon' ? (
            <span className={`${styles['chip'] ?? ''} ${styles['soon'] ?? ''}`}>
              {t('expiring_records.expiring_soon')}
            </span>
          ) : null}
        </span>
        <span className={styles['detail']}>
          {RECORD_KIND_LABELS[record.kind]}
          {record.identifier === '' ? '' : ` · ${record.identifier}`}
        </span>
        {record.expiresOn === '' ? null : (
          <span className={styles['expiry']}>
            {t('expiring_records.expires')} <time dateTime={record.expiresOn}>{when}</time>
          </span>
        )}
        {record.customTypeId == null ? null : (
          <CustomValuesView typeId={record.customTypeId} values={record.customValues ?? {}} />
        )}
        {record.renewalNotes === '' ? null : (
          <span className={styles['renewal']}>{record.renewalNotes}</span>
        )}
      </div>
      <span className={surfaces['row-actions']}>
        <RelationshipButton type="record" id={record.id} name={record.name} />
        <RowActions record={record} onEdit={onEdit} onRemove={onRemove} />
      </span>
    </li>
  );
}

/** The edit sheet for one record; its own component so the update hook is keyed to it. */
function EditRecord({
  record,
  onClose,
}: {
  readonly record: ExpiringRecord;
  readonly onClose: () => void;
}) {
  const update = useUpdateRecord(record.id, record.clientId, record.propertyId);
  return (
    <Sheet title={t('expiring_records.edit_record')} onClose={onClose} initialFocus="first-field">
      <RecordForm
        initial={{
          kind: record.kind,
          name: record.name,
          identifier: record.identifier,
          expiresOn: record.expiresOn,
          renewalNotes: record.renewalNotes,
          customTypeId: record.customTypeId,
          customValues: record.customValues,
        }}
        mutation={update}
        submitLabel={t('expiring_records.save_record')}
        onSaved={onClose}
        onCancel={onClose}
      />
    </Sheet>
  );
}

export function ExpiringRecords({ clientId, propertyId }: ExpiringRecordsProps) {
  const records = useRecords(clientId, propertyId);
  const remove = useDeleteRecord(clientId, propertyId);
  const [editing, setEditing] = useState<ExpiringRecord | null>(null);
  const [removing, setRemoving] = useState<ExpiringRecord | null>(null);
  // A lazy initializer keeps the clock read out of the pure render body.
  const [now] = useState(() => Date.now());
  const today = isoDay(new Date(now));
  const horizon = isoDay(new Date(now + ATTENTION_RECORD_DAYS * MS_PER_DAY));
  return (
    <>
      <QueryState
        query={records}
        what="records"
        render={({ records: list }) =>
          list.length === 0 ? (
            <div className={surfaces['empty']}>
              <Icon name="file-text" size="1.5rem" />
              <p>{t('expiring_records.no_records_yet_add_a')}</p>
            </div>
          ) : (
            <ul className={surfaces['rows']} aria-label={t('expiring_records.records')}>
              {list.map((record) => (
                <Row
                  key={record.id}
                  record={record}
                  today={today}
                  horizon={horizon}
                  onEdit={() => {
                    setEditing(record);
                  }}
                  onRemove={() => {
                    setRemoving(record);
                  }}
                />
              ))}
            </ul>
          )
        }
      />
      {editing === null ? null : (
        <EditRecord
          record={editing}
          onClose={() => {
            setEditing(null);
          }}
        />
      )}
      {removing === null ? null : (
        <RemoveSheet
          title={t('expiring_records.remove_record')}
          verb="Remove"
          pendingLabel="Removing…"
          id={removing.id}
          mutation={remove}
          onClose={() => {
            setRemoving(null);
          }}
        >
          <p>
            {t('expiring_records.the')} {midSentence(RECORD_KIND_LABELS[removing.kind])}{' '}
            <strong>{removing.name}</strong> {t('expiring_records.will_no_longer_be_tracked')}
          </p>
        </RemoveSheet>
      )}
    </>
  );
}
