// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { formatDay } from '../../shared/date-format.ts';
import { type CredentialRequest } from '../../shared/schemas/credential-request.ts';
import { shownName } from '../../shared/schemas/user.ts';
import { credentialRequestMark } from '../../shared/status-marks.ts';
import { useAnswerCredentialRequest, useCredentialRequests } from '../api/credential-requests.ts';
import { CredentialAnswerForm } from '../components/forms/CredentialRequestForm.tsx';
import { Icon } from '../components/Icon.tsx';
import { Section } from '../components/Section.tsx';
import { Sheet } from '../components/Sheet.tsx';
import { StatusMark } from '../components/StatusMark.tsx';
import { t } from '../i18n/index.ts';
import buttons from '../styles/buttons.module.css';
import surfaces from '../styles/surfaces.module.css';
import styles from './Portal.module.css';

// The logins the team has asked this client for. Each request says what is
// wanted and why; an open one has a Send button that opens a short form. What
// the client types goes to the team encrypted and is never shown here again —
// the row only says it was sent, and later whether the team used it. The
// section is drawn only once the team has asked something.

function AnswerButton({ request }: { readonly request: CredentialRequest }) {
  const answer = useAnswerCredentialRequest(request.id);
  const [open, setOpen] = useState(false);
  const close = () => {
    setOpen(false);
  };
  return (
    <>
      <button
        className={`${buttons['primary'] ?? ''} ${buttons['small'] ?? ''}`}
        type="button"
        aria-label={`Send: ${request.label}`}
        onClick={() => {
          setOpen(true);
        }}
      >
        <Icon name="lock" />
        {t('portal_credential_requests.send')}
      </button>
      {open ? (
        <Sheet title={`Send: ${request.label}`} onClose={close} initialFocus="first-field">
          <p className={styles['muted']}>{t('portal_credential_requests.what_you_type_here_is')}</p>
          <CredentialAnswerForm mutation={answer} onSaved={close} onCancel={close} />
        </Sheet>
      ) : null}
    </>
  );
}

export function PortalCredentialRequests({ clientId }: { readonly clientId: string }) {
  const requests = useCredentialRequests(clientId);
  const list = requests.data?.requests ?? [];
  if (list.length === 0) {
    return null;
  }
  return (
    <Section title={t('portal_credential_requests.logins_the_team_asked_for')} count={list.length}>
      <ul
        className={surfaces['rows']}
        aria-label={t('portal_credential_requests.logins_the_team_asked_for')}
      >
        {list.map((request) => (
          <li key={request.id} className={surfaces['row']}>
            <div className={surfaces['row-text']}>
              <p className={surfaces['row-name']}>
                {request.label}
                <StatusMark mark={credentialRequestMark(request.state, 'client')} as="chip" />
              </p>
              <p className={surfaces['facts']}>
                <span>
                  {t('credential_exchange.asked_by')}{' '}
                  {shownName({
                    username: request.requestedByUsername,
                    displayName: request.requestedByDisplayName,
                  })}{' '}
                  {t('item_links.on')} {formatDay(request.requestedAt)}
                </span>
              </p>
              {request.message === '' ? null : <p className={styles['muted']}>{request.message}</p>}
            </div>
            {request.state === 'open' ? <AnswerButton request={request} /> : null}
          </li>
        ))}
      </ul>
    </Section>
  );
}
