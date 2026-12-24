// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { formatWhen } from '../../shared/date-format.ts';
import {
  type CredentialRequest,
  CREDENTIAL_REQUEST_STATE_LABELS,
} from '../../shared/schemas/credential-request.ts';
import {
  type SecretLink,
  type SecretLinkInput,
  type SecretLinkState,
  secretLinkState,
} from '../../shared/schemas/secret-link.ts';
import { shownCreator, shownName } from '../../shared/schemas/user.ts';
import { VAULT_CATEGORY_LABELS } from '../../shared/schemas/vault.ts';
import { credentialRequestMark, SECRET_LINK_MARKS } from '../../shared/status-marks.ts';
import {
  useAskForCredential,
  useCancelCredentialRequest,
  useCredentialRequests,
  useDecideCredentialRequest,
} from '../api/credential-requests.ts';
import {
  secretLinkPath,
  type SecretLinkTarget,
  useCreateSecretLink,
  useRevokeSecretLink,
  useSecretLinks,
} from '../api/secret-links.ts';
import { useMayWrite } from '../auth/session.ts';
import { t } from '../i18n/index.ts';
import { QueryState } from '../pages/query-state.tsx';
import buttons from '../styles/buttons.module.css';
import confirm from '../styles/confirm.module.css';
import surfaces from '../styles/surfaces.module.css';
import styles from './CredentialExchange.module.css';
import { CredentialRequestForm } from './forms/CredentialRequestForm.tsx';
import { SECRET_LINK_LIFE, ShareLinkForm } from './forms/ShareLinkForm.tsx';
import { Icon } from './Icon.tsx';
import { LockedAction, PlanNote, usePlanFeature } from './PlanFeature.tsx';
import { RemoveSheet } from './RemoveSheet.tsx';
import { SecretReveal } from './SecretReveal.tsx';
import { Section } from './Section.tsx';
import { Sheet } from './Sheet.tsx';
import { StatusMark } from './StatusMark.tsx';
import type { FormMutation } from './form/use-submit.ts';

// Credential exchange on a client's page, for the team:
//
//   * "Send once" beside a vault entry or a device's stored login makes a
//     one-time link and hands its URL over exactly once, through the same
//     SecretReveal a share link and an API token use;
//   * "One-time links" lists where those links went and how each ended, with
//     Revoke for the ones still waiting to be opened (managers only — the
//     Worker refuses the list to anyone else);
//   * "Credential requests" asks the client's portal account for a login and
//     shows what came back, with Accept and Reject for an answer waiting for
//     review (asking and deciding are a manager's).
//
// Nothing here ever holds a login: a link row carries its prefix, a request row
// its label, and the answer a client sends is reachable only through the
// vault's own reveal. On a tier without one-time links or credential requests,
// Send once and Ask the client are drawn locked with the plan that has them;
// revoking, canceling, and deciding what came back stay open.

/** "Send once" on a login, as its button says it. */
const SEND_ONCE = 'Send once';

interface SendOnceProps {
  readonly target: SecretLinkTarget;
  /** What the login is called: the vault entry's label or the device's name. */
  readonly name: string;
}

/** The "Send once" button and the sheet that makes a one-time link and shows its URL once. */
export function SendOnceButton({ target, name }: SendOnceProps) {
  const create = useCreateSecretLink(target);
  const plan = usePlanFeature('secret_links');
  const mayWrite = useMayWrite();
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState<string | null>(null);
  const close = () => {
    setOpen(false);
    setUrl(null);
  };
  // The create reply carries the only copy of the URL: it is kept here and
  // the form gets the plain success it expects.
  const formMutation: FormMutation<SecretLinkInput> = {
    isPending: create.isPending,
    mutate: (variables, options) => {
      create.mutate(variables, {
        onSuccess: (reply) => {
          setUrl(reply.url);
          options?.onSuccess?.();
        },
        onError: (error) => {
          options?.onError?.(error);
        },
      });
    },
  };
  // A field seat may be granted the reveal, never the sending.
  if (!mayWrite({ method: 'POST', path: secretLinkPath(target) })) {
    return null;
  }
  if (!plan.included) {
    return (
      <LockedAction
        label={SEND_ONCE}
        name={`${SEND_ONCE}: ${name}`}
        feature="secret_links"
        look="row"
      />
    );
  }
  return (
    <>
      <button
        className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
        type="button"
        aria-label={`${SEND_ONCE}: ${name}`}
        onClick={() => {
          setOpen(true);
        }}
      >
        <Icon name="link" />
        {SEND_ONCE}
      </button>
      {open ? (
        <Sheet title={`Send once: ${name}`} onClose={close} initialFocus="first-field">
          {url === null ? (
            <>
              <p className={styles['note']}>{t('credential_exchange.a_one_time_link_shows')}</p>
              <ShareLinkForm
                mutation={formMutation}
                submitLabel={t('credential_exchange.make_the_link')}
                onSaved={() => {
                  // The sheet stays open on the URL; Done on it closes the sheet.
                }}
                onCancel={close}
                life={SECRET_LINK_LIFE}
              />
            </>
          ) : (
            <SecretReveal
              label={t('credential_exchange.one_time_link')}
              secret={url}
              hint={t('credential_exchange.send_this_address_to_the')}
              onDone={close}
            />
          )}
        </Sheet>
      ) : null}
    </>
  );
}

