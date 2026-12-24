// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { type ReactNode, useEffect, useState } from 'react';
import { CREDENTIALS_HIDE_AFTER_MS } from '../../shared/constants.ts';
import { formatWhen } from '../../shared/date-format.ts';
import { canRevealSecrets } from '../../shared/roles.ts';
import {
  CREDENTIAL_LABELS,
  type Credentials as CredentialValues,
  credentialsEnvelopeSchema,
  type CredentialStatus,
  EMPTY_CREDENTIALS,
} from '../../shared/schemas/credentials.ts';
import {
  ACCESS_LABELS,
  accessEnvelopeSchema,
  EMPTY_ACCESS,
  type PropertyAccess,
} from '../../shared/schemas/property-access.ts';
import { useDeleteSealed, useRevealSealed, useSaveSealed } from '../api/hooks.ts';
import { describeApiFailure, type Parser } from '../api/http.ts';
import { useMayWrite, useSession } from '../auth/session.ts';
import { t } from '../i18n/index.ts';
import buttons from '../styles/buttons.module.css';
import surfaces from '../styles/surfaces.module.css';
import { CopyButton } from './CopyButton.tsx';
import { SendOnceButton } from './CredentialExchange.tsx';
import styles from './Credentials.module.css';
import { AccessForm } from './forms/AccessForm.tsx';
import { CredentialsForm } from './forms/CredentialsForm.tsx';
import { Icon, type IconName } from './Icon.tsx';
import { RelationshipButton } from './Relationships.tsx';
import { RowAction } from './RowAction.tsx';
import { SealedRemoveConfirm } from './SealedRemoveConfirm.tsx';
import { Section, SectionAction } from './Section.tsx';
import { Sheet } from './Sheet.tsx';
import type { FormMutation } from './form/use-submit.ts';

// A sealed record: a device's hidden credentials, or a property's access
// codes. The page knows only whether any exist; the values arrive on
// "Reveal" (which the history records), stay on screen for a minute or
// until hidden, and never sit in the query cache. Editing reveals first so
// the form starts from what is stored. The two records differ only in
// their fields, words, and routes, which a variant supplies.

type CredentialsProps =
  | {
      readonly itemId: string;
      readonly status: CredentialStatus;
      /** The device's name, for its "Send once" link. */
      readonly itemName: string;
    }
  | { readonly propertyId: string; readonly status: CredentialStatus };

interface SealedFormProps<TRecord> {
  readonly initial: TRecord;
  readonly mutation: FormMutation<TRecord>;
  readonly onSaved: () => void;
  readonly onCancel: () => void;
}

/** What tells one sealed record from the other. */
interface SealedVariant<TRecord extends Readonly<Record<keyof TRecord, string>>, TReply> {
  readonly path: (id: string) => string;
  readonly reply: Parser<TReply>;
  readonly record: (reply: TReply) => TRecord;
  readonly labels: Readonly<Record<keyof TRecord & string, string>>;
  readonly secrets: ReadonlySet<keyof TRecord & string>;
  readonly empty: TRecord;
  readonly icon: IconName;
  /** The section title ("Credentials") and the noun the buttons use ("credentials"). */
  readonly title: string;
  readonly referenceType: 'credential' | 'access';
  /** Whether a manager may send the login on by one-time link: a device's, not a door's. */
  readonly sendsOnce: boolean;
  readonly noun: string;
  /** What the section says without a key, without a record, and before removing one. */
  readonly off: string;
  readonly none: string;
  readonly removeWarning: string;
  readonly form: (props: SealedFormProps<TRecord>) => ReactNode;
}

const DEVICE_CREDENTIALS: SealedVariant<CredentialValues, { credentials: CredentialValues }> = {
  path: (id) => `/api/items/${id}/credentials`,
  reply: credentialsEnvelopeSchema,
  record: (reply) => reply.credentials,
  labels: CREDENTIAL_LABELS,
  secrets: new Set(['password', 'sshPassword', 'sshKey']),
  empty: EMPTY_CREDENTIALS,
  icon: 'lock',
  title: 'Credentials',
  referenceType: 'credential',
  sendsOnce: true,
  noun: 'credentials',
  off: 'Device credentials are off — set the CREDENTIAL_KEY secret to store them.',
  none: 'No credentials stored — add one and it is encrypted at rest.',
  removeWarning: 'The stored login and SSH details for this device will be deleted.',
  form: (props) => <CredentialsForm {...props} />,
};

