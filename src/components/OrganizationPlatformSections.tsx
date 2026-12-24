// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import {
  SUPPORT_GRANT_DEFAULT_HOURS,
  SUPPORT_GRANT_MAX_HOURS,
  SUPPORT_GRANT_MIN_HOURS,
} from '../../shared/constants.ts';
import { formatDay } from '../../shared/date-format.ts';
import { plural } from '../../shared/plural.ts';
import { formatFileSize } from '../../shared/schemas/attachment.ts';
import { EXPORT_PATH } from '../api/admin.ts';
import {
  ORG_EXPORT_ZIP_PATH,
  useCancelOrganizationDeletion,
  useCreateSupportGrant,
  useOrganizationDeletion,
  useOrganizationExportSummary,
  useOrganizationKeyStatus,
  useRevokeSupportGrant,
  useRotateOrganizationKey,
  useScheduleOrganizationDeletion,
  useSupportGrants,
} from '../api/identity.ts';
import { t } from '../i18n/index.ts';
import styles from '../pages/UsersPage.module.css';
import buttons from '../styles/buttons.module.css';
import confirm from '../styles/confirm.module.css';
import surfaces from '../styles/surfaces.module.css';
import { ConfirmSheet } from './ConfirmSheet.tsx';
import { TextField } from './form/fields.tsx';
import { errorsFromApi } from './form/validation.ts';
import { Icon } from './Icon.tsx';
import { Section } from './Section.tsx';
import { Sheet } from './Sheet.tsx';

// The sections of Settings, Organization:
// full archive zip download beside JSON export, per-organization envelope
// encryption key status & rotation, time-limited operator support grants, and
// owner-only deletion scheduling with waiting period and cancellation.

/** JSON export plus full organization archive zip (JSON + photos + files). */
export function OrganizationDataSection() {
  const summary = useOrganizationExportSummary();
  const details = summary.data;
  return (
    <Section title={t('organization_platform_sections.data')}>
      <p className={surfaces['lead']}>
        {t('organization_platform_sections.export_the_whole_map_as')}
      </p>
      {details === undefined ? null : (
        <p className={`${styles['meta'] ?? ''} ${styles['before-action'] ?? ''}`}>
          {t('organization_platform_sections.full_archive')} {plural(details.rows, 'row', 'rows')},{' '}
          {plural(details.files, 'stored file', 'stored files')} (
          {formatFileSize(details.fileBytes)}).
        </p>
      )}
      <div className={styles['meta']}>
        <a className={buttons['secondary']} href={EXPORT_PATH} download>
          <Icon name="download" />
          {t('organization_platform_sections.export_data')}
        </a>
        <a className={buttons['secondary']} href={ORG_EXPORT_ZIP_PATH} download>
          <Icon name="download" />
          {t('organization_platform_sections.download_full_archive_zip')}
        </a>
      </div>
    </Section>
  );
}

/** What an admin limited to one client can take from here: that client's records as the JSON export. */
export function ClientDataSection() {
  return (
    <Section title={t('organization_platform_sections.data')}>
      <p className={surfaces['lead']}>{t('organization_platform_sections.export_your_client')}</p>
      <a className={buttons['secondary']} href={EXPORT_PATH} download>
        <Icon name="download" />
        {t('organization_platform_sections.export_data')}
      </a>
    </Section>
  );
}

/** Per-organization envelope encryption key status and rotation. */
export function EncryptionKeySection() {
  const status = useOrganizationKeyStatus();
  const rotate = useRotateOrganizationKey();
  const [confirming, setConfirming] = useState(false);
  const data = status.data;

  const describeKey = () => {
    if (data === undefined) {
      return 'Loading encryption key status…';
    }
    if (!data.available) {
      return 'Encryption is off on this server (CREDENTIAL_KEY is not set).';
    }
    if (data.shreddedAt !== null) {
      return `Encryption key was permanently destroyed on ${formatDay(data.shreddedAt)}.`;
    }
    if (!data.configured || data.version === null) {
      return 'No organization data key yet — one is created automatically when your first secret is saved, or you can initialize it now.';
    }
    const base = `Key version ${String(data.version)}${data.rotatedAt === null ? '' : `, last rotated ${formatDay(data.rotatedAt)}`}.`;
    return data.rotating
      ? `${base} A previous rotation was interrupted and will resume safely when you rotate again.`
      : base;
  };

  const canRotate = data?.available === true && data.shreddedAt === null;

  return (
    <Section title={t('organization_platform_sections.encryption_key')}>
      <p className={surfaces['lead']}>
        {t('organization_platform_sections.your_organization_s_stored_credentials')}
      </p>
      <p
        className={`${styles['meta'] ?? ''} ${styles['before-action'] ?? ''}`}
        data-landing={data === undefined ? '' : undefined}
      >
        {describeKey()}
      </p>
      {canRotate ? (
        <button
          className={buttons['secondary']}
          type="button"
          onClick={() => {
            rotate.reset();
            setConfirming(true);
          }}
        >
          <Icon name="key" />
          {data.rotating ? 'Resume key rotation' : 'Rotate encryption key'}
        </button>
      ) : null}
      {confirming ? (
        <ConfirmSheet
          title={t('organization_platform_sections.rotate_organization_encryption_key')}
          confirmLabel={rotate.isPending ? 'Rotating…' : 'Rotate encryption key'}
          disabled={rotate.isPending}
          error={rotate.isError ? errorsFromApi(rotate.error)['_form'] : undefined}
          onConfirm={() => {
            rotate.mutate(undefined, {
              onSuccess: () => {
                setConfirming(false);
              },
            });
          }}
          onClose={() => {
            setConfirming(false);
          }}
        >
          <p className={confirm['text']}>
            {t('organization_platform_sections.a_fresh_256_bit_data')}
          </p>
        </ConfirmSheet>
      ) : null}
    </Section>
  );
}

