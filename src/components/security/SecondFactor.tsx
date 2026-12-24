// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { type ReactNode, useState } from 'react';
import { describeApiFailure } from '../../api/http.ts';
import {
  useDisableMfa,
  useEnableMfa,
  useMfaStatus,
  useNewRecoveryCodes,
  useSetupMfa,
} from '../../api/security.ts';
import { useSession } from '../../auth/session.ts';
import { MFA_APP_CODE_LENGTH } from '../../constants.ts';
import { t } from '../../i18n/index.ts';
import { QueryState } from '../../pages/query-state.tsx';
import buttons from '../../styles/buttons.module.css';
import confirm from '../../styles/confirm.module.css';
import surfaces from '../../styles/surfaces.module.css';
import { ConfirmSheet } from '../ConfirmSheet.tsx';
import { CopyButton } from '../CopyButton.tsx';
import { TextField } from '../form/fields.tsx';
import { Icon } from '../Icon.tsx';
import { Section } from '../Section.tsx';
import { Sheet } from '../Sheet.tsx';
import { QrCode } from './QrCode.tsx';
import styles from './SecondFactor.module.css';
import type { MfaSetup, RecoveryCodes } from '../../../shared/schemas/mfa.ts';

// The account's second factor: an authenticator app (TOTP). Off: enroll by
// scanning or typing a secret and proving it with a first code, after
// which the recovery codes are shown once. On: how many recovery codes
// are left, a fresh set for a code, and turning it off for the password
// and a code. Every secret here is sealed on the Worker under
// CREDENTIAL_KEY; without that key the feature is off, and the section
// says so instead of offering a button that would fail.

const KEY_MISSING = 'The second factor needs the credential key set on the Worker';

type View =
  | { readonly kind: 'status' }
  | { readonly kind: 'enrol'; readonly setup: MfaSetup }
  | { readonly kind: 'codes'; readonly codes: readonly string[] }
  | { readonly kind: 'refresh' }
  | { readonly kind: 'disable' };

/** What a form here needs to know about the write behind it. */
interface Outcome {
  readonly isPending: boolean;
  readonly isError: boolean;
  readonly error: Error | null;
}

/** The Worker's words when a write failed, in the form's own alert. */
function Failure({ outcome }: { readonly outcome: Outcome }) {
  if (!outcome.isError) {
    return null;
  }
  return (
    <p className={confirm['error']} role="alert">
      {describeApiFailure(outcome.error)}
    </p>
  );
}

interface CodeFieldProps {
  readonly label: string;
  readonly hint: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  /** A recovery code is accepted too, so the keyboard is not digits only. */
  readonly recoveryToo?: boolean;
}

/** The field a code from the app goes in: numeric keyboard, one-time-code autofill. */
function CodeField({ label, hint, value, onChange, recoveryToo = false }: CodeFieldProps) {
  return (
    <TextField
      label={label}
      value={value}
      onChange={onChange}
      hint={hint}
      inputMode={recoveryToo ? 'text' : 'numeric'}
      autoComplete="one-time-code"
      required
      placeholder={recoveryToo ? undefined : '0'.repeat(MFA_APP_CODE_LENGTH)}
    />
  );
}

interface CodeFormProps {
  /** The form's accessible name and its submit button. */
  readonly submitLabel: string;
  readonly pendingLabel: string;
  readonly outcome: Outcome;
  readonly className?: string | undefined;
  readonly onSubmit: (code: string) => void;
  readonly onCancel: () => void;
  /** Whatever the person needs before the code field. */
  readonly children: ReactNode;
}

/** A form whose one input is a six-digit code from the app: enrollment and a code refresh. */
function CodeForm({
  submitLabel,
  pendingLabel,
  outcome,
  className,
  onSubmit,
  onCancel,
  children,
}: CodeFormProps) {
  const [code, setCode] = useState('');
  return (
    <form
      className={className}
      aria-label={submitLabel}
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit(code.trim());
      }}
    >
      {children}
      <CodeField
        label={t('second_factor.code_from_the_app')}
        hint={t('second_factor.six_digits')}
        value={code}
        onChange={setCode}
      />
      <Failure outcome={outcome} />
      <div className={styles['actions']}>
        <button className={buttons['primary']} type="submit" disabled={outcome.isPending}>
          {outcome.isPending ? pendingLabel : submitLabel}
        </button>
        <button className={buttons['secondary']} type="button" onClick={onCancel}>
          {t('checklist_steps.cancel')}
        </button>
      </div>
    </form>
  );
}

