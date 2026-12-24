// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { formatDay } from '../../shared/date-format.ts';
import {
  type ServiceRequest,
  serviceRequestPatchSchema,
  serviceRequestSubtitle,
} from '../../shared/schemas/service-request.ts';
import {
  useAnswerServiceRequest,
  useServiceRequests,
  useSetServiceRequestState,
} from '../api/service-requests.ts';
import { useMayWrite } from '../auth/session.ts';
import { t } from '../i18n/index.ts';
import { QueryState } from '../pages/query-state.tsx';
import buttons from '../styles/buttons.module.css';
import surfaces from '../styles/surfaces.module.css';
import { TextField } from './form/fields.tsx';
import { FormFrame } from './form/FormFrame.tsx';
import { useEntityForm } from './form/use-submit.ts';
import { Icon } from './Icon.tsx';
import styles from './ServiceRequests.module.css';
import { Sheet } from './Sheet.tsx';

// A client's service requests, newest first: the title, its state, who raised
// it and about which property, the details, and the team's answer. On the
// client page the team answers and closes (or reopens) each one from the end of
// its row; on the portal the client reads the same rows.

interface ServiceRequestsProps {
  readonly clientId: string;
  /** Whether the reader is the team: the reply and the close/reopen buttons. */
  readonly answers: boolean;
}

/** The team's answer, written over the page from what the request says now. */
function ReplySheet({
  request,
  onClose,
}: {
  readonly request: ServiceRequest;
  readonly onClose: () => void;
}) {
  const answer = useAnswerServiceRequest(request.id);
  const [response, setResponse] = useState(request.response);
  const frame = useEntityForm(serviceRequestPatchSchema, answer, { response }, onClose);
  return (
    <Sheet
      title={t('service_requests.reply_to', { name: request.title })}
      onClose={onClose}
      initialFocus="first-field"
    >
      <FormFrame {...frame} submitLabel={t('service_requests.save_reply')} onCancel={onClose}>
        {request.body === '' ? null : <p className={styles['asked']}>{request.body}</p>}
        <TextField
          label={t('service_requests.reply')}
          value={response}
          onChange={setResponse}
          error={frame.errors['response']}
          multiline
        />
      </FormFrame>
    </Sheet>
  );
}

function Row({
  request,
  answers,
}: {
  readonly request: ServiceRequest;
  readonly answers: boolean;
}) {
  // The team answers; a field seat of the team reads the answers.
  const mayWrite = useMayWrite();
  const replies =
    answers && mayWrite({ method: 'PATCH', path: `/api/service-requests/${request.id}` });
  const [replying, setReplying] = useState(false);
  const setState = useSetServiceRequestState(request.id);
  return (
    <li className={surfaces['row']}>
      <div className={`${surfaces['row-text'] ?? ''} ${surfaces['row-lines'] ?? ''}`}>
        <span className={surfaces['row-name']}>{request.title}</span>
        <span className={surfaces['facts']}>
          {serviceRequestSubtitle(request)} · {formatDay(request.createdAt)}
        </span>
        {request.body === '' ? null : <p className={styles['words']}>{request.body}</p>}
        {request.response === '' ? null : (
          <p className={`${styles['words'] ?? ''} ${styles['response'] ?? ''}`}>
            <span className={styles['label']}>{t('service_requests.reply_from_the_team')}</span>
            {request.response}
          </p>
        )}
      </div>
      {replies ? (
        <span className={surfaces['row-actions']}>
          <button
            className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
            type="button"
            onClick={() => {
              setReplying(true);
            }}
          >
            {request.response === ''
              ? t('service_requests.reply')
              : t('service_requests.edit_reply')}
          </button>
          <button
            className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
            type="button"
            disabled={setState.isPending}
            onClick={() => {
              // The state alone: the reply may have been written since this was read.
              setState.mutate(request.state === 'open' ? 'closed' : 'open');
            }}
          >
            {request.state === 'open' ? <Icon name="check" /> : null}
            {request.state === 'open'
              ? t('service_requests.close_request')
              : t('service_requests.reopen')}
          </button>
        </span>
      ) : null}
      {replying ? (
        <ReplySheet
          request={request}
          onClose={() => {
            setReplying(false);
          }}
        />
      ) : null}
    </li>
  );
}

export function ServiceRequests({ clientId, answers }: ServiceRequestsProps) {
  const requests = useServiceRequests(clientId);
  return (
    <QueryState
      query={requests}
      what="service requests"
      render={({ serviceRequests }) =>
        serviceRequests.length === 0 ? (
          <div className={surfaces['empty']}>
            <Icon name="mail" size="1.5rem" />
            <p>
              {answers
                ? 'No service requests yet. Add one when a client calls.'
                : 'No requests yet. Raise one and the team will answer here.'}
            </p>
          </div>
        ) : (
          <ul className={surfaces['rows']} aria-label={t('service_requests.service_requests')}>
            {serviceRequests.map((request) => (
              <Row key={request.id} request={request} answers={answers} />
            ))}
          </ul>
        )
      }
    />
  );
}