function linkName(link: SecretLink): string {
  return link.label === '' ? `Link ${link.prefix}` : link.label;
}

/**
 * The moment that decided how a link stands, in the order secretLinkState
 * decides it: opened, else revoked, else the date it expires or expired. A
 * link revoked before its date is dated by the revoking, never "Expired"
 * on a day still to come.
 */
function linkMoment(link: SecretLink, state: SecretLinkState): string {
  if (link.viewedAt !== null) {
    return `Opened ${formatWhen(link.viewedAt)}`;
  }
  if (link.revokedAt !== null) {
    return `Revoked ${formatWhen(link.revokedAt)}`;
  }
  return `${state === 'live' ? 'Expires' : 'Expired'} ${formatWhen(link.expiresAt)}`;
}

interface LinkRowProps {
  readonly link: SecretLink;
  readonly now: number;
  readonly onRevoke: (link: SecretLink) => void;
}

function LinkRow({ link, now, onRevoke }: LinkRowProps) {
  const mayWrite = useMayWrite();
  const state = secretLinkState(link, now);
  return (
    <li className={surfaces['row']}>
      <div className={surfaces['row-text']}>
        <p className={surfaces['row-name']}>
          {linkName(link)}
          <code className={surfaces['code']}>{link.prefix}…</code>
          <StatusMark mark={SECRET_LINK_MARKS[state]} as="chip" />
        </p>
        <p className={`${surfaces['facts'] ?? ''} ${surfaces['dotted'] ?? ''}`}>
          <span>{link.sourceName === '' ? 'A login since removed' : link.sourceName}</span>
          <span>{linkMoment(link, state)}</span>
          {link.createdByUsername === '' ? null : (
            <span>
              {t('credential_exchange.made_by')} {shownCreator(link)}
            </span>
          )}
        </p>
      </div>
      {state === 'live' && mayWrite({ method: 'DELETE', path: `/api/secret-links/${link.id}` }) ? (
        <button
          className={`${buttons['danger'] ?? ''} ${buttons['small'] ?? ''}`}
          type="button"
          aria-label={`Revoke ${linkName(link)}`}
          onClick={() => {
            onRevoke(link);
          }}
        >
          {t('credential_exchange.revoke')}
        </button>
      ) : null}
    </li>
  );
}

/** Where a client's one-time links went and how each ended (managers). */
export function OneTimeLinks({ clientId }: { readonly clientId: string }) {
  const links = useSecretLinks(clientId, true);
  const revoke = useRevokeSecretLink();
  const [revoking, setRevoking] = useState<SecretLink | null>(null);
  // Decided against the moment the list was fetched, which its dates were true at.
  const now = links.dataUpdatedAt;
  return (
    <Section title={t('credential_exchange.one_time_links')} count={links.data?.links.length}>
      <PlanNote feature="secret_links" />
      <QueryState
        query={links}
        what="one-time links"
        render={({ links: list }) =>
          list.length === 0 ? (
            <div className={surfaces['empty']}>
              <Icon name="link" size="1.5rem" />
              <p>{t('credential_exchange.no_one_time_links_yet')}</p>
            </div>
          ) : (
            <ul className={surfaces['rows']} aria-label={t('credential_exchange.one_time_links')}>
              {list.map((link) => (
                <LinkRow key={link.id} link={link} now={now} onRevoke={setRevoking} />
              ))}
            </ul>
          )
        }
      />
      {revoking === null ? null : (
        <RemoveSheet
          title={`Revoke ${linkName(revoking)}?`}
          verb="Revoke"
          pendingLabel="Revoking…"
          id={revoking.id}
          mutation={revoke}
          onClose={() => {
            setRevoking(null);
          }}
        >
          <p className={confirm['text']}>{t('credential_exchange.the_link_stops_working_at')}</p>
        </RemoveSheet>
      )}
    </Section>
  );
}

interface RequestRowProps {
  readonly request: CredentialRequest;
  readonly manages: boolean;
  readonly onCancel: (request: CredentialRequest) => void;
  readonly onReject: (request: CredentialRequest) => void;
}