/** Recorded, time-limited operator support access grants. */
export function SupportGrantsSection() {
  const grants = useSupportGrants();
  const create = useCreateSupportGrant();
  const revoke = useRevokeSupportGrant();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [hours, setHours] = useState(String(SUPPORT_GRANT_DEFAULT_HOURS));
  const [formError, setFormError] = useState<string | undefined>();
  const list = grants.data?.grants ?? [];

  const submit = () => {
    const trimmed = reason.trim();
    const parsedHours = Number.parseInt(hours, 10);
    if (trimmed === '') {
      setFormError('Describe why support access is needed.');
      return;
    }
    if (
      !Number.isInteger(parsedHours) ||
      parsedHours < SUPPORT_GRANT_MIN_HOURS ||
      parsedHours > SUPPORT_GRANT_MAX_HOURS
    ) {
      setFormError(
        `Duration must be between ${String(SUPPORT_GRANT_MIN_HOURS)} and ${String(SUPPORT_GRANT_MAX_HOURS)} hours.`,
      );
      return;
    }
    setFormError(undefined);
    create.mutate(
      { reason: trimmed, durationHours: parsedHours },
      {
        onSuccess: () => {
          setReason('');
          setHours(String(SUPPORT_GRANT_DEFAULT_HOURS));
          setOpen(false);
        },
      },
    );
  };

  return (
    <Section title={t('organization_platform_sections.support_access')}>
      <p className={surfaces['lead']}>
        {t('organization_platform_sections.platform_operators_see_only_plan')}
      </p>
      {list.length > 0 ? (
        <ul
          className={surfaces['rows']}
          aria-label={t('organization_platform_sections.support_grants')}
        >
          {list.map((grant) => (
            <li key={grant.id} className={surfaces['row']}>
              <div className={styles['text']}>
                <p className={styles['name']}>{grant.reason}</p>
                <p className={styles['meta']}>
                  <span className={styles['badge']}>
                    {grant.active ? 'Active' : grant.revokedAt === null ? 'Expired' : 'Revoked'}
                  </span>
                  <span>
                    {t('organization_platform_sections.granted_by')} {grant.grantedByUsername}{' '}
                    {t('organization_platform_sections.expires')} {formatDay(grant.expiresAt)}
                  </span>
                </p>
              </div>
              {grant.active ? (
                <button
                  className={buttons['secondary']}
                  type="button"
                  disabled={revoke.isPending}
                  onClick={() => {
                    revoke.mutate(grant.id);
                  }}
                >
                  {t('credential_exchange.revoke')}
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      <button
        className={buttons['secondary']}
        type="button"
        onClick={() => {
          create.reset();
          setFormError(undefined);
          setOpen(true);
        }}
      >
        <Icon name="shield" />
        {t('organization_platform_sections.grant_support_access')}
      </button>
      {open ? (
        <Sheet
          title={t('organization_platform_sections.grant_temporary_support_access')}
          onClose={() => {
            setOpen(false);
          }}
        >
          <form
            aria-label={t('organization_platform_sections.grant_support_access')}
            onSubmit={(event) => {
              event.preventDefault();
              submit();
            }}
          >
            <TextField
              label={t('organization_platform_sections.reason')}
              value={reason}
              onChange={setReason}
              required
              placeholder={t('organization_platform_sections.ticket_or_issue_being_investigated')}
            />
            <TextField
              label={t('organization_platform_sections.duration_hours')}
              value={hours}
              onChange={setHours}
              inputMode="numeric"
              required
              hint={`Between ${String(SUPPORT_GRANT_MIN_HOURS)} and ${String(SUPPORT_GRANT_MAX_HOURS)} hours.`}
            />
            {formError === undefined ? null : <p className={confirm['text']}>{formError}</p>}
            {create.isError ? (
              <p className={confirm['text']}>{errorsFromApi(create.error)['_form']}</p>
            ) : null}
            <button className={buttons['primary']} type="submit" disabled={create.isPending}>
              {create.isPending ? 'Granting…' : 'Grant access'}
            </button>
          </form>
        </Sheet>
      ) : null}
    </Section>
  );
}

/** Owner-only organization deletion with waiting period, notice, and cancellation. */
export function OrganizationDeletionSection({
  isOwner,
  organizationName,
}: {
  readonly isOwner: boolean;
  readonly organizationName: string;
}) {
  const deletion = useOrganizationDeletion();
  const schedule = useScheduleOrganizationDeletion();
  const cancel = useCancelOrganizationDeletion();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [reason, setReason] = useState('');
  const data = deletion.data;

  if (data?.canDelete !== true) {
    return null;
  }

  return (
    <Section title={t('organization_platform_sections.delete_organization')}>
      {data.state === 'scheduled' && data.scheduledFor !== null ? (
        <>
          <p className={surfaces['lead']}>
            {t('organization_platform_sections.permanent_deletion_is_scheduled_for')}{' '}
            {formatDay(data.scheduledFor)}
            {t('organization_platform_sections.when_the_waiting_period_ends')}
          </p>
          {data.reason === '' ? null : (
            <p className={styles['meta']}>
              {t('organization_platform_sections.reason_2')} {data.reason}
            </p>
          )}
          {isOwner && data.canCancel ? (
            <button
              className={buttons['secondary']}
              type="button"
              disabled={cancel.isPending}
              onClick={() => {
                cancel.mutate();
              }}
            >
              {cancel.isPending ? 'Canceling…' : 'Cancel scheduled deletion'}
            </button>
          ) : null}
        </>
      ) : data.state === 'cancelled_retention' && data.scheduledFor !== null ? (
        <p className={surfaces['lead']}>
          {t('organization_platform_sections.the_subscription_has_ended_data')}{' '}
          {formatDay(data.scheduledFor)}
          {t('organization_platform_sections.then_is_deleted_after_advance')}
        </p>
      ) : (
        <>
          <p className={surfaces['lead']}>
            {t('organization_platform_sections.scheduling_deletion_starts_a')}{' '}
            {String(data.waitDays)}
            {t('organization_platform_sections.day_waiting_period_and_notifies')}
          </p>
          {isOwner ? (
            <button
              className={buttons['danger']}
              type="button"
              onClick={() => {
                schedule.reset();
                setTyped('');
                setReason('');
                setConfirmOpen(true);
              }}
            >
              <Icon name="trash" />
              {t('organization_platform_sections.schedule_organization_deletion')}
            </button>
          ) : (
            <p className={styles['meta']}>
              {t('organization_platform_sections.only_the_organization_s_owner')}
            </p>
          )}
        </>
      )}
      {confirmOpen ? (
        <ConfirmSheet
          title={t('organization_platform_sections.schedule_organization_deletion_2')}
          confirmLabel={schedule.isPending ? 'Scheduling…' : 'Schedule deletion'}
          disabled={
            schedule.isPending ||
            typed.trim().toLowerCase() !== organizationName.trim().toLowerCase()
          }
          error={schedule.isError ? errorsFromApi(schedule.error)['_form'] : undefined}
          onConfirm={() => {
            schedule.mutate(
              { confirm: typed, reason },
              {
                onSuccess: () => {
                  setConfirmOpen(false);
                },
              },
            );
          }}
          onClose={() => {
            setConfirmOpen(false);
          }}
        >
          <p className={confirm['text']}>
            {t('organization_platform_sections.type')} <strong>{organizationName}</strong>{' '}
            {t('organization_platform_sections.to_schedule_permanent_deletion_after')}{' '}
            {String(data.waitDays)}{' '}
            {t('organization_platform_sections.days_you_can_cancel_anytime')}
          </p>
          <TextField
            label={t('organization_platform_sections.organization_name')}
            value={typed}
            onChange={setTyped}
            required
          />
          <TextField
            label={t('organization_platform_sections.reason_optional')}
            value={reason}
            onChange={setReason}
          />
        </ConfirmSheet>
      ) : null}
    </Section>
  );
}
