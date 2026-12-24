// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { formatWhen } from '../../shared/date-format.ts';
import { formatFileSize } from '../../shared/schemas/attachment.ts';
import {
  BACKUP_PROVIDER_LABELS,
  type BackupDestination,
  backupDestinationInputSchema,
  backupDestinationPatchSchema,
  type BackupRun,
} from '../../shared/schemas/backup.ts';
import { BACKUP_OUTCOME_MARKS } from '../../shared/status-marks.ts';
import {
  useBackupRuns,
  useBackups,
  useCreateBackup,
  useDeleteBackup,
  useRunBackup,
  useTestBackup,
  useUpdateBackup,
} from '../api/backups.ts';
import { useManages, useSession } from '../auth/session.ts';
import { BackupForm, hourLabel } from '../components/backups/BackupForm.tsx';
import { ConfirmSheet } from '../components/ConfirmSheet.tsx';
import { useSubmit } from '../components/form/use-submit.ts';
import { errorsFromApi } from '../components/form/validation.ts';
import { Icon } from '../components/Icon.tsx';
import { ActionStrip, MoreActions } from '../components/MoreActions.tsx';
import { PageHeader } from '../components/PageHeader.tsx';
import { LockedAction, PlanNote, usePlanFeature } from '../components/PlanFeature.tsx';
import { Section } from '../components/Section.tsx';
import { Sheet } from '../components/Sheet.tsx';
import { StatusMark } from '../components/StatusMark.tsx';
import { AccountCheck } from '../components/StatusMessage.tsx';
import { useDocumentTitle } from '../hooks/use-document-title.ts';
import { t } from '../i18n/index.ts';
import buttons from '../styles/buttons.module.css';
import confirm from '../styles/confirm.module.css';
import surfaces from '../styles/surfaces.module.css';
import styles from './BackupsPage.module.css';
import { QueryState } from './query-state.tsx';

// Backups, for an owner or admin with every client: where the nightly encrypted
// copy of the records and files goes — the customer's own S3 or R2 bucket —
// each destination with its schedule, how many it keeps, and how its newest run
// went, and the ways to test it, run it now, read its history, change it, and
// remove it. The Worker refuses all of it without CREDENTIAL_KEY, and the page
// says so; without mail, a failure still shows on the attention list, and the
// page says that too. Backups are on every paid plan: on a plan without them
// the page keeps listing what was set up, with its history and Remove, and
// draws adding, changing, testing, and backing up locked with the plan that has
// them, as the Worker refuses them (worker/http/plan.ts) and its cron writes
// nothing.

const KEY_MISSING =
  'Backups need the credential key set on the Worker: each bucket’s secret and the passphrase are sealed with it.';
const MAIL_OFF =
  'Mail is not set up, so a failed nightly backup shows on the attention list only. Set up mail to have it emailed to every admin and owner as well.';

type Action =
  | { readonly kind: 'edit'; readonly destination: BackupDestination }
  | { readonly kind: 'history'; readonly destination: BackupDestination }
  | { readonly kind: 'remove'; readonly destination: BackupDestination };

/** "my-bucket/nightly/ at 1a2b.r2.cloudflarestorage.com": where the archives land. */
function whereTo(destination: BackupDestination): string {
  return `${destination.bucket}/${destination.prefix} at ${new URL(destination.endpoint).host}`;
}

/** One run in a line: its mark, when it started, how it started, and its size. */
function RunLine({ run }: { readonly run: BackupRun }) {
  return (
    <div className={styles['run']}>
      <p className={styles['run-head']}>
        <StatusMark mark={BACKUP_OUTCOME_MARKS[run.outcome]} as="chip" />
        <span>{formatWhen(run.startedAt)}</span>
        <span className={styles['muted']}>
          {run.trigger === 'scheduled' ? 'Nightly' : `Started by ${run.username}`}
        </span>
        {run.outcome === 'succeeded' ? (
          <span className={styles['muted']}>{formatFileSize(run.bytes)}</span>
        ) : null}
        {run.prunedAt === null ? null : (
          <span className={styles['muted']}>{t('backups_page.deleted_by_retention')}</span>
        )}
      </p>
      {run.message === '' ? null : <p className={styles['message']}>{run.message}</p>}
    </div>
  );
}

function AddDestination({ onDone }: { readonly onDone: () => void }) {
  const create = useCreateBackup();
  const sender = useSubmit(backupDestinationInputSchema, create);
  return (
    <BackupForm
      sender={sender}
      submitLabel={t('backups_page.add_destination')}
      onSaved={onDone}
      onCancel={onDone}
    />
  );
}

