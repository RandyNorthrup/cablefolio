// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import {
  BACKUP_DEFAULT_HOUR_UTC,
  BACKUP_HOURS_PER_DAY,
  BACKUP_KEEP_DEFAULT,
  BACKUP_KEEP_MAX,
  BACKUP_PASSPHRASE_MIN_LENGTH,
} from '../../../shared/constants.ts';
import {
  BACKUP_PROVIDER_LABELS,
  BACKUP_PROVIDER_REGIONS,
  BACKUP_PROVIDERS,
  type BackupDestination,
  type BackupProvider,
} from '../../../shared/schemas/backup.ts';
import { t } from '../../i18n/index.ts';
import fields from '../form/fields.module.css';
import { CheckboxField, NumberField, SelectField, TextField } from '../form/fields.tsx';
import { FormFrame } from '../form/FormFrame.tsx';
import { useDirty } from '../form/use-dirty.ts';
import editor from '../forms/editor.module.css';
import { SegmentedControl } from '../SegmentedControl.tsx';
import styles from './BackupForm.module.css';
import type { FieldErrors } from '../form/validation.ts';

// Where a backup goes: the bucket, the key that writes there, the passphrase
// the archive is sealed with, how many to keep, and the hour. The same form
// adds a destination and changes one; on a change the secret and the passphrase
// are blank and stay as stored unless something is typed, because neither is
// ever sent back. The rules are the shared schema's, so the Worker's refusal
// and the field's message agree.

const HOURS = Array.from({ length: BACKUP_HOURS_PER_DAY }, (_, hour) => hour);
/** The storage choices as the control shows them: short enough for three abreast on a phone. */
const PROVIDER_CHOICES: Readonly<Record<BackupProvider, string>> = {
  r2: 'Cloudflare R2',
  s3: 'Amazon S3',
  other: 'Other',
};
const PASSPHRASES_DIFFER = 'The two passphrases differ';

/** The endpoint a provider's form suggests, as a hint: what the address looks like. */
const ENDPOINT_HINTS: Readonly<Record<BackupProvider, string>> = {
  r2: 'https://<account id>.r2.cloudflarestorage.com — from the bucket’s S3 API settings',
  s3: 'https://s3.<region>.amazonaws.com, such as https://s3.us-east-1.amazonaws.com',
  other: 'The service’s S3 endpoint, https only',
};

/** "03:00 UTC · 7:00 PM here": the hour in UTC and in the reader's own time (today's, for daylight saving). */
export function hourLabel(hour: number): string {
  const now = new Date();
  const at = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hour));
  const here = at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return `${String(hour).padStart(2, '0')}:00 UTC · ${here} here`;
}

export interface Values {
  name: string;
  provider: BackupProvider;
  endpoint: string;
  region: string;
  bucket: string;
  prefix: string;
  accessKeyId: string;
  secretAccessKey: string;
  passphrase: string;
  repeat: string;
  keep: string;
  hourUtc: string;
  enabled: boolean;
}

function initialValues(destination: BackupDestination | undefined): Values {
  return {
    name: destination?.name ?? '',
    provider: destination?.provider ?? 'r2',
    endpoint: destination?.endpoint ?? '',
    region: destination?.region ?? BACKUP_PROVIDER_REGIONS.r2,
    bucket: destination?.bucket ?? '',
    prefix: destination?.prefix ?? 'backups/',
    accessKeyId: destination?.accessKeyId ?? '',
    secretAccessKey: '',
    passphrase: '',
    repeat: '',
    keep: String(destination?.keep ?? BACKUP_KEEP_DEFAULT),
    hourUtc: String(destination?.hourUtc ?? BACKUP_DEFAULT_HOUR_UTC),
    enabled: destination?.enabled ?? true,
  };
}

/** The input a new destination is sent with. */
export function inputOf(values: Values): Record<string, unknown> {
  return {
    name: values.name,
    provider: values.provider,
    endpoint: values.endpoint,
    region: values.region,
    bucket: values.bucket,
    prefix: values.prefix,
    accessKeyId: values.accessKeyId,
    secretAccessKey: values.secretAccessKey,
    passphrase: values.passphrase,
    keep: Number(values.keep),
    hourUtc: Number(values.hourUtc),
    enabled: values.enabled,
  };
}

/** A change: every field as it stands, the secret and the passphrase only when typed. */
export function patchOf(values: Values): Record<string, unknown> {
  const { secretAccessKey, passphrase, ...rest } = inputOf(values);
  return {
    ...rest,
    ...(secretAccessKey === '' ? {} : { secretAccessKey }),
    ...(passphrase === '' ? {} : { passphrase }),
  };
}

/** How the caller sends what the form holds: its own schema and mutation, through `useSubmit`. */
export interface BackupSubmit {
  readonly errors: FieldErrors;
  readonly pending: boolean;
  readonly submit: (raw: unknown, onSuccess: () => void) => void;
}

interface Props {
  /** The destination being changed; left out to add one. */
  readonly destination?: BackupDestination | undefined;
  readonly sender: BackupSubmit;
  readonly submitLabel: string;
  readonly onSaved: () => void;
  readonly onCancel: () => void;
}

