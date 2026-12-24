// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { GUEST_PASS_DAY_PRESETS, GUEST_PASS_DEFAULT_DAYS } from '../../shared/constants.ts';
import { formatDay } from '../../shared/date-format.ts';
import {
  GUEST_PASS_PERMISSION_LABELS,
  GUEST_PASS_PERMISSIONS,
  type GuestPass,
  type GuestPassInput,
  type GuestPassPermission,
  guestPassInputSchema,
  guestPassState,
} from '../../shared/schemas/guest-pass.ts';
import { shownCreator } from '../../shared/schemas/user.ts';
import { useCreateGuestPass, useGuestPasses, useRevokeGuestPass } from '../api/guest-passes.ts';
import { t } from '../i18n/index.ts';
import { QueryState } from '../pages/query-state.tsx';
import buttons from '../styles/buttons.module.css';
import confirm from '../styles/confirm.module.css';
import surfaces from '../styles/surfaces.module.css';
import { SelectField, TextField } from './form/fields.tsx';
import { FormFrame } from './form/FormFrame.tsx';
import { type FormMutation, useSubmit } from './form/use-submit.ts';
import { Icon } from './Icon.tsx';
import { LockedAction, PlanNote, usePlanFeature } from './PlanFeature.tsx';
import { RemoveSheet } from './RemoveSheet.tsx';
import { SecretReveal } from './SecretReveal.tsx';
import { Section } from './Section.tsx';
import { describeRelativeTime } from './security/relative-time.ts';
import styles from './ShareLinks.module.css';

// Guest contributor passes scoped to one property (SaaS Business). Shown to
// managers in the property page rail beside ShareLinks. Listing and revoking
// stay usable if an organization moves off Business so existing passes can
// always be shut off.

interface GuestFormProps {
  readonly mutation: FormMutation<GuestPassInput>;
  readonly onSaved: () => void;
  readonly onCancel: () => void;
}

const DAY_OPTIONS = GUEST_PASS_DAY_PRESETS.map((days) => ({
  value: String(days),
  label: days === 1 ? '1 day' : `${String(days)} days`,
}));

const PERMISSION_OPTIONS = GUEST_PASS_PERMISSIONS.map((permission) => ({
  value: permission,
  label: GUEST_PASS_PERMISSION_LABELS[permission],
}));

function GuestPassForm({ mutation, onSaved, onCancel }: GuestFormProps) {
  const [guestName, setGuestName] = useState('');
  const [guestEmail, setGuestEmail] = useState('');
  const [scopeNote, setScopeNote] = useState('');
  const [permissions, setPermissions] = useState<GuestPassPermission>('photos_notes');
  const [expiresInDays, setExpiresInDays] = useState(String(GUEST_PASS_DEFAULT_DAYS));

  const dirty = guestName !== '' || guestEmail !== '' || scopeNote !== '';
  const { errors, submit } = useSubmit(guestPassInputSchema, mutation);

  const handleSubmit = () => {
    submit(
      {
        guestName,
        guestEmail,
        scopeNote,
        permissions,
        expiresInDays: Number(expiresInDays),
      },
      onSaved,
    );
  };

  return (
    <FormFrame
      onSubmit={handleSubmit}
      onCancel={onCancel}
      submitLabel={t('guest_passes.new_pass')}
      pending={mutation.isPending}
      errors={errors}
      dirty={dirty}
    >
      <TextField
        label={t('guest_passes.guest_name')}
        value={guestName}
        onChange={setGuestName}
        error={errors['guestName']}
        required
      />
      <TextField
        label={t('guest_passes.guest_email')}
        value={guestEmail}
        onChange={setGuestEmail}
        error={errors['guestEmail']}
      />
      <SelectField
        label={t('guest_passes.access_level')}
        value={permissions}
        onChange={(value) => {
          setPermissions(value as GuestPassPermission);
        }}
        options={PERMISSION_OPTIONS}
      />
      <SelectField
        label={t('guest_passes.expires_after')}
        value={expiresInDays}
        onChange={setExpiresInDays}
        options={DAY_OPTIONS}
      />
      <TextField
        label={t('guest_passes.scope_note')}
        value={scopeNote}
        onChange={setScopeNote}
        error={errors['scopeNote']}
      />
    </FormFrame>
  );
}

const PASS_STATUS_LABEL = {
  live: 'Live',
  revoked: 'Revoked',
  expired: 'Expired',
} as const;

function contributionText(count: number): string {
  return count === 1 ? '1 contribution' : `${String(count)} contributions`;
}