type Issued = (codes: readonly string[]) => void;

/** Hands the recovery codes from a write's reply to the view that shows them. */
function issuing(onIssued: Issued): { onSuccess: (reply: RecoveryCodes) => void } {
  return {
    onSuccess: ({ recoveryCodes }) => {
      onIssued(recoveryCodes);
    },
  };
}

interface EnrolmentProps {
  readonly setup: MfaSetup;
  readonly onEnabled: Issued;
  readonly onCancel: () => void;
}

/** Step two of enrollment: the secret to scan or type, and the first code from the app. */
function Enrolment({ setup, onEnabled, onCancel }: EnrolmentProps) {
  const enable = useEnableMfa();
  return (
    <CodeForm
      submitLabel={t('second_factor.turn_on')}
      pendingLabel="Checking…"
      outcome={enable}
      className={surfaces['card']}
      onSubmit={(code) => {
        enable.mutate(code, issuing(onEnabled));
      }}
      onCancel={onCancel}
    >
      <p className={styles['step']}>{t('second_factor.1_scan_this_code_with')}</p>
      <div className={styles['setup']}>
        <QrCode
          value={setup.uri}
          label={t('second_factor.scan_with_your_authenticator_app')}
          className={styles['qr']}
        />
        <div className={styles['secret-block']}>
          <p className={styles['secret-label']}>{t('second_factor.secret')}</p>
          <p className={styles['secret']} aria-label={t('second_factor.secret')}>
            {setup.secret}
          </p>
          <CopyButton label={t('second_factor.secret_2')} value={setup.secret} />
        </div>
      </div>
      <p className={styles['step']}>{t('second_factor.2_enter_the_six_digit')}</p>
    </CodeForm>
  );
}

/** The recovery codes, shown this once; the person confirms they are kept before they go. */
function RecoveryCodeList({
  codes,
  onDone,
}: {
  readonly codes: readonly string[];
  readonly onDone: () => void;
}) {
  return (
    <div className={surfaces['card']} role="group" aria-label={t('second_factor.recovery_codes')}>
      <p className={styles['step']}>{t('second_factor.keep_these_recovery_codes_somewhere')}</p>
      <ol className={styles['codes']}>
        {codes.map((recoveryCode) => (
          <li key={recoveryCode}>{recoveryCode}</li>
        ))}
      </ol>
      <div className={styles['actions']}>
        <button className={buttons['primary']} type="button" onClick={onDone}>
          {t('second_factor.i_have_saved_these')}
        </button>
        <CopyButton
          label={t('second_factor.all_recovery_codes')}
          value={codes.join('\n')}
          className={buttons['secondary']}
        />
      </div>
    </div>
  );
}

/** A code from the app buys a fresh set of recovery codes. */
function RefreshSheet({
  onIssued,
  onClose,
}: {
  readonly onIssued: Issued;
  readonly onClose: () => void;
}) {
  const refresh = useNewRecoveryCodes();
  return (
    <Sheet
      title={t('second_factor.new_recovery_codes')}
      onClose={onClose}
      initialFocus="first-field"
    >
      <CodeForm
        submitLabel={t('second_factor.get_new_codes')}
        pendingLabel="Checking…"
        outcome={refresh}
        onSubmit={(code) => {
          refresh.mutate(code, issuing(onIssued));
        }}
        onCancel={onClose}
      >
        <p className={styles['step']}>{t('second_factor.the_codes_you_have_now')}</p>
      </CodeForm>
    </Sheet>
  );
}

