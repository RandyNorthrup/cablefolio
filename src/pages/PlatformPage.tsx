// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { formatDay } from '../../shared/date-format.ts';
import { plural } from '../../shared/plural.ts';
import { formatFileSize } from '../../shared/schemas/attachment.ts';
import { PLAN_TIER_LABELS } from '../../shared/schemas/organization.ts';
import { ROLE_LABELS } from '../../shared/schemas/user.ts';
import { usePlatformOrganizations, usePlatformSupportView } from '../api/identity.ts';
import { useIsOperator, useSession } from '../auth/session.ts';
import { Icon } from '../components/Icon.tsx';
import { PageHeader } from '../components/PageHeader.tsx';
import { Section } from '../components/Section.tsx';
import { ServiceNotices } from '../components/ServiceNotices.tsx';
import { Sheet } from '../components/Sheet.tsx';
import { AccountCheck } from '../components/StatusMessage.tsx';
import { useReportCurrentClient } from '../context/current-client.tsx';
import { useDocumentTitle } from '../hooks/use-document-title.ts';
import { t } from '../i18n/index.ts';
import buttons from '../styles/buttons.module.css';
import surfaces from '../styles/surfaces.module.css';
import { QueryState } from './query-state.tsx';
import styles from './UsersPage.module.css';

// Operator platform administration. Shows plan, billing standing, and aggregate
// usage counts for every organization — never tenant data unless that
// organization has issued a live, time-limited support grant, and opening the
// support view logs an audit entry in that tenant's log. Below them are the
// notices the operator mails to every organization.

