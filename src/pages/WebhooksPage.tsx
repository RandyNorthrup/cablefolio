// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { formatWhen } from '../../shared/date-format.ts';
import { shownCreator } from '../../shared/schemas/user.ts';
import { WEBHOOK_EVENT_LABELS, type Webhook } from '../../shared/schemas/webhook.ts';
import {
  useCreateWebhook,
  useDeleteWebhook,
  useRegenerateWebhookSecret,
  useTestWebhook,
  useUpdateWebhook,
  useWebhooks,
} from '../api/webhooks.ts';
import { useManages, useSession } from '../auth/session.ts';
import { ConfirmSheet } from '../components/ConfirmSheet.tsx';
import { errorsFromApi } from '../components/form/validation.ts';
import { Icon } from '../components/Icon.tsx';
import { ActionStrip, MoreActions } from '../components/MoreActions.tsx';
import { PageHeader } from '../components/PageHeader.tsx';
import { LockedAction, PlanNote, usePlanFeature } from '../components/PlanFeature.tsx';
import { RowAction } from '../components/RowAction.tsx';
import { SecretReveal } from '../components/SecretReveal.tsx';
import { Section } from '../components/Section.tsx';
import { Sheet } from '../components/Sheet.tsx';
import { AccountCheck } from '../components/StatusMessage.tsx';
import { DeliveriesSheet } from '../components/webhooks/DeliveriesSheet.tsx';
import { WebhookForm } from '../components/webhooks/WebhookForm.tsx';
import { useDocumentTitle } from '../hooks/use-document-title.ts';
import { t } from '../i18n/index.ts';
import buttons from '../styles/buttons.module.css';
import confirm from '../styles/confirm.module.css';
import surfaces from '../styles/surfaces.module.css';
import { QueryState } from './query-state.tsx';
import styles from './WebhooksPage.module.css';

// Webhooks, for admins and the owner: where map changes and audit events
// are sent (README "Webhooks"). Each row shows the URL, what it hears
// about, whether it is on, and how its last delivery went; adding one
// shows the signing secret once, as does issuing a new one. The Worker
// refuses all of this without CREDENTIAL_KEY, and the page says so.

const KEY_MISSING =
  'Webhooks need the credential key set on the Worker: their secrets are sealed with it.';

type Action =
  | { readonly kind: 'edit'; readonly webhook: Webhook }
  | { readonly kind: 'deliveries'; readonly webhook: Webhook }
  | { readonly kind: 'secret'; readonly webhook: Webhook }
  | { readonly kind: 'remove'; readonly webhook: Webhook };

const SECRET_HINT =
  'Keep it where the receiver checks X-ProjectMap-Signature: sha256= and the hex HMAC-SHA256 of "<timestamp>.<body>" under this secret.';

/** How a webhook's last delivery went, in a phrase. */
function describeLast(webhook: Webhook): string {
  if (webhook.lastDeliveryAt === null) {
    return 'Nothing delivered yet';
  }
  const when = formatWhen(webhook.lastDeliveryAt);
  const status = webhook.lastStatus === null ? 'no answer' : `HTTP ${String(webhook.lastStatus)}`;
  return `Last delivery ${when} · ${status}`;
}

interface CreateProps {
  readonly onDone: () => void;
}

/** The add sheet's body: the form, then the secret this once. */
function CreateWebhook({ onDone }: CreateProps) {
  const create = useCreateWebhook();
  if (create.data !== undefined) {
    return (
      <SecretReveal
        label={t('webhooks_page.signing_secret')}
        secret={create.data.secret}
        hint={SECRET_HINT}
        onDone={onDone}
      />
    );
  }
  return (
    <WebhookForm
      mutation={create}
      submitLabel={t('webhooks_page.add_webhook')}
      onSaved={() => {
        // The secret is on screen now; the sheet closes when the person says so.
      }}
      onCancel={onDone}
    />
  );
}

interface WebhookSheetProps {
  readonly webhook: Webhook;
  readonly onClose: () => void;
}

