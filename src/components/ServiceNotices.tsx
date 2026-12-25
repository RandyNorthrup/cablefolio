// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { formatWhen } from '../../shared/date-format.ts';
import {
  SERVICE_NOTICE_KIND_LABELS,
  SERVICE_NOTICE_KINDS,
  type ServiceNotice,
  type ServiceNoticeAudience,
  type ServiceNoticeDraft,
  serviceNoticeDraftSchema,
} from '../../shared/schemas/service-notice.ts';
import { shownCreator } from '../../shared/schemas/user.ts';
import {
  useSendServiceNotice,
  useServiceNotice,
  useServiceNoticeAudience,
  useServiceNotices,
  useTestServiceNotice,
} from '../api/identity.ts';
import { useSession } from '../auth/session.ts';
import { t } from '../i18n/index.ts';
import { newClientId } from '../offline/queue.ts';
import { QueryState } from '../pages/query-state.tsx';
import styles from '../pages/UsersPage.module.css';
import buttons from '../styles/buttons.module.css';
import confirm from '../styles/confirm.module.css';
import surfaces from '../styles/surfaces.module.css';
import { ConfirmSheet } from './ConfirmSheet.tsx';
import { Facts } from './Facts.tsx';
import { SelectField, TextField } from './form/fields.tsx';
import { FormFrame } from './form/FormFrame.tsx';
import { useDirty } from './form/use-dirty.ts';
import { errorsFromApi, type FieldErrors, validate } from './form/validation.ts';
import { Icon } from './Icon.tsx';
import { Section } from './Section.tsx';
import own from './ServiceNotices.module.css';
import { Sheet } from './Sheet.tsx';

// The operator's notices to every organization, on the Platform page: what was
// sent, how far each has got, and writing one. A notice is written in one
// sheet, with a test to the operator alone, and confirmed in the next, which
// repeats how many people it goes to.

const KIND_OPTIONS = SERVICE_NOTICE_KINDS.map((kind) => ({
  value: kind,
  label: SERVICE_NOTICE_KIND_LABELS[kind],
}));

/** The message box's height: a notice is a few paragraphs, not a remark. */
const BODY_ROWS = 10;

interface DraftFormProps {
  readonly draft: ServiceNoticeDraft;
  readonly onChange: (draft: ServiceNoticeDraft) => void;
  readonly dirty: boolean;
  readonly audience: ServiceNoticeAudience;
  /** The draft as it checks out, to be confirmed. */
  readonly onReady: (draft: ServiceNoticeDraft) => void;
  readonly onCancel: () => void;
}

/** The notice's words, whom they reach, and the test. */
function DraftForm({ draft, onChange, dirty, audience, onReady, onCancel }: DraftFormProps) {
  const session = useSession();
  const test = useTestServiceNotice();
  const [errors, setErrors] = useState<FieldErrors>({});
  const email = session.data?.emailVerified === true ? session.data.email : undefined;
  /** Hand the draft on when it checks out; say what is wrong with it when it does not. */
  const check = (then: (checked: ServiceNoticeDraft) => void) => {
    const checked = validate(serviceNoticeDraftSchema, draft);
    setErrors(checked.ok ? {} : checked.errors);
    if (checked.ok) {
      then(checked.value);
    }
  };
  return (
    <FormFrame
      submitLabel={t('service_notices.continue')}
      pending={false}
      disabled={test.isPending || audience.people === 0}
      errors={errors}
      dirty={dirty}
      onSubmit={() => {
        check(onReady);
      }}
      onCancel={onCancel}
    >
      <SelectField
        label={t('service_notices.about')}
        value={draft.kind}
        options={KIND_OPTIONS}
        error={errors['kind']}
        onChange={(value) => {
          const kind = SERVICE_NOTICE_KINDS.find((each) => each === value) ?? draft.kind;
          onChange({ ...draft, kind });
        }}
      />
      <TextField
        label={t('service_notices.subject')}
        value={draft.subject}
        error={errors['subject']}
        required
        onChange={(subject) => {
          onChange({ ...draft, subject });
        }}
      />
      <TextField
        label={t('service_notices.message')}
        value={draft.body}
        error={errors['body']}
        hint={t('service_notices.plain_text')}
        required
        multiline
        rows={BODY_ROWS}
        onChange={(body) => {
          onChange({ ...draft, body });
        }}
      />
      <p className={surfaces['lead']}>
        {audience.people === 0
          ? t('service_notices.nobody_to_send_to')
          : t('service_notices.this_reaches', { ...audience })}
      </p>
      <div className={own['test']}>
        <button
          className={buttons['secondary']}
          type="button"
          disabled={email === undefined || test.isPending}
          onClick={() => {
            check((checked) => {
              test.mutate(checked, {
                onError: (error) => {
                  setErrors(errorsFromApi(error));
                },
              });
            });
          }}
        >
          <Icon name="mail" />
          {test.isPending ? t('service_notices.sending') : t('service_notices.send_me_a_test')}
        </button>
        <p className={styles['meta']}>
          {email === undefined
            ? t('service_notices.confirm_your_address_first')
            : t('service_notices.goes_to_you_alone', { email })}
        </p>
      </div>
    </FormFrame>
  );
}