const PROPERTY_ACCESS: SealedVariant<PropertyAccess, { access: PropertyAccess }> = {
  path: (id) => `/api/properties/${id}/access`,
  reply: accessEnvelopeSchema,
  record: (reply) => reply.access,
  labels: ACCESS_LABELS,
  secrets: new Set(['alarmCode', 'gateCode', 'lockboxCode']),
  empty: EMPTY_ACCESS,
  icon: 'key',
  title: 'Access codes',
  referenceType: 'access',
  sendsOnce: false,
  noun: 'access codes',
  off: 'Access codes are off — set the CREDENTIAL_KEY secret to store them.',
  none: 'No access codes stored — add one and it is encrypted at rest.',
  removeWarning:
    'The stored alarm, gate, and lockbox codes and access notes for this property will be deleted.',
  form: (props) => <AccessForm {...props} />,
};

/** One revealed value: secrets masked until their eye is pressed. */
export function Revealed({
  label,
  secret,
  value,
}: {
  readonly label: string;
  readonly secret: boolean;
  readonly value: string;
}) {
  const [shown, setShown] = useState(!secret);
  return (
    <div className={styles['row']}>
      <dt>{label}</dt>
      <dd>
        <span className={styles['value']} aria-label={shown ? undefined : `${label} hidden`}>
          {shown ? value : '••••••••'}
        </span>
        <span className={styles['tools']}>
          {secret ? (
            <button
              className={`${buttons['ghost'] ?? ''} ${buttons['small'] ?? ''}`}
              type="button"
              aria-pressed={shown}
              aria-label={shown ? `Hide ${label}` : `Show ${label}`}
              onClick={() => {
                setShown((previous) => !previous);
              }}
            >
              <Icon name={shown ? 'eye-off' : 'eye'} />
            </button>
          ) : null}
          <CopyButton label={label} value={value} />
        </span>
      </dd>
    </div>
  );
}

