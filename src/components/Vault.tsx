// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useEffect, useState } from 'react';
import { Link } from 'wouter';
import { CREDENTIALS_HIDE_AFTER_MS, MILLISECONDS_PER_SECOND } from '../../shared/constants.ts';
import { canManageUsers, canRevealSecrets } from '../../shared/roles.ts';
import {
  VAULT_CATEGORY_LABELS,
  type VaultEntry,
  type VaultEntryInput,
  type VaultReveal,
  type VaultTotp,
} from '../../shared/schemas/vault.ts';
import { credentialRequestMark, IMPORTED_MARK } from '../../shared/status-marks.ts';
import {
  useCreateVaultEntry,
  useDeleteVaultEntry,
  useRevealVaultEntry,
  useUpdateVaultEntry,
  useVault,
} from '../api/vault.ts';
import { useMayWrite, useSession } from '../auth/session.ts';
import { t } from '../i18n/index.ts';
import { QueryState } from '../pages/query-state.tsx';
import buttons from '../styles/buttons.module.css';
import surfaces from '../styles/surfaces.module.css';
import { CopyButton } from './CopyButton.tsx';
import { CredentialRequests, OneTimeLinks, SendOnceButton } from './CredentialExchange.tsx';
import credentials from './Credentials.module.css';
import { Revealed } from './Credentials.tsx';
import { VaultForm } from './forms/VaultForm.tsx';
import { Icon } from './Icon.tsx';
import { Abreast } from './PageLayout.tsx';
import { RelationshipButton } from './Relationships.tsx';
import { RowAction } from './RowAction.tsx';
import { SealedRemoveConfirm } from './SealedRemoveConfirm.tsx';
import { Section } from './Section.tsx';
import { Sheet } from './Sheet.tsx';
import { StatusMark } from './StatusMark.tsx';
import styles from './Vault.module.css';

// The client credential vault: the logins that belong to a client rather than a
// device — the ISP portal, the registrar, DNS, the Microsoft 365 admin, the
// camera cloud. The list shows a label, a category, and a username; the
// password, one-time-code seed, and notes arrive on a reveal (which a manager
// alone may do, which the audit log records), stay on screen for a minute, and
// never sit in the query cache. An entry with a seed shows a rotating code that
// ticks down over that minute. Nothing on this page carries a sealed value or a
// plaintext but the reveal itself.
//
// Credential exchange sits beside it: "Send once" on an entry makes a one-time
// link to it, and an entry a client sent through a credential request is marked
// as awaiting review — revealable, so a manager can check it, but neither sent
// on nor removed until it is accepted or rejected in the requests list below
// the vault.

const EMPTY_INPUT: VaultEntryInput = {
  label: '',
  category: 'other',
  username: '',
  password: '',
  totpSeed: '',
  notes: '',
};

/** Group the six digits of a code for reading: "123 456". */
const CODE_HALF = 3;

/** The rotating code, refreshed each second and ticking down to its next value. */
function LiveTotp({ totp }: { readonly totp: VaultTotp }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
    }, MILLISECONDS_PER_SECOND);
    return () => {
      clearInterval(timer);
    };
  }, []);
  const active = totp.codes.find((entry) => Date.parse(entry.expiresAt) > now) ?? totp.codes.at(-1);
  if (active === undefined) {
    return null;
  }
  const remaining = Math.max(
    0,
    Math.ceil((Date.parse(active.expiresAt) - now) / MILLISECONDS_PER_SECOND),
  );
  const grouped = `${active.code.slice(0, CODE_HALF)} ${active.code.slice(CODE_HALF)}`;
  return (
    <div className={credentials['row']}>
      <dt>{t('vault.one_time_code')}</dt>
      <dd>
        <span className={styles['code']}>{grouped}</span>
        <span className={styles['countdown']} aria-label={`Valid for ${String(remaining)} seconds`}>
          {remaining}
          {t('vault.s')}
        </span>
        <CopyButton label={t('vault.one_time_code_2')} value={active.code} />
      </dd>
    </div>
  );
}