/** Turning the factor off: the password and a code, so a stolen session cannot. */
function DisableSheet({ onClose }: { readonly onClose: () => void }) {
  const disable = useDisableMfa();
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  return (
    <ConfirmSheet
      title={t('second_factor.turn_off_the_second_factor')}
      confirmLabel={disable.isPending ? 'Turning off…' : 'Turn off'}
      disabled={disable.isPending}
      error={disable.isError ? describeApiFailure(disable.error) : undefined}
      onConfirm={() => {
        disable.mutate({ password, code: code.trim() }, { onSuccess: onClose });
      }}
      onClose={onClose}
    >
      <p className={confirm['text']}>{t('second_factor.signing_in_will_need_the')}</p>
      <TextField
        label={t('vault.password')}
        type="password"
        autoComplete="current-password"
        value={password}
        onChange={setPassword}
        required
      />
      <CodeField
        label={t('second_factor.code')}
        hint={t('second_factor.six_digits_from_the_app')}
        value={code}
        onChange={setCode}
        recoveryToo
      />
    </ConfirmSheet>
  );
}

interface StatusProps {
  readonly enabled: boolean;
  readonly recoveryCodesLeft: number;
  /** CREDENTIAL_KEY is set on the Worker, so the factor can be changed at all. */
  readonly keyed: boolean;
  readonly setup: Outcome;
  readonly onEnrol: () => void;
  readonly onRefresh: () => void;
  readonly onDisable: () => void;
}

/** Where the factor stands, and the ways to change it. */
function Status({
  enabled,
  recoveryCodesLeft,
  keyed,
  setup,
  onEnrol,
  onRefresh,
  onDisable,
}: StatusProps) {
  return (
    <>
      <div className={surfaces['status']}>
        <Icon name={enabled ? 'shield' : 'lock'} />
        <span>
          {enabled
            ? `On · ${String(recoveryCodesLeft)} recovery ${recoveryCodesLeft === 1 ? 'code' : 'codes'} left`
            : 'Off · the password alone signs you in'}
        </span>
        {keyed ? (
          <span className={surfaces['status-actions']}>
            {enabled ? (
              <>
                <button
                  className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
                  type="button"
                  onClick={onRefresh}
                >
                  {t('second_factor.new_recovery_codes')}
                </button>
                <button
                  className={`${buttons['danger'] ?? ''} ${buttons['small'] ?? ''}`}
                  type="button"
                  onClick={onDisable}
                >
                  {t('second_factor.turn_off')}
                </button>
              </>
            ) : (
              <button
                className={`${buttons['accent'] ?? ''} ${buttons['small'] ?? ''}`}
                type="button"
                disabled={setup.isPending}
                onClick={onEnrol}
              >
                <Icon name="plus" />
                {setup.isPending ? 'Starting…' : 'Add an authenticator app'}
              </button>
            )}
          </span>
        ) : null}
      </div>
      {keyed ? null : <p className={styles['note']}>{KEY_MISSING}</p>}
      <Failure outcome={setup} />
    </>
  );
}

export function SecondFactor() {
  const session = useSession();
  const status = useMfaStatus();
  const setup = useSetupMfa();
  const [view, setView] = useState<View>({ kind: 'status' });
  const toStatus = () => {
    setView({ kind: 'status' });
  };
  const showCodes: Issued = (codes) => {
    setView({ kind: 'codes', codes });
  };

  return (
    <Section title={t('second_factor.second_factor')}>
      {view.kind === 'enrol' ? (
        <Enrolment setup={view.setup} onEnabled={showCodes} onCancel={toStatus} />
      ) : null}
      {view.kind === 'codes' ? <RecoveryCodeList codes={view.codes} onDone={toStatus} /> : null}
      {view.kind === 'enrol' || view.kind === 'codes' ? null : (
        <QueryState
          query={status}
          what="second factor"
          render={({ enabled, recoveryCodesLeft }) => (
            <Status
              enabled={enabled}
              recoveryCodesLeft={recoveryCodesLeft}
              keyed={session.data?.credentials === true}
              setup={setup}
              onEnrol={() => {
                setup.mutate(undefined, {
                  onSuccess: (result) => {
                    setView({ kind: 'enrol', setup: result });
                  },
                });
              }}
              onRefresh={() => {
                setView({ kind: 'refresh' });
              }}
              onDisable={() => {
                setView({ kind: 'disable' });
              }}
            />
          )}
        />
      )}
      {view.kind === 'refresh' ? <RefreshSheet onIssued={showCodes} onClose={toStatus} /> : null}
      {view.kind === 'disable' ? <DisableSheet onClose={toStatus} /> : null}
    </Section>
  );
}
