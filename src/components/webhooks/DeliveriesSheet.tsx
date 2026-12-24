// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { formatWhen } from '../../../shared/date-format.ts';
import { useWebhookDeliveries } from '../../api/webhooks.ts';
import { t } from '../../i18n/index.ts';
import { QueryState } from '../../pages/query-state.tsx';
import surfaces from '../../styles/surfaces.module.css';
import { Sheet } from '../Sheet.tsx';
import styles from './DeliveriesSheet.module.css';
import type { Webhook, WebhookDelivery } from '../../../shared/schemas/webhook.ts';

// The newest deliveries of one webhook: each event, what the receiver
// answered (or that it never did), how many attempts were made, when the
// next is due, and the last error, so a failing receiver can be diagnosed
// from here rather than from the logs.

/** How a delivery stands, in a word or two. */
export function describeDelivery(delivery: WebhookDelivery): string {
  if (delivery.deliveredAt !== null) {
    return `Delivered · ${String(delivery.status ?? '')}`;
  }
  if (delivery.attempts === 0) {
    return 'Queued';
  }
  if (delivery.nextAttemptAt === null) {
    return 'Given up';
  }
  return 'Failed, retrying';
}

function Row({ delivery }: { readonly delivery: WebhookDelivery }) {
  const failed = delivery.deliveredAt === null && delivery.attempts > 0;
  return (
    <li className={surfaces['row']}>
      <div className={styles['delivery']}>
        <p className={styles['line']}>
          <span className={failed ? styles['failed'] : styles['state']}>
            {describeDelivery(delivery)}
          </span>
          <span className={styles['event']}>{delivery.event}</span>
        </p>
        <p className={`${surfaces['facts'] ?? ''} ${surfaces['dotted'] ?? ''}`}>
          <time dateTime={delivery.createdAt}>{formatWhen(delivery.createdAt)}</time>
          <span>
            {delivery.attempts === 1 ? '1 attempt' : `${String(delivery.attempts)} attempts`}
          </span>
          {delivery.status === null || delivery.deliveredAt !== null ? null : (
            <span>
              {t('deliveries_sheet.http')} {delivery.status}
            </span>
          )}
          {delivery.nextAttemptAt === null || delivery.deliveredAt !== null ? null : (
            <span>
              {t('deliveries_sheet.next_attempt')} {formatWhen(delivery.nextAttemptAt)}
            </span>
          )}
        </p>
        {delivery.lastError === '' ? null : <p className={styles['error']}>{delivery.lastError}</p>}
      </div>
    </li>
  );
}

interface DeliveriesSheetProps {
  readonly webhook: Webhook;
  readonly onClose: () => void;
}

export function DeliveriesSheet({ webhook, onClose }: DeliveriesSheetProps) {
  const deliveries = useWebhookDeliveries(webhook.id);
  return (
    <Sheet title={t('deliveries_sheet.deliveries')} onClose={onClose} wide>
      <p className={styles['url']}>{webhook.url}</p>
      <QueryState
        query={deliveries}
        what="deliveries"
        render={({ deliveries: list }) =>
          list.length === 0 ? (
            <p className={surfaces['empty']}>
              {t('deliveries_sheet.nothing_has_been_delivered_yet')}
            </p>
          ) : (
            <ul className={surfaces['rows']} aria-label={t('deliveries_sheet.deliveries')}>
              {list.map((delivery) => (
                <Row key={delivery.id} delivery={delivery} />
              ))}
            </ul>
          )
        }
      />
    </Sheet>
  );
}