/** What a reveal shows: the secret fields that are present, and any live code. */
function RevealedEntry({ reveal }: { readonly reveal: VaultReveal }) {
  const { secret, totp } = reveal;
  return (
    <dl className={credentials['revealed']} aria-label={t('vault.revealed_vault_entry')}>
      {secret.password === '' ? null : (
        <Revealed label={t('vault.password')} secret value={secret.password} />
      )}
      {secret.totpSeed === '' ? null : (
        <Revealed label={t('vault.one_time_code_seed')} secret value={secret.totpSeed} />
      )}
      {totp === null ? null : <LiveTotp totp={totp} />}
      {secret.notes === '' ? null : (
        <Revealed label={t('notes_log.notes_2')} secret={false} value={secret.notes} />
      )}
    </dl>
  );
}

function VaultRow({
  entry,
  mayReveal,
}: {
  readonly entry: VaultEntry;
  readonly mayReveal: boolean;
}) {
  const reveal = useRevealVaultEntry(entry.id);
  const update = useUpdateVaultEntry(entry.id);
  const remove = useDeleteVaultEntry(entry.id);
  // A field seat granted the reveal reads an entry and changes none.
  const mayWrite = useMayWrite();
  const edits = mayWrite({ method: 'PUT', path: `/api/vault/${entry.id}` });
  const removes = mayWrite({ method: 'DELETE', path: `/api/vault/${entry.id}` });
  const [revealed, setRevealed] = useState<VaultReveal | null>(null);
  const [editing, setEditing] = useState<VaultEntryInput | null>(null);
  const [removing, setRemoving] = useState(false);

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

  const editFrom = (result: VaultReveal) => {
    setEditing({
      label: result.entry.label,
      category: result.entry.category,
      username: result.entry.username,
      password: result.secret.password,
      totpSeed: result.secret.totpSeed,
      notes: result.secret.notes,
    });
  };
  const error = reveal.error?.message ?? remove.error?.message;
  const submitted = entry.review === 'submitted';

  return (
    <li className={surfaces['row']}>
      <div className={surfaces['row-lines']}>
        <p className={surfaces['row-name']}>
          <Icon name="key" size="1rem" />
          {entry.label}
          {submitted ? (
            <StatusMark mark={credentialRequestMark('submitted', 'team')} as="chip" />
          ) : null}
          {entry.importBatchId === null ? null : (
            <Link href={`/imports/${entry.importBatchId}`} className={styles['imported']}>
              <StatusMark mark={IMPORTED_MARK} as="chip" />
            </Link>
          )}
        </p>
        <p className={`${surfaces['facts'] ?? ''} ${surfaces['dotted'] ?? ''}`}>
          <span>{VAULT_CATEGORY_LABELS[entry.category]}</span>
          {entry.username === '' ? null : <span>{entry.username}</span>}
        </p>
      </div>
      <div className={`${surfaces['row-actions'] ?? ''} ${styles['actions'] ?? ''}`}>
        {mayReveal ? (
          revealed === null ? (
            <button
              className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
              type="button"
              aria-label={`Reveal ${entry.label}`}
              disabled={reveal.isPending}
              onClick={() => {
                reveal.mutate(undefined, { onSuccess: setRevealed });
              }}
            >
              <Icon name="eye" />
              {reveal.isPending ? 'Revealing…' : 'Reveal'}
            </button>
          ) : (
            <button
              className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
              type="button"
              aria-label={`Hide ${entry.label}`}
              onClick={() => {
                setRevealed(null);
              }}
            >
              <Icon name="eye-off" />
              {t('credentials.hide')}
            </button>
          )
        ) : null}
        {mayReveal && !submitted ? (
          <SendOnceButton target={{ type: 'vault', id: entry.id }} name={entry.label} />
        ) : null}
        <RelationshipButton type="vault" id={entry.id} name={entry.label} />
        {mayReveal && edits ? (
          <RowAction
            kind="edit"
            label={`Edit ${entry.label}`}
            disabled={reveal.isPending}
            onClick={() => {
              if (revealed === null) {
                reveal.mutate(undefined, { onSuccess: editFrom });
              } else {
                editFrom(revealed);
              }
            }}
          />
        ) : null}
        {submitted || !removes ? null : (
          <RowAction
            kind="remove"
            label={`Remove ${entry.label}`}
            onClick={() => {
              setRemoving(true);
            }}
          />
        )}
      </div>
      {error === undefined && revealed === null ? null : (
        <div className={styles['opened']}>
          {error === undefined ? null : (
            <p className={credentials['error']} role="alert">
              {error}
            </p>
          )}
          {revealed === null ? null : (
            <>
              <RevealedEntry reveal={revealed} />
              <p className={credentials['note']}>{t('credentials.hidden_again_in_a_minute')}</p>
            </>
          )}
        </div>
      )}
      {editing === null ? null : (
        <Sheet
          title={`Edit ${entry.label}`}
          onClose={() => {
            setEditing(null);
          }}
          initialFocus="first-field"
        >
          <VaultForm
            initial={editing}
            mutation={update}
            onSaved={() => {
              setEditing(null);
              setRevealed(null);
            }}
            onCancel={() => {
              setEditing(null);
            }}
          />
        </Sheet>
      )}
      {removing ? (
        <SealedRemoveConfirm
          title={t('vault.remove_vault_entry')}
          remove={remove}
          onRemoved={() => {
            setRemoving(false);
            setRevealed(null);
          }}
          onCancel={() => {
            setRemoving(false);
          }}
        >
          <p>
            {t('vault.the_stored_login_for')}
            {entry.label}
            {t('vault.will_be_deleted')}
          </p>
        </SealedRemoveConfirm>
      ) : null}
    </li>
  );
}

