// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Route, Switch, useLocation } from 'wouter';
import { useClient } from '../api/hooks.ts';
import { useSession } from '../auth/session.ts';
import { ErrorBoundary } from '../components/ErrorBoundary.tsx';
import { StatusMessage } from '../components/StatusMessage.tsx';
import { t } from '../i18n/index.ts';
import { NotFoundPage } from '../pages/NotFoundPage.tsx';
import { ProfilePage } from '../pages/ProfilePage.tsx';
import { PortalChecklistPage } from './PortalChecklistPage.tsx';
import { PortalHome } from './PortalHome.tsx';
import { PortalPropertyPage } from './PortalPropertyPage.tsx';
import { PortalShell } from './PortalShell.tsx';

// The client portal: what a client account sees instead of the app. It is the
// client's one record, read-only — properties, what is installed, contacts,
// checklists, photos, the report — with service requests as the one thing it
// can raise, and the person's own profile. The Worker's portal middleware
// refuses everything else, so these pages only ask for what it allows.

interface PortalProps {
  readonly clientId: string;
}

function Portal({ clientId }: PortalProps) {
  const client = useClient(clientId);
  // Keyed on the path: leaving a page that failed clears the failure panel.
  const [location] = useLocation();
  return (
    <PortalShell clientName={client.data?.client.name ?? ''}>
      <ErrorBoundary key={location}>
        <Switch>
          <Route path="/">{() => <PortalHome clientId={clientId} />}</Route>
          <Route path="/profile" component={ProfilePage} />
          <Route path="/properties/:id">
            {(params) => <PortalPropertyPage clientId={clientId} id={params.id} />}
          </Route>
          <Route path="/checklists/:id">{(params) => <PortalChecklistPage id={params.id} />}</Route>
          <Route component={NotFoundPage} />
        </Switch>
      </ErrorBoundary>
    </PortalShell>
  );
}

export function PortalApp() {
  const session = useSession();
  const clientId = session.data?.authenticated === true ? (session.data.clientScope ?? null) : null;
  // The Worker refuses a client account with no client (migration 0063), so
  // this is a session from before that rule, or a broken one: say so rather
  // than show an empty portal.
  if (clientId === null) {
    return (
      <StatusMessage tone="error">{t('portal_app.this_account_is_not_limited')}</StatusMessage>
    );
  }
  return <Portal clientId={clientId} />;
}
