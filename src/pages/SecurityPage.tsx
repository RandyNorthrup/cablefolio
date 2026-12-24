// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { PageHeader } from '../components/PageHeader.tsx';
import { Columns } from '../components/PageLayout.tsx';
import { LinkedProviders } from '../components/security/LinkedProviders.tsx';
import { SecondFactor } from '../components/security/SecondFactor.tsx';
import { SessionList } from '../components/security/SessionList.tsx';
import { useDocumentTitle } from '../hooks/use-document-title.ts';
import { t } from '../i18n/index.ts';

// One's own account security, for every role: the devices signed in as
// you, the second factor, and the Google and Microsoft sign-ins linked to the
// account where the server is set up for them. Managing other people's is on
// the Accounts page.

export function SecurityPage() {
  useDocumentTitle('Security');
  return (
    <>
      <PageHeader
        title={t('wlans.security')}
        lead={t('security_page.where_your_account_is_signed')}
      />
      <Columns
        first={<SessionList />}
        second={
          <>
            <SecondFactor />
            <LinkedProviders />
          </>
        }
      />
    </>
  );
}