interface SheetProps {
  readonly destination: BackupDestination;
  readonly onClose: () => void;
}

function EditSheet({ destination, onClose }: SheetProps) {
  const update = useUpdateBackup(destination.id);
  const sender = useSubmit(backupDestinationPatchSchema, update);
  return (
    <Sheet title={`Edit ${destination.name}`} onClose={onClose} initialFocus="first-field" wide>
      <BackupForm
        destination={destination}
        sender={sender}
        submitLabel={t('backups_page.save')}
        onSaved={onClose}
        onCancel={onClose}
      />
    </Sheet>
  );
}

function HistorySheet({ destination, onClose }: SheetProps) {
  const runs = useBackupRuns(destination.id);
  return (
    <Sheet title={`${destination.name}: history`} onClose={onClose}>
      <QueryState
        query={runs}
        what="backup history"
        render={({ runs: list }) =>
          list.length === 0 ? (
            <p className={styles['muted']}>{t('backups_page.nothing_has_run_yet')}</p>
          ) : (
            <ul className={styles['history']} aria-label={`Runs of ${destination.name}`}>
              {list.map((run) => (
                <li key={run.id}>
                  <RunLine run={run} />
                </li>
              ))}
            </ul>
          )
        }
      />
    </Sheet>
  );
}

function RemoveSheet({ destination, onClose }: SheetProps) {
  const remove = useDeleteBackup();
  return (
    <ConfirmSheet
      title={t('backups_page.remove_this_backup_destination')}
      confirmLabel={remove.isPending ? 'Removing…' : 'Remove'}
      disabled={remove.isPending}
      error={remove.isError ? errorsFromApi(remove.error)['_form'] : undefined}
      onConfirm={() => {
        remove.mutate(destination.id, { onSuccess: onClose });
      }}
      onClose={onClose}
    >
      <p className={confirm['text']}>
        {t('backups_page.nothing_more_is_written_to')} <strong>{whereTo(destination)}</strong>
        {t('backups_page.and_its_history_here_is')}
      </p>
    </ConfirmSheet>
  );
}

interface RowProps {
  readonly destination: BackupDestination;
  readonly keyed: boolean;
  /** Whether the plan includes backups: without them, only the history and Remove are open. */
  readonly included: boolean;
  readonly onAction: (action: Action) => void;
}

/**
 * One destination: where it writes, when, and how many it keeps, its newest
 * run, and its actions — Back up now and Edit on the row, the rarer ones
 * behind More with Remove last (C8's pattern). On a plan without backups,
 * Back up now and Test are drawn locked with the plan that has them, and
 * Edit is off.
 */