function GuestPassRow({
  pass,
  now,
  onRevoke,
}: {
  readonly pass: GuestPass;
  readonly now: number;
  readonly onRevoke: (pass: GuestPass) => void;
}) {
  const status = guestPassState(pass, now);
  return (
    <li className={surfaces['row']}>
      <div className={surfaces['row-text']}>
        <p className={surfaces['row-name']}>
          {pass.guestName}
          <code className={surfaces['code']}>{pass.prefix}</code>
          <span className={`${surfaces['pill'] ?? ''} ${surfaces['pill-quiet'] ?? ''}`}>
            {status === 'live'
              ? GUEST_PASS_PERMISSION_LABELS[pass.permissions]
              : PASS_STATUS_LABEL[status]}
          </span>
        </p>
        <p className={`${surfaces['facts'] ?? ''} ${surfaces['dotted'] ?? ''}`}>
          <span>
            {pass.revokedAt === null
              ? `${status === 'expired' ? 'Expired' : 'Expires'} ${formatDay(pass.expiresAt)}`
              : `Revoked ${formatDay(pass.revokedAt)}`}
          </span>
          <span>{contributionText(pass.contributionCount)}</span>
          {pass.guestEmail === '' ? null : <span>{pass.guestEmail}</span>}
          {pass.scopeNote === '' ? null : <span>{pass.scopeNote}</span>}
          {pass.lastUsedAt === null ? null : (
            <span>
              {t('guest_passes.last_used')} {describeRelativeTime(pass.lastUsedAt, now)}
            </span>
          )}
          {pass.createdByUsername === '' ? null : (
            <span>
              {t('credential_exchange.made_by')} {shownCreator(pass)}
            </span>
          )}
        </p>
      </div>
      {status === 'live' ? (
        <button
          className={`${buttons['danger'] ?? ''} ${buttons['small'] ?? ''}`}
          type="button"
          aria-label={`Revoke guest pass for ${pass.guestName}`}
          onClick={() => {
            onRevoke(pass);
          }}
        >
          {t('credential_exchange.revoke')}
        </button>
      ) : null}
    </li>
  );
}

interface GuestPassesProps {
  readonly propertyId: string;
}

export function GuestPasses({ propertyId }: GuestPassesProps) {
  const passes = useGuestPasses(propertyId, true);
  const create = useCreateGuestPass(propertyId);
  const revoke = useRevokeGuestPass();
  const plan = usePlanFeature('guest_contributors');
  const [issuedUrl, setIssuedUrl] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<GuestPass | null>(null);
  const now = passes.dataUpdatedAt;

  const formMutation: FormMutation<GuestPassInput> = {
    isPending: create.isPending,
    mutate: (variables, options) => {
      create.mutate(variables, {
        onSuccess: (reply) => {
          setIssuedUrl(reply.url);
          options?.onSuccess?.();
        },
        onError: (error) => {
          options?.onError?.(error);
        },
      });
    },
  };

  const buttonText = t('guest_passes.new_pass');
  return (
    <Section
      title={t('guest_passes.heading')}
      count={passes.data?.guests.length}
      addLabel={plan.included ? buttonText : undefined}
      addForm={
        plan.included
          ? (close) => <GuestPassForm mutation={formMutation} onSaved={close} onCancel={close} />
          : undefined
      }
      actions={
        plan.included ? undefined : <LockedAction label={buttonText} feature="guest_contributors" />
      }
    >
      <PlanNote feature="guest_contributors" />
      <p className={styles['note']}>{t('guest_passes.intro')}</p>
      {issuedUrl === null ? null : (
        <SecretReveal
          label={t('guest_passes.link_label')}
          secret={issuedUrl}
          hint={t('guest_passes.link_hint')}
          onDone={() => {
            setIssuedUrl(null);
          }}
        />
      )}
      <QueryState
        query={passes}
        what="guest passes"
        render={({ guests }) => {
          const active = guests.filter((entry) => guestPassState(entry, now) === 'live');
          const closed = guests.filter((entry) => guestPassState(entry, now) !== 'live');
          return (
            <>
              {active.length === 0 ? (
                <div className={surfaces['empty']}>
                  <Icon name="user" size="1.5rem" />
                  <p>{t('guest_passes.empty')}</p>
                </div>
              ) : (
                <ul className={surfaces['rows']} aria-label={t('guest_passes.list_label')}>
                  {active.map((entry) => (
                    <GuestPassRow key={entry.id} pass={entry} now={now} onRevoke={setRevoking} />
                  ))}
                </ul>
              )}
              {closed.length === 0 ? null : (
                <details className={styles['history']}>
                  <summary>{`${t('guest_passes.past_summary')} (${String(closed.length)})`}</summary>
                  <ul className={surfaces['rows']} aria-label={t('guest_passes.past_label')}>
                    {closed.map((entry) => (
                      <GuestPassRow key={entry.id} pass={entry} now={now} onRevoke={setRevoking} />
                    ))}
                  </ul>
                </details>
              )}
            </>
          );
        }}
      />
      {revoking === null ? null : (
        <RemoveSheet
          title={`Revoke pass for ${revoking.guestName}?`}
          verb="Revoke"
          pendingLabel="Revoking…"
          id={revoking.id}
          mutation={revoke}
          onClose={() => {
            setRevoking(null);
          }}
        >
          <p className={confirm['text']}>{t('guest_passes.revoke_warning')}</p>
        </RemoveSheet>
      )}
    </Section>
  );
}
