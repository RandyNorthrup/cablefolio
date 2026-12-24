// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { formatWhen } from '../../shared/date-format.ts';
import {
  DIGEST_FREQUENCIES,
  DIGEST_FREQUENCY_LABELS,
  DIGEST_SECTIONS,
  type DigestFrequency,
} from '../../shared/schemas/digest.ts';
import { useDigestSettings, useSetDigest } from '../api/digest.ts';
import { t } from '../i18n/index.ts';
import { QueryState } from '../pages/query-state.tsx';
import styles from './DigestSetting.module.css';
import { Section } from './Section.tsx';
import { SegmentedControl } from './SegmentedControl.tsx';

// The expiry digest's setting, on the person's own profile: off, weekly
// (Mondays), or monthly (the 1st), what it lists, and the plain fact that it
// reads dates already recorded and checks nothing. Without mail on the
// deployment, or without an email address on the account, the control is off
// and the section says which, and what would turn it on.

const WHEN_SENT: Readonly<Record<Exclude<DigestFrequency, 'off'>, string>> = {
  weekly: 'Mondays',
  monthly: 'the 1st of each month',
};

export function DigestSetting() {
  const settings = useDigestSettings();
  const save = useSetDigest();
  return (
    <Section title={t('digest_setting.expiry_digest')}>
      <QueryState
        query={settings}
        what="digest setting"
        render={(digest) => {
          const blocked = digest.mail
            ? digest.email === ''
              ? 'Add an email address under About you first: the digest goes there.'
              : null
            : 'Mail is not set up on this deployment, so no digest can be sent. An admin sets it up (MAIL_FROM and the Email Service binding); until then this stays off.';
          return (
            <div className={styles['setting']}>
              <p className={styles['lead']}>{t('digest_setting.an_email_of_what_is')}</p>
              <SegmentedControl
                label={t('digest_setting.send_me_the_digest')}
                value={digest.frequency}
                disabled={blocked !== null || save.isPending}
                onChange={(frequency) => {
                  save.mutate({ frequency });
                }}
                options={DIGEST_FREQUENCIES.map((frequency) => ({
                  value: frequency,
                  label: DIGEST_FREQUENCY_LABELS[frequency],
                }))}
              />
              {blocked === null ? null : (
                <p className={styles['blocked']} role="status">
                  {blocked}
                </p>
              )}
              {digest.frequency === 'off' ? null : (
                <p className={styles['muted']}>
                  {t('digest_setting.sent_on')} {WHEN_SENT[digest.frequency]}{' '}
                  {t('digest_setting.at_07_00_utc_to')} {digest.email}
                  {t('digest_setting.when_something_is_due')}
                  {digest.lastSentAt === null
                    ? ''
                    : ` The last one, ${formatWhen(digest.lastSentAt)}, listed ${String(digest.lastCount)}.`}
                </p>
              )}
              <div>
                <p className={styles['muted']}>{t('digest_setting.it_lists_for_the_clients')}</p>
                <ul className={styles['sections']}>
                  {DIGEST_SECTIONS.map((section) => (
                    <li key={section.gap}>{section.title}</li>
                  ))}
                </ul>
              </div>
            </div>
          );
        }}
      />
    </Section>
  );
}