function EditSheet({ webhook, onClose }: WebhookSheetProps) {
  const update = useUpdateWebhook(webhook.id);
  return (
    <Sheet title={t('webhooks_page.edit_webhook')} onClose={onClose} initialFocus="first-field">
      <WebhookForm
        initial={{ url: webhook.url, events: webhook.events }}
        mutation={update}
        submitLabel={t('backups_page.save')}
        onSaved={onClose}
        onCancel={onClose}
      />
    </Sheet>
  );
}

/** A new secret takes a confirm (the old one stops at once), then shows itself once. */
function SecretSheet({ webhook, onClose }: WebhookSheetProps) {
  const regenerate = useRegenerateWebhookSecret();
  if (regenerate.data !== undefined) {
    return (
      <Sheet title={t('webhooks_page.new_signing_secret')} onClose={onClose}>
        <SecretReveal
          label={t('webhooks_page.signing_secret')}
          secret={regenerate.data.secret}
          hint={SECRET_HINT}
          onDone={onClose}
        />
      </Sheet>
    );
  }
  return (
    <ConfirmSheet
      title={t('webhooks_page.issue_a_new_signing_secret')}
      confirmLabel={regenerate.isPending ? 'Issuing…' : 'Issue new secret'}
      confirmClassName={buttons['primary']}
      disabled={regenerate.isPending}
      error={regenerate.isError ? errorsFromApi(regenerate.error)['_form'] : undefined}
      onConfirm={() => {
        regenerate.mutate(webhook.id);
      }}
      onClose={onClose}
    >
      <p className={confirm['text']}>
        {t('webhooks_page.deliveries_to')} <strong>{webhook.url}</strong>{' '}
        {t('webhooks_page.are_signed_with_the_new')}
      </p>
    </ConfirmSheet>
  );
}

function RemoveSheet({ webhook, onClose }: WebhookSheetProps) {
  const remove = useDeleteWebhook();
  return (
    <ConfirmSheet
      title={t('webhooks_page.remove_this_webhook')}
      confirmLabel={remove.isPending ? 'Removing…' : 'Remove'}
      disabled={remove.isPending}
      error={remove.isError ? errorsFromApi(remove.error)['_form'] : undefined}
      onConfirm={() => {
        remove.mutate(webhook.id, { onSuccess: onClose });
      }}
      onClose={onClose}
    >
      <p className={confirm['text']}>
        <strong>{webhook.url}</strong> {t('webhooks_page.is_told_nothing_more_and')}
      </p>
    </ConfirmSheet>
  );
}

interface RowProps {
  readonly webhook: Webhook;
  readonly keyed: boolean;
  readonly onAction: (action: Action) => void;
}

/**
 * One endpoint. Its switch (which is also how the row says whether it is on)
 * and Edit stay on the row; a test, the deliveries, a new secret, and Remove
 * are behind More, Remove last and in the danger color, the way an account's
 * row keeps its rarer actions. Six buttons on a row wrapped into two or three
 * lines on a phone and put Remove beside New secret.
 */