function SealedRecord<TRecord extends Readonly<Record<keyof TRecord, string>>, TReply>({
  variant,
  id,
  name,
  status,
}: {
  readonly variant: SealedVariant<TRecord, TReply>;
  readonly id: string;
  /** What the stored record is called where a one-time link names it. */
  readonly name: string;
  readonly status: CredentialStatus;
}) {
  const session = useSession();
  const path = variant.path(id);
  const reveal = useRevealSealed(path, variant.reply);
  const save = useSaveSealed(path, `${variant.title} saved`);
  const remove = useDeleteSealed(path, `${variant.title} removed`);
  const [revealed, setRevealed] = useState<TRecord | null>(null);
  const [editing, setEditing] = useState<TRecord | null>(null);
  const [removing, setRemoving] = useState(false);
  const enabled = session.data?.credentials === true;
  const role = session.data?.role;
  // Only a manager may reveal a secret — or a field seat a manager has granted
  // it; a plain user sees that one exists but never its buttons, and the reveal
  // route answers 403.
  const mayReveal =
    role !== undefined &&
    canRevealSecrets({ role, revealGranted: session.data?.revealGranted === true });
  // Storing and removing the record are writes a field seat does not make,
  // granted the reveal or not.
  const mayWrite = useMayWrite();
  const saves = mayWrite({ method: 'PUT', path });
  const removes = mayWrite({ method: 'DELETE', path });

  // Whatever was revealed goes away after a minute, or with the page.
  useEffect(() => {
    if (revealed === null) {
      return;
    }
    const timer = setTimeout(() => {
      setRevealed(null);
    }, CREDENTIALS_HIDE_AFTER_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [revealed]);

  const revealThen = (then: (values: TRecord) => void) => {
    reveal.mutate(undefined, {
      onSuccess: (reply) => {
        then(variant.record(reply));
      },
    });
  };
  // The form takes the save mutation by its shape; spelling that shape out
  // here keeps the record type generic across both variants.
  const saveForm: FormMutation<TRecord> = {
    isPending: save.isPending,
    mutate: (variables, options) => {
      save.mutate(variables, options);
    },
  };
  const failure = reveal.error ?? remove.error;
  const error = failure === null ? undefined : describeApiFailure(failure);

  return (
    <>
      {editing === null ? null : (
        <Sheet
          title={status.stored ? `Edit ${variant.noun}` : `Add ${variant.noun}`}
          onClose={() => {
            setEditing(null);
          }}
          initialFocus="first-field"
        >
          {variant.form({
            initial: editing,
            mutation: saveForm,
            onSaved: () => {
              setEditing(null);
              setRevealed(null);
            },
            onCancel: () => {
              setEditing(null);
            },
          })}
        </Sheet>
      )}
      {removing ? (
        <SealedRemoveConfirm
          title={`Remove ${variant.noun}`}
          remove={remove}
          onRemoved={() => {
            setRemoving(false);
            setRevealed(null);
          }}
          onCancel={() => {
            setRemoving(false);
          }}
        >
          <p>{variant.removeWarning}</p>
        </SealedRemoveConfirm>
      ) : null}
      <Section title={variant.title}>
        {enabled ? null : (
          <div className={surfaces['empty']}>
            <Icon name={variant.icon} size="1.5rem" />
            <p>{variant.off}</p>
          </div>
        )}
        {enabled && !status.stored ? (
          <>
            {saves ? (
              <SectionAction>
                <button
                  className={`${buttons['accent'] ?? ''} ${buttons['small'] ?? ''}`}
                  type="button"
                  onClick={() => {
                    setEditing(variant.empty);
                  }}
                >
                  <Icon name="plus" />
                  {t('credentials.add')} {variant.noun}
                </button>
              </SectionAction>
            ) : null}
            <div className={surfaces['empty']}>
              <Icon name={variant.icon} size="1.5rem" />
              <p>{variant.none}</p>
            </div>
          </>
        ) : null}
        {enabled && status.stored ? (
          <div className={surfaces['card']}>
            <div className={surfaces['status']}>
              <Icon name={variant.icon} />
              <span>
                {t('credentials.stored_encrypted')}
                {status.updatedAt === null ? '' : ` · updated ${formatWhen(status.updatedAt)}`}
              </span>
              <span className={surfaces['status-actions']}>
                {mayReveal ? (
                  revealed === null ? (
                    <button
                      className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
                      type="button"
                      disabled={reveal.isPending}
                      onClick={() => {
                        revealThen(setRevealed);
                      }}
                    >
                      <Icon name="eye" />
                      {reveal.isPending ? 'Revealing…' : 'Reveal'}
                    </button>
                  ) : (
                    <button
                      className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
                      type="button"
                      onClick={() => {
                        setRevealed(null);
                      }}
                    >
                      <Icon name="eye-off" />
                      {t('credentials.hide')}
                    </button>
                  )
                ) : null}
                {mayReveal && variant.sendsOnce ? (
                  <SendOnceButton target={{ type: 'item', id }} name={name} />
                ) : null}
                <RelationshipButton type={variant.referenceType} id={id} name={variant.title} />
                {mayReveal && saves ? (
                  <RowAction
                    kind="edit"
                    label={`Edit ${variant.noun}`}
                    disabled={reveal.isPending}
                    onClick={() => {
                      if (revealed === null) {
                        revealThen(setEditing);
                      } else {
                        setEditing(revealed);
                      }
                    }}
                  />
                ) : null}
                {removes ? (
                  <RowAction
                    kind="remove"
                    label={`Remove ${variant.noun}`}
                    onClick={() => {
                      setRemoving(true);
                    }}
                  />
                ) : null}
              </span>
            </div>
            {error === undefined ? null : (
              <p className={styles['error']} role="alert">
                {error}
              </p>
            )}
            {revealed === null ? null : (
              <dl className={styles['revealed']} aria-label={`Revealed ${variant.noun}`}>
                {(Object.entries(variant.labels) as [keyof TRecord & string, string][])
                  .filter(([key]) => revealed[key] !== '')
                  .map(([key, label]) => (
                    <Revealed
                      key={key}
                      label={label}
                      secret={variant.secrets.has(key)}
                      value={revealed[key]}
                    />
                  ))}
              </dl>
            )}
            {revealed === null ? null : (
              <p className={styles['note']}>{t('credentials.hidden_again_in_a_minute')}</p>
            )}
          </div>
        ) : null}
      </Section>
    </>
  );
}

/** A device's credentials (`itemId`) or a property's access codes (`propertyId`). */
export function Credentials(props: CredentialsProps) {
  return 'itemId' in props ? (
    <SealedRecord
      variant={DEVICE_CREDENTIALS}
      id={props.itemId}
      name={`${props.itemName} admin login`}
      status={props.status}
    />
  ) : (
    <SealedRecord
      variant={PROPERTY_ACCESS}
      id={props.propertyId}
      name={PROPERTY_ACCESS.title}
      status={props.status}
    />
  );
}