/** Writing a notice, then confirming it. Going back from the second finds the words as they were. */
function WriteNotice({ onClose }: { readonly onClose: () => void }) {
  const audience = useServiceNoticeAudience();
  const send = useSendServiceNotice();
  // The notice's id is chosen here, so sending again after a lost reply makes no second notice.
  const [id] = useState(newClientId);
  const [draft, setDraft] = useState<ServiceNoticeDraft>({ kind: 'terms', subject: '', body: '' });
  const [ready, setReady] = useState<ServiceNoticeDraft | null>(null);
  const dirty = useDirty(draft);
  if (ready !== null && audience.data !== undefined) {
    const { people, organizations } = audience.data;
    return (
      <ConfirmSheet
        title={t('service_notices.send_this_notice')}
        confirmLabel={
          send.isPending ? t('service_notices.sending') : t('service_notices.send_to', { people })
        }
        confirmClassName={buttons['primary']}
        keepLabel={t('service_notices.keep_editing')}
        disabled={send.isPending}
        error={send.isError ? errorsFromApi(send.error)['_form'] : undefined}
        onConfirm={() => {
          send.mutate({ ...ready, id }, { onSuccess: onClose });
        }}
        onClose={() => {
          send.reset();
          setReady(null);
        }}
      >
        <p className={confirm['text']}>
          {t('service_notices.confirm_send', { subject: ready.subject, people, organizations })}
        </p>
      </ConfirmSheet>
    );
  }
  // `dirty` is given here as well as by the form: coming back from the
  // confirmation, the sheet asks before discarding from its first moment.
  return (
    <Sheet
      title={t('service_notices.write_a_notice')}
      initialFocus="first-field"
      dirty={dirty}
      onClose={onClose}
    >
      <QueryState
        query={audience}
        what="whom a notice reaches"
        render={(reached) => (
          <DraftForm
            draft={draft}
            dirty={dirty}
            audience={reached}
            onChange={setDraft}
            onReady={setReady}
            onCancel={onClose}
          />
        )}
      />
    </Sheet>
  );
}

/** A notice as it was sent, with how far it has got. */
function NoticeSheet({
  notice,
  onClose,
}: {
  readonly notice: ServiceNotice;
  readonly onClose: () => void;
}) {
  const detail = useServiceNotice(notice.id);
  return (
    <Sheet title={notice.subject} onClose={onClose}>
      <QueryState
        query={detail}
        what="the notice"
        render={({ notice: read }) => (
          <Facts
            facts={[
              { label: t('service_notices.about'), value: SERVICE_NOTICE_KIND_LABELS[read.kind] },
              { label: t('service_notices.sent_on'), value: formatWhen(read.createdAt) },
              { label: t('service_notices.sent_by'), value: shownCreator(read) },
              {
                label: t('service_notices.addressed_to'),
                value: t('service_notices.addressed_to_people_in', {
                  people: read.recipients,
                  organizations: read.organizations,
                }),
              },
              { label: t('service_notices.sent'), value: String(read.sent) },
              { label: t('service_notices.waiting'), value: String(read.waiting) },
              { label: t('service_notices.failed'), value: String(read.failed) },
              {
                label: t('service_notices.no_longer_there'),
                value: read.skipped === 0 ? '' : String(read.skipped),
              },
              { label: t('service_notices.message'), value: read.body, wide: true },
            ]}
          />
        )}
      />
    </Sheet>
  );
}

function NoticeRow({
  notice,
  onOpen,
}: {
  readonly notice: ServiceNotice;
  readonly onOpen: () => void;
}) {
  return (
    <li className={surfaces['row']}>
      <div className={styles['text']}>
        <p className={styles['name']}>{notice.subject}</p>
        <p className={styles['meta']}>
          <span className={styles['role']}>{SERVICE_NOTICE_KIND_LABELS[notice.kind]}</span>
          <span>
            {formatWhen(notice.createdAt)} · {shownCreator(notice)} ·{' '}
            {t('service_notices.addressed_to_people_in', {
              people: notice.recipients,
              organizations: notice.organizations,
            })}{' '}
            ·{' '}
            {t('service_notices.progress', {
              sent: notice.sent,
              waiting: notice.waiting,
              failed: notice.failed,
            })}
          </span>
        </p>
      </div>
      <button className={buttons['secondary']} type="button" onClick={onOpen}>
        <Icon name="mail" />
        {t('service_notices.read')}
      </button>
    </li>
  );
}

/** The notices sent, newest first, and the way to write one. */
export function ServiceNotices() {
  const session = useSession();
  const notices = useServiceNotices();
  const [writing, setWriting] = useState(false);
  const [opened, setOpened] = useState<ServiceNotice | null>(null);
  const mail = session.data?.mail === true;
  return (
    <Section
      title={t('service_notices.service_notices')}
      count={notices.data?.notices.length}
      actions={
        mail ? (
          <button
            className={`${buttons['accent'] ?? ''} ${buttons['small'] ?? ''}`}
            type="button"
            onClick={() => {
              setWriting(true);
            }}
          >
            <Icon name="plus" />
            {t('service_notices.write_a_notice')}
          </button>
        ) : undefined
      }
    >
      <p className={surfaces['lead']}>
        {mail
          ? t('service_notices.email_the_owners_and_admins')
          : t('service_notices.notices_need_email')}
      </p>
      <QueryState
        query={notices}
        what="service notices"
        render={({ notices: list }) =>
          list.length === 0 ? (
            <p className={surfaces['lead']}>{t('service_notices.no_notices_sent_yet')}</p>
          ) : (
            <ul className={surfaces['rows']} aria-label={t('service_notices.service_notices')}>
              {list.map((notice) => (
                <NoticeRow
                  key={notice.id}
                  notice={notice}
                  onOpen={() => {
                    setOpened(notice);
                  }}
                />
              ))}
            </ul>
          )
        }
      />
      {writing ? (
        <WriteNotice
          onClose={() => {
            setWriting(false);
          }}
        />
      ) : null}
      {opened === null ? null : (
        <NoticeSheet
          notice={opened}
          onClose={() => {
            setOpened(null);
          }}
        />
      )}
    </Section>
  );
}