function WebhookRow({ webhook, keyed, onAction }: RowProps) {
  const update = useUpdateWebhook(webhook.id);
  const test = useTestWebhook();
  const small = buttons['small'] ?? '';
  return (
    <li className={surfaces['row']}>
      <div className={styles['hook']}>
        <p className={styles['url']}>{webhook.url}</p>
        <p className={`${surfaces['facts'] ?? ''} ${surfaces['dotted'] ?? ''}`}>
          {webhook.events.map((event) => (
            <span key={event} className={surfaces['pill']}>
              {WEBHOOK_EVENT_LABELS[event]}
            </span>
          ))}
          <span>{describeLast(webhook)}</span>
          {webhook.failures === 0 ? null : (
            <span className={styles['failing']}>
              {webhook.failures === 1 ? '1 failure' : `${String(webhook.failures)} failures`}{' '}
              {t('webhooks_page.in_a_row')}
            </span>
          )}
          {webhook.createdByUsername === '' ? null : (
            <span>
              {t('webhooks_page.added_by')} {shownCreator(webhook)}
            </span>
          )}
        </p>
      </div>
      {/* The switch, Edit, and More (C8's pattern). */}
      <ActionStrip>
        <button
          className={`${buttons['secondary'] ?? ''} ${small}`}
          type="button"
          role="switch"
          aria-checked={webhook.enabled}
          aria-label={`Enabled: ${webhook.url}`}
          disabled={!keyed || update.isPending}
          onClick={() => {
            update.mutate({ enabled: !webhook.enabled });
          }}
        >
          <Icon name={webhook.enabled ? 'check' : 'x'} size="1rem" />
          {webhook.enabled ? 'On' : 'Off'}
        </button>
        <RowAction
          kind="edit"
          label={`Edit ${webhook.url}`}
          disabled={!keyed}
          onClick={() => {
            onAction({ kind: 'edit', webhook });
          }}
        />
        <MoreActions label={`More actions: ${webhook.url}`} small>
          <button
            className={buttons['secondary']}
            type="button"
            aria-label={`Send a test to ${webhook.url}`}
            disabled={!keyed || test.isPending}
            onClick={() => {
              test.mutate(webhook.id);
            }}
          >
            <Icon name="activity" />
            {t('webhooks_page.send_a_test')}
          </button>
          <button
            className={buttons['secondary']}
            type="button"
            aria-label={`Deliveries of ${webhook.url}`}
            onClick={() => {
              onAction({ kind: 'deliveries', webhook });
            }}
          >
            <Icon name="list" />
            {t('deliveries_sheet.deliveries')}
          </button>
          <button
            className={buttons['secondary']}
            type="button"
            aria-label={`New secret for ${webhook.url}`}
            disabled={!keyed}
            onClick={() => {
              onAction({ kind: 'secret', webhook });
            }}
          >
            <Icon name="key" />
            {t('webhooks_page.new_secret')}
          </button>
          <button
            className={buttons['danger']}
            type="button"
            aria-label={`Remove ${webhook.url}`}
            onClick={() => {
              onAction({ kind: 'remove', webhook });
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

export function WebhooksPage() {
  const session = useSession();
  useDocumentTitle('Webhooks');
  const allowed = useManages();
  const keyed = session.data?.credentials === true;
  const plan = usePlanFeature('webhooks');
  const webhooks = useWebhooks(allowed);
  const [action, setAction] = useState<Action | null>(null);
  const close = () => {
    setAction(null);
  };

  if (session.isPending || !allowed) {
    return (
      <AccountCheck
        pending={session.isPending}
        refusal="Only the owner, or an admin not limited to one client, manages webhooks."
      />
    );
  }

  return (
    <>
      <PageHeader
        title={t('webhooks_page.webhooks')}
        lead={t('webhooks_page.tell_another_system_when_the')}
      />
      {keyed ? null : (
        <p className={surfaces['page-note']} role="status">
          {KEY_MISSING}
        </p>
      )}
      {/* Named for what the list holds, so the heading under the page's
          title does not say "Webhooks" again. */}
      <Section
        title={t('webhooks_page.endpoints')}
        count={webhooks.data?.webhooks.length}
        addLabel={keyed && plan.included ? 'Add webhook' : undefined}
        addForm={keyed && plan.included ? (done) => <CreateWebhook onDone={done} /> : undefined}
        actions={
          plan.included ? undefined : <LockedAction label={t('webhooks_page.add_webhook')} />
        }
      >
        <PlanNote feature="webhooks" />
        <QueryState
          query={webhooks}
          what="webhooks"
          render={({ webhooks: list }) =>
            list.length === 0 ? (
              <div className={surfaces['empty']}>
                <Icon name="globe" size="1.5rem" />
                <p>{t('webhooks_page.no_webhooks_yet')}</p>
              </div>
            ) : (
              <ul className={surfaces['rows']} aria-label={t('webhooks_page.webhooks')}>
                {list.map((webhook) => (
                  <WebhookRow
                    key={webhook.id}
                    webhook={webhook}
                    keyed={keyed}
                    onAction={setAction}
                  />
                ))}
              </ul>
            )
          }
        />
      </Section>
      {action?.kind === 'edit' ? <EditSheet webhook={action.webhook} onClose={close} /> : null}
      {action?.kind === 'deliveries' ? (
        <DeliveriesSheet webhook={action.webhook} onClose={close} />
      ) : null}
      {action?.kind === 'secret' ? <SecretSheet webhook={action.webhook} onClose={close} /> : null}
      {action?.kind === 'remove' ? <RemoveSheet webhook={action.webhook} onClose={close} /> : null}
    </>
  );
}
