// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useManages, useSession } from '../auth/session.ts';
import { AuditLog } from '../components/AuditLog.tsx';
import { PageHeader } from '../components/PageHeader.tsx';
import { Section } from '../components/Section.tsx';
import { AccountCheck } from '../components/StatusMessage.tsx';
import { useDocumentTitle } from '../hooks/use-document-title.ts';
import { t } from '../i18n/index.ts';

/** Settings, Audit log, for an owner or admin: the log on a page of its own. */
export function AuditLogPage() {
  useDocumentTitle('Audit log');
  const session = useSession();
  if (!useManages()) {
    return (
      <AccountCheck
        pending={session.isPending}
        refusal="Only the owner, or an admin not limited to one client, reads the audit log."
      />
    );
  }
  return (
    <>
      <PageHeader title={t('audit_log.audit_log')} lead={t('audit_log.who_did_what')} />
      <Section title={t('audit_log.events')}>
        <AuditLog />
      </Section>
    </>
  );
}