function SupportViewSheet({
  organizationId,
  onClose,
}: {
  readonly organizationId: string;
  readonly onClose: () => void;
}) {
  const view = usePlatformSupportView(organizationId);
  return (
    <Sheet title={t('platform_page.support_diagnostics_read_only')} wide onClose={onClose}>
      <QueryState
        query={view}
        what="support diagnostics"
        render={(data) => (
          <>
            <p className={surfaces['lead']}>
              {t('platform_page.active_grant_from')} {data.grant.grantedByUsername}{' '}
              {t('platform_page.expires')} {formatDay(data.grant.expiresAt)}): {data.grant.reason}
              {t('platform_page.this_view_has_been_recorded')} {data.organization.name}
              {t('platform_page.s_audit_log')}
            </p>
            <Section title={`Clients (${String(data.clients.length)})`}>
              {data.clients.length === 0 ? (
                <p className={styles['meta']}>{t('platform_page.no_clients_recorded')}</p>
              ) : (
                <ul
                  className={surfaces['rows']}
                  aria-label={t('platform_page.organization_clients')}
                >
                  {data.clients.map((client) => (
                    <li key={client.id} className={surfaces['row']}>
                      <div className={styles['text']}>
                        <p className={styles['name']}>
                          {client.name}
                          {client.archived ? (
                            <span className={styles['you']}> {t('platform_page.archived')}</span>
                          ) : null}
                        </p>
                        <p className={styles['meta']}>
                          {plural(client.properties, 'property', 'properties')} ·{' '}
                          {plural(client.rooms, 'room', 'rooms')} ·{' '}
                          {plural(client.items, 'device', 'devices')} ·{' '}
                          {plural(client.drops, 'cable run', 'cable runs')}
                        </p>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Section>
            <Section title={`Members (${String(data.members.length)})`}>
              <ul className={surfaces['rows']} aria-label={t('platform_page.organization_members')}>
                {data.members.map((member) => (
                  <li key={member.id} className={surfaces['row']}>
                    <div className={styles['text']}>
                      <p className={styles['name']}>
                        {member.displayName === '' ? member.username : member.displayName}
                      </p>
                      <p className={styles['meta']}>
                        <span className={styles['role']}>{ROLE_LABELS[member.role]}</span>
                        {member.emailVerified ? (
                          <span className={styles['badge']}>
                            {t('platform_page.email_verified')}
                          </span>
                        ) : (
                          <span className={styles['badge']}>{t('platform_page.unverified')}</span>
                        )}
                        {member.mfaEnabled ? (
                          <span className={styles['badge']}>{t('platform_page.mfa_on')}</span>
                        ) : null}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            </Section>
            <Section title={`Recent audit (${String(data.recentAudit.length)})`}>
              {data.recentAudit.length === 0 ? (
                <p className={styles['meta']}>{t('platform_page.no_audit_entries')}</p>
              ) : (
                <ul
                  className={surfaces['rows']}
                  aria-label={t('platform_page.organization_recent_audit')}
                >
                  {data.recentAudit.map((event) => (
                    <li key={event.id} className={surfaces['row']}>
                      <div className={styles['text']}>
                        <p className={styles['name']}>
                          {event.actorUsername} {event.label}
                        </p>
                        <p className={styles['meta']}>
                          {formatDay(event.at)}
                          {event.detail === '' ? '' : ` · ${event.detail}`}
                        </p>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Section>
          </>
        )}
      />
    </Sheet>
  );
}

export function PlatformPage() {
  useReportCurrentClient(null);
  useDocumentTitle('Platform');
  const session = useSession();
  const isOperator = useIsOperator();
  const organizations = usePlatformOrganizations(isOperator);
  const [inspectId, setInspectId] = useState<string | null>(null);

  if (!isOperator) {
    return (
      <AccountCheck
        pending={session.isPending}
        refusal="Only the people who run this server can open platform administration."
      />
    );
  }

  return (
    <>
      <PageHeader
        title={t('platform_page.platform')}
        lead={t('platform_page.every_organization_s_plan_billing')}
      />
      <Section title={t('platform_page.organizations')}>
        <QueryState
          query={organizations}
          what="organizations"
          render={({ organizations: list }) => (
            <ul className={surfaces['rows']} aria-label={t('platform_page.organizations')}>
              {list.map((org) => (
                <li key={org.id} className={surfaces['row']}>
                  <div className={styles['text']}>
                    <p className={styles['name']}>
                      {org.name} <span className={styles['you']}>/{org.slug}</span>
                    </p>
                    <p className={styles['meta']}>
                      <span className={styles['role']}>
                        {org.tier === null ? 'Operator' : PLAN_TIER_LABELS[org.tier]}
                      </span>
                      <span className={styles['badge']}>{org.standing}</span>
                      {org.keyVersion === null ? null : (
                        <span className={styles['badge']}>
                          {t('platform_page.key_v')}
                          {String(org.keyVersion)}
                        </span>
                      )}
                      {org.deletionScheduledFor === null ? null : (
                        <span className={styles['badge']}>
                          {t('platform_page.deletes')} {formatDay(org.deletionScheduledFor)}
                        </span>
                      )}
                      <span>
                        {plural(org.usage.staffSeats, 'staff', 'staff')} ·{' '}
                        {plural(org.usage.fieldSeats, 'field', 'field')} ·{' '}
                        {plural(org.usage.clients, 'client', 'clients')} ·{' '}
                        {plural(org.usage.properties, 'property', 'properties')} ·{' '}
                        {plural(org.usage.items, 'device', 'devices')} ·{' '}
                        {formatFileSize(org.usage.storageUsedBytes)}
                      </span>
                    </p>
                  </div>
                  {org.activeSupportGrant === null ? (
                    <span className={styles['badge']}>{t('platform_page.no_support_grant')}</span>
                  ) : (
                    <button
                      className={buttons['secondary']}
                      type="button"
                      onClick={() => {
                        setInspectId(org.id);
                      }}
                    >
                      <Icon name="shield" />
                      {t('platform_page.support_view')}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        />
      </Section>
      <ServiceNotices />
      {inspectId === null ? null : (
        <SupportViewSheet
          organizationId={inspectId}
          onClose={() => {
            setInspectId(null);
          }}
        />
      )}
    </>
  );
}