/** The vault section on a client page, and the credential exchange beside it. */
export function Vault({ clientId }: { readonly clientId: string }) {
  const session = useSession();
  const list = useVault(clientId);
  const create = useCreateVaultEntry(clientId);
  const enabled = session.data?.credentials === true;
  const role = session.data?.role;
  const mayReveal =
    role !== undefined &&
    canRevealSecrets({ role, revealGranted: session.data?.revealGranted === true });
  // Asking for a login and deciding what came back are a manager's; a field
  // seat granted the reveal reads the requests.
  const mayWrite = useMayWrite();
  const decidesRequests =
    mayReveal && mayWrite({ method: 'POST', path: `/api/clients/${clientId}/credential-requests` });

  const addForm = enabled
    ? (close: () => void) => (
        <VaultForm initial={EMPTY_INPUT} mutation={create} onSaved={close} onCancel={close} />
      )
    : undefined;

  return (
    <Abreast>
      <Section
        title={t('vault.vault')}
        count={enabled ? list.data?.entries.length : undefined}
        addLabel={enabled ? 'Add entry' : undefined}
        addForm={addForm}
      >
        {enabled ? (
          <QueryState
            query={list}
            what="vault entries"
            render={({ entries }) =>
              entries.length === 0 ? (
                <div className={surfaces['empty']}>
                  <Icon name="key" size="1.5rem" />
                  <p>{t('vault.no_vault_entries_yet_add')}</p>
                </div>
              ) : (
                <ul className={surfaces['rows']} aria-label={t('vault.vault')}>
                  {entries.map((entry) => (
                    <VaultRow key={entry.id} entry={entry} mayReveal={mayReveal} />
                  ))}
                </ul>
              )
            }
          />
        ) : (
          <div className={surfaces['empty']}>
            <Icon name="key" size="1.5rem" />
            <p>{t('vault.the_client_vault_is_off')}</p>
          </div>
        )}
      </Section>
      {enabled ? <CredentialRequests clientId={clientId} manages={decidesRequests} /> : null}
      {/* Sending a login, and reading where one went, is a manager's alone. */}
      {enabled && role !== undefined && canManageUsers(role) ? (
        <OneTimeLinks clientId={clientId} />
      ) : null}
    </Abreast>
  );
}