function DestinationRow({ destination, keyed, included, onAction }: RowProps) {
  const test = useTestBackup();
  const run = useRunBackup();
  const small = buttons['small'] ?? '';
  const latest = run.data?.run ?? destination.lastRun;
  return (
    <li className={`${surfaces['row'] ?? ''} ${styles['destination'] ?? ''}`}>
      <div className={styles['body']}>
        <p className={styles['name']}>
          <Icon name="drive" size="1.125rem" />
          {destination.name}
          {destination.enabled ? null : (
            <span className={surfaces['pill']}>{t('backups_page.paused')}</span>
          )}
        </p>
        <p className={`${surfaces['facts'] ?? ''} ${surfaces['dotted'] ?? ''}`}>
          <span>{BACKUP_PROVIDER_LABELS[destination.provider]}</span>
          <span className={styles['where']}>{whereTo(destination)}</span>
          <span>
            {destination.enabled ? `Nightly at ${hourLabel(destination.hourUtc)}` : 'Not scheduled'}
          </span>
          <span>
            {t('backups_page.keeps')} {String(destination.keep)}
          </span>
        </p>
        {latest === null ? (
          <p className={styles['muted']}>
            {included ? 'No backup yet. Test the destination, then back up now.' : 'No backup yet.'}
          </p>
        ) : (
          <RunLine run={latest} />
        )}
      </div>
      <ActionStrip>
        {included ? (
          <>
            <button
              className={`${buttons['primary'] ?? ''} ${small}`}
              type="button"
              aria-label={`Back up now to ${destination.name}`}
              disabled={!keyed || run.isPending}
              onClick={() => {
                run.mutate(destination.id);
              }}
            >
              <Icon name="upload" size="1rem" />
              {run.isPending ? 'Backing up…' : 'Back up now'}
            </button>
            <button
              className={`${buttons['secondary'] ?? ''} ${small}`}
              type="button"
              aria-label={`Test ${destination.name}`}
              disabled={!keyed || test.isPending}
              onClick={() => {
                test.mutate(destination.id);
              }}
            >
              {test.isPending ? 'Testing…' : 'Test'}
            </button>
          </>
        ) : (
          <>
            <LockedAction
              label={t('backups_page.back_up_now')}
              name={`Back up now to ${destination.name}`}
              feature="scheduled_backups"
              look="row"
            />
            <LockedAction
              label={t('drop_form.test')}
              name={`Test ${destination.name}`}
              feature="scheduled_backups"
              look="row"
            />
          </>
        )}
        <MoreActions label={`More actions: ${destination.name}`} small>
          <button
            className={buttons['secondary']}
            type="button"
            aria-label={`Edit ${destination.name}`}
            disabled={!keyed || !included}
            onClick={() => {
              onAction({ kind: 'edit', destination });
            }}
          >
            <Icon name="pencil" />
            {t('circuits.edit')}
          </button>
          <button
            className={buttons['secondary']}
            type="button"
            aria-label={`History of ${destination.name}`}
            onClick={() => {
              onAction({ kind: 'history', destination });
            }}
          >
            <Icon name="clock" />
            {t('topology_peek.history')}
          </button>
          <button
            className={buttons['danger']}
            type="button"
            aria-label={`Remove ${destination.name}`}
            onClick={() => {
              onAction({ kind: 'remove', destination });
            }}
          >
            <Icon name="trash" />
            {t('checklist_steps.remove')}
          </button>
        </MoreActions>
      </ActionStrip>
    </li>
  );
}

export function BackupsPage() {
  const session = useSession();
  useDocumentTitle('Backups');
  const allowed = useManages();
  const backups = useBackups(allowed);
  const plan = usePlanFeature('scheduled_backups');
  const [action, setAction] = useState<Action | null>(null);
  const close = () => {
    setAction(null);
  };

  if (session.isPending || !allowed) {
    return (
      <AccountCheck
        pending={session.isPending}
        refusal="Only the owner, or an admin not limited to one client, manages backups."
      />
    );
  }
  const keyed = backups.data?.credentials ?? session.data?.credentials === true;

  return (
    <>
      <PageHeader
        title={t('backups_page.backups')}
        lead={t('backups_page.every_night_a_copy_of')}
      />
      {keyed ? null : (
        <p className={surfaces['page-note']} role="status">
          {KEY_MISSING}
        </p>
      )}
      <Section
        title={t('backups_page.destinations')}
        count={backups.data?.destinations.length}
        addLabel={keyed && plan.included ? 'Add destination' : undefined}
        addForm={keyed && plan.included ? (done) => <AddDestination onDone={done} /> : undefined}
        actions={
          plan.included ? undefined : <LockedAction label={t('backups_page.add_destination')} />
        }
        wideSheet
      >
        <PlanNote feature="scheduled_backups" />
        <QueryState
          query={backups}
          what="backup destinations"
          render={({ destinations, mail }) => (
            <>
              {mail ? null : (
                <p className={surfaces['lead']} role="status">
                  {MAIL_OFF}
                </p>
              )}
              {destinations.length === 0 ? (
                <div className={surfaces['empty']}>
                  <Icon name="drive" size="1.5rem" />
                  <p>
                    {plan.included
                      ? 'No backups yet. Add a bucket you own — Cloudflare R2, Amazon S3, or another S3-compatible service — and a passphrase only you keep.'
                      : 'No backups yet.'}
                  </p>
                </div>
              ) : (
                <ul className={surfaces['rows']} aria-label={t('backups_page.backup_destinations')}>
                  {destinations.map((destination) => (
                    <DestinationRow
                      key={destination.id}
                      destination={destination}
                      keyed={keyed}
                      included={plan.included}
                      onAction={setAction}
                    />
                  ))}
                </ul>
              )}
            </>
          )}
        />
      </Section>
      {action?.kind === 'edit' ? (
        <EditSheet destination={action.destination} onClose={close} />
      ) : null}
      {action?.kind === 'history' ? (
        <HistorySheet destination={action.destination} onClose={close} />
      ) : null}
      {action?.kind === 'remove' ? (
        <RemoveSheet destination={action.destination} onClose={close} />
      ) : null}
    </>
  );
}