export function BackupForm({ destination, sender, submitLabel, onSaved, onCancel }: Props) {
  const [values, setValues] = useState<Values>(() => initialValues(destination));
  const [mismatch, setMismatch] = useState<string | undefined>();
  const editing = destination !== undefined;
  const { errors, pending } = sender;
  const dirty = useDirty(values);
  const set =
    <K extends keyof Values>(key: K) =>
    (value: Values[K]) => {
      setValues((previous) => ({ ...previous, [key]: value }));
    };
  const onSubmit = () => {
    if (values.passphrase !== values.repeat) {
      setMismatch(PASSPHRASES_DIFFER);
      return;
    }
    setMismatch(undefined);
    sender.submit(editing ? patchOf(values) : inputOf(values), onSaved);
  };
  const keepHint = editing ? 'Leave blank to keep the one stored' : undefined;
  return (
    <FormFrame
      errors={errors}
      pending={pending}
      dirty={dirty}
      onSubmit={onSubmit}
      submitLabel={submitLabel}
      onCancel={onCancel}
    >
      <div className={styles['storage']}>
        <SegmentedControl
          label={t('backup_form.storage')}
          value={values.provider}
          onChange={(provider) => {
            setValues((previous) => ({
              ...previous,
              provider,
              region:
                previous.region === BACKUP_PROVIDER_REGIONS[previous.provider]
                  ? BACKUP_PROVIDER_REGIONS[provider]
                  : previous.region,
            }));
          }}
          options={BACKUP_PROVIDERS.map((provider) => ({
            value: provider,
            label: PROVIDER_CHOICES[provider],
            hint: BACKUP_PROVIDER_LABELS[provider],
          }))}
        />
      </div>
      <div className={fields['pairs']}>
        <TextField
          label={t('port_groups.name')}
          value={values.name}
          onChange={set('name')}
          error={errors['name']}
          hint={t('backup_form.how_this_page_and_the')}
          required
        />
        <TextField
          label={t('backup_form.bucket')}
          value={values.bucket}
          onChange={set('bucket')}
          error={errors['bucket']}
          required
        />
        <TextField
          label={t('backup_form.endpoint')}
          value={values.endpoint}
          onChange={set('endpoint')}
          error={errors['endpoint']}
          hint={ENDPOINT_HINTS[values.provider]}
          inputMode="url"
          placeholder="https://"
          required
        />
        <TextField
          label={t('backup_form.region')}
          value={values.region}
          onChange={set('region')}
          error={errors['region']}
          hint={values.provider === 'r2' ? 'R2 signs for auto' : 'As the bucket was made in'}
          required
        />
        <TextField
          label={t('backup_form.folder')}
          value={values.prefix}
          onChange={set('prefix')}
          error={errors['prefix']}
          hint={t('backup_form.where_in_the_bucket_the')}
        />
        <TextField
          label={t('backup_form.access_key_id')}
          value={values.accessKeyId}
          onChange={set('accessKeyId')}
          error={errors['accessKeyId']}
          hint={t('backup_form.a_key_that_may_write')}
          required
        />
        <TextField
          label={t('backup_form.secret_access_key')}
          type="password"
          value={values.secretAccessKey}
          onChange={set('secretAccessKey')}
          error={errors['secretAccessKey']}
          hint={keepHint ?? 'Stored sealed and never shown again'}
          required={!editing}
        />
      </div>
      <fieldset className={editor['group']}>
        <legend className={editor['legend']}>{t('backup_form.encryption')}</legend>
        <p className={styles['warning']}>{t('backup_form.every_backup_is_encrypted_with')}</p>
        <div className={fields['pairs']}>
          <TextField
            label={t('backup_form.passphrase')}
            type="password"
            value={values.passphrase}
            onChange={set('passphrase')}
            error={errors['passphrase']}
            hint={
              keepHint ??
              `At least ${String(BACKUP_PASSPHRASE_MIN_LENGTH)} characters; a sentence of a few words`
            }
            required={!editing}
          />
          <TextField
            label={t('backup_form.passphrase_again')}
            type="password"
            value={values.repeat}
            onChange={set('repeat')}
            error={mismatch}
            required={!editing}
          />
        </div>
      </fieldset>
      <fieldset className={editor['group']}>
        <legend className={editor['legend']}>{t('backup_form.schedule')}</legend>
        <div className={fields['pairs']}>
          <SelectField
            label={t('backup_form.nightly_at')}
            value={values.hourUtc}
            onChange={set('hourUtc')}
            error={errors['hourUtc']}
            hint={t('backup_form.a_quiet_hour_the_backup')}
            options={HOURS.map((hour) => ({ value: String(hour), label: hourLabel(hour) }))}
          />
          <NumberField
            label={t('backup_form.keep')}
            value={values.keep}
            onChange={set('keep')}
            error={errors['keep']}
            hint={t('backup_form.older_backups_past_this_many')}
            min={1}
            max={BACKUP_KEEP_MAX}
          />
        </div>
        <CheckboxField
          label={t('backup_form.back_up_every_night')}
          checked={values.enabled}
          onChange={set('enabled')}
        />
      </fieldset>
    </FormFrame>
  );
}