function RequestRow({ request, manages, onCancel, onReject }: RequestRowProps) {
  const accept = useDecideCredentialRequest('accept');
  return (
    <li className={surfaces['row']}>
      <div className={surfaces['row-text']}>
        <p className={surfaces['row-name']}>
          {request.label}
          <StatusMark mark={credentialRequestMark(request.state, 'team')} as="chip" />
        </p>
        <p className={`${surfaces['facts'] ?? ''} ${surfaces['dotted'] ?? ''}`}>
          <span>{VAULT_CATEGORY_LABELS[request.category]}</span>
          <span>
            {t('credential_exchange.asked_by')}{' '}
            {shownName({
              username: request.requestedByUsername,
              displayName: request.requestedByDisplayName,
            })}{' '}
            {formatWhen(request.requestedAt)}
          </span>
          {request.submittedAt === null ? null : (
            <span>
              {t('credential_exchange.sent_by')}{' '}
              {shownName({
                username: request.submittedByUsername,
                displayName: request.submittedByDisplayName,
              })}{' '}
              {formatWhen(request.submittedAt)}
            </span>
          )}
          {request.decidedAt === null ? null : (
            <span>
              {CREDENTIAL_REQUEST_STATE_LABELS[request.state]} {t('credential_exchange.by')}{' '}
              {shownName({
                username: request.decidedByUsername,
                displayName: request.decidedByDisplayName,
              })}{' '}
              {formatWhen(request.decidedAt)}
            </span>
          )}
        </p>
        {request.message === '' ? null : <p className={styles['message']}>{request.message}</p>}
      </div>
      {manages && request.state === 'open' ? (
        <button
          className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
          type="button"
          aria-label={`Cancel request: ${request.label}`}
          onClick={() => {
            onCancel(request);
          }}
        >
          {t('credential_exchange.cancel_request')}
        </button>
      ) : null}
      {manages && request.state === 'submitted' ? (
        <span className={styles['decide']}>
          <button
            className={`${buttons['primary'] ?? ''} ${buttons['small'] ?? ''}`}
            type="button"
            disabled={accept.isPending}
            aria-label={`Accept into the vault: ${request.label}`}
            onClick={() => {
              accept.mutate(request.id);
            }}
          >
            <Icon name="check" />
            {t('credential_exchange.accept_into_the_vault')}
          </button>
          <button
            className={`${buttons['danger'] ?? ''} ${buttons['small'] ?? ''}`}
            type="button"
            aria-label={`Reject: ${request.label}`}
            onClick={() => {
              onReject(request);
            }}
          >
            {t('credential_exchange.reject')}
          </button>
        </span>
      ) : null}
    </li>
  );
}

/** The add action of the credential requests. */
const ASK_THE_CLIENT = 'Ask the client';

interface CredentialRequestsProps {
  readonly clientId: string;
  /** Whether the reader may ask and decide: a manager. */
  readonly manages: boolean;
}

/** The logins asked of a client's portal account, and what came back. */
export function CredentialRequests({ clientId, manages }: CredentialRequestsProps) {
  const requests = useCredentialRequests(clientId);
  const ask = useAskForCredential(clientId);
  const cancel = useCancelCredentialRequest();
  const reject = useDecideCredentialRequest('reject');
  const plan = usePlanFeature('credential_requests');
  const [cancelling, setCancelling] = useState<CredentialRequest | null>(null);
  const [rejecting, setRejecting] = useState<CredentialRequest | null>(null);
  const asks = manages && plan.included;
  return (
    <Section
      title={t('credential_exchange.credential_requests')}
      count={requests.data?.requests.length}
      addLabel={asks ? ASK_THE_CLIENT : undefined}
      addForm={
        asks
          ? (close) => <CredentialRequestForm mutation={ask} onSaved={close} onCancel={close} />
          : undefined
      }
      actions={manages && !plan.included ? <LockedAction label={ASK_THE_CLIENT} /> : undefined}
    >
      {manages ? <PlanNote feature="credential_requests" /> : null}
      <p className={styles['note']}>{t('credential_exchange.ask_the_client_s_portal')}</p>
      <QueryState
        query={requests}
        what="credential requests"
        render={({ requests: list }) =>
          list.length === 0 ? (
            <div className={surfaces['empty']}>
              <Icon name="key" size="1.5rem" />
              <p>{t('credential_exchange.no_credential_requests_yet_ask')}</p>
            </div>
          ) : (
            <ul
              className={surfaces['rows']}
              aria-label={t('credential_exchange.credential_requests')}
            >
              {list.map((request) => (
                <RequestRow
                  key={request.id}
                  request={request}
                  manages={manages}
                  onCancel={setCancelling}
                  onReject={setRejecting}
                />
              ))}
            </ul>
          )
        }
      />
      {cancelling === null ? null : (
        <RemoveSheet
          title={`Cancel the request for ${cancelling.label}?`}
          verb="Cancel request"
          pendingLabel="Canceling…"
          id={cancelling.id}
          mutation={cancel}
          onClose={() => {
            setCancelling(null);
          }}
        >
          <p className={confirm['text']}>{t('credential_exchange.the_client_no_longer_sees')}</p>
        </RemoveSheet>
      )}
      {rejecting === null ? null : (
        <RemoveSheet
          title={`Reject ${rejecting.label}?`}
          verb="Reject and destroy"
          pendingLabel="Rejecting…"
          id={rejecting.id}
          mutation={reject}
          onClose={() => {
            setRejecting(null);
          }}
        >
          <p className={confirm['text']}>{t('credential_exchange.what_the_client_sent_is')}</p>
        </RemoveSheet>
      )}
    </Section>
  );
}
