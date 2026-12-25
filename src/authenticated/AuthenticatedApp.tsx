// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { lazy, type ReactNode, Suspense } from 'react';
import { Route, Switch, useLocation } from 'wouter';
import { isPortalAccount } from '../../shared/roles.ts';
import { PasswordChangeGate } from '../auth/PasswordChangeGate.tsx';
import { useSession } from '../auth/session.ts';
import { TermsGate } from '../auth/TermsGate.tsx';
import { AppShell } from '../components/AppShell.tsx';
import { ErrorBoundary } from '../components/ErrorBoundary.tsx';
import { PageLayout } from '../components/PageLayout.tsx';
import { PlanBanner } from '../components/PlanBanner.tsx';
import { SidebarNav } from '../components/SidebarNav.tsx';
import { StatusMessage } from '../components/StatusMessage.tsx';
import { CurrentClientProvider, useCurrentClient } from '../context/current-client.tsx';
import { t } from '../i18n/index.ts';
import { migrationKindSchema } from '../import/migration.ts';
import { nodeIdAt, nodeSegment, pageAt, type RecordSection, recordSection } from '../navigation.ts';
import { useOfflineCopy } from '../offline/session.ts';
import { AppearancePage } from '../pages/AppearancePage.tsx';
import { AttentionPage } from '../pages/AttentionPage.tsx';
import { ChecklistPage } from '../pages/ChecklistPage.tsx';
import { ClientPage } from '../pages/ClientPage.tsx';
import { ClientsPage } from '../pages/ClientsPage.tsx';
import { DropPage } from '../pages/DropPage.tsx';
import { ItemPage } from '../pages/ItemPage.tsx';
import { LabelsPage } from '../pages/LabelsPage.tsx';
import { MapPage } from '../pages/MapPage.tsx';
import { NotFoundPage } from '../pages/NotFoundPage.tsx';
import { PathwaysPage } from '../pages/PathwaysPage.tsx';
import { PortsPage } from '../pages/PortsPage.tsx';
import { ProfilePage } from '../pages/ProfilePage.tsx';
import { PropertyPage } from '../pages/PropertyPage.tsx';
import { RackPage } from '../pages/RackPage.tsx';
import { RoomPage } from '../pages/RoomPage.tsx';
import { SearchPage } from '../pages/SearchPage.tsx';
import { SecurityPage } from '../pages/SecurityPage.tsx';
import { SettingsPage } from '../pages/SettingsPage.tsx';
import { TopologyPage } from '../pages/TopologyPage.tsx';
import { UsersPage } from '../pages/UsersPage.tsx';
import { VlanPage } from '../pages/VlanPage.tsx';
import { WorkOrderPage } from '../pages/WorkOrderPage.tsx';
import { isSettingsPath } from '../settings/sections.ts';
import { SettingsNav } from '../settings/SettingsNav.tsx';
import type { NodeType } from '../../shared/schemas/common.ts';

// The import page carries the file parsers and the mapping table, which
// only a seed of a room ever needs, so it is its own chunk.
const ImportPage = lazy(async () => {
  const module = await import('../pages/ImportPage.tsx');
  return { default: module.ImportPage };
});
// A property's rooms, racks, runs, and links from a spreadsheet: as rare.
const PropertyImportPage = lazy(async () => {
  const module = await import('../pages/PropertyImportPage.tsx');
  return { default: module.PropertyImportPage };
});
// Rack/closet door sheets and four-rack audit prints.
const DoorSheetPage = lazy(async () => {
  const module = await import('../pages/DoorSheetPage.tsx');
  return { default: module.DoorSheetPage };
});

// The integration pages are visited rarely, so each is its own chunk,
// fetched the first time it is opened rather than with the app.
const ApiTokensPage = lazy(async () => {
  const module = await import('../pages/ApiTokensPage.tsx');
  return { default: module.ApiTokensPage };
});
const WebhooksPage = lazy(async () => {
  const module = await import('../pages/WebhooksPage.tsx');
  return { default: module.WebhooksPage };
});
// Backups are a manager's settings page, opened rarely.
const BackupsPage = lazy(async () => {
  const module = await import('../pages/BackupsPage.tsx');
  return { default: module.BackupsPage };
});
// The template gallery is opened when an account starts out or sets up a new
// kind of site, not on the way round one.
const TemplatesPage = lazy(async () => {
  const module = await import('../pages/TemplatesPage.tsx');
  return { default: module.TemplatesPage };
});
// The device presets are a settings page, opened when a model is saved or
// tidied rather than on the way round a site, so it is its own chunk too.
const NamingPage = lazy(async () => {
  const module = await import('../pages/NamingPage.tsx');
  return { default: module.NamingPage };
});
const PresetsPage = lazy(async () => {
  const module = await import('../pages/PresetsPage.tsx');
  return { default: module.PresetsPage };
});
// The checklist templates sit beside the presets in Settings and are opened as
// rarely, when a procedure is written or tidied.
const ChecklistTemplatesPage = lazy(async () => {
  const module = await import('../pages/ChecklistTemplatesPage.tsx');
  return { default: module.ChecklistTemplatesPage };
});
// The report's branding and section defaults: a manager's settings page, opened
// rarely.
const RecycleBinPage = lazy(async () => {
  const module = await import('../pages/RecycleBinPage.tsx');
  return { default: module.RecycleBinPage };
});
// The import review queue and the migrations: opened when an import is.
const ImportsPage = lazy(async () => {
  const module = await import('../pages/ImportsPage.tsx');
  return { default: module.ImportsPage };
});
const ImportReviewPage = lazy(async () => {
  const module = await import('../pages/ImportReviewPage.tsx');
  return { default: module.ImportReviewPage };
});
const MigrationImportPage = lazy(async () => {
  const module = await import('../pages/MigrationImportPage.tsx');
  return { default: module.MigrationImportPage };
});
const ReportSettingsPage = lazy(async () => {
  const module = await import('../pages/ReportSettingsPage.tsx');
  return { default: module.ReportSettingsPage };
});
// The template layout editor is its own chunk: it carries the face-layout
// editor and preview, which the presets list itself does not need.
const TemplateEditorPage = lazy(async () => {
  const module = await import('../pages/TemplateEditorPage.tsx');
  return { default: module.TemplateEditorPage };
});
// Billing and the pages Stripe brings the browser back to are a manager's,
// opened when paying: their own chunk.
const BillingPage = lazy(async () => {
  const module = await import('../pages/BillingPage.tsx');
  return { default: module.BillingPage };
});
// The service's terms, opened from the banner when they change.
const TermsPage = lazy(async () => {
  const module = await import('../pages/TermsPage.tsx');
  return { default: module.TermsPage };
});
const OrganizationPage = lazy(async () => {
  const module = await import('../pages/OrganizationPage.tsx');
  return { default: module.OrganizationPage };
});
const AuditLogPage = lazy(async () => {
  const module = await import('../pages/AuditLogPage.tsx');
  return { default: module.AuditLogPage };
});
// Platform administration: operator only, its own chunk.
const PlatformPage = lazy(async () => {
  const module = await import('../pages/PlatformPage.tsx');
  return { default: module.PlatformPage };
});
const BillingReturnPage = lazy(async () => {
  const module = await import('../pages/BillingPage.tsx');
  return { default: module.BillingReturnPage };
});
// The offline page and its conflict resolver are opened when something is
// waiting, not on the way round a site, so they are their own chunk too.
const OfflinePage = lazy(async () => {
  const module = await import('../pages/OfflinePage.tsx');
  return { default: module.OfflinePage };
});
// The article editor carries the Markdown renderer and the document import, so
// it is its own chunk, fetched the first time an article is opened.
const ArticlePage = lazy(async () => {
  const module = await import('../pages/ArticlePage.tsx');
  return { default: module.ArticlePage };
});
// The estate-wide Resources tables (F1/F2) and the Racks quick page share one
// chunk, fetched the first time either is opened.
const ResourcesPage = lazy(async () => {
  const module = await import('../pages/ResourcesPage.tsx');
  return { default: module.ResourcesPage };
});
const RacksPage = lazy(async () => {
  const module = await import('../pages/RacksPage.tsx');
  return { default: module.RacksPage };
});
// The stock places are opened when kit is booked in or loaded into a van, not
// on the way round a site, so they are their own chunk too.
const StockPage = lazy(async () => {
  const module = await import('../pages/StockPage.tsx');
  return { default: module.StockPage };
});
// A property's photo timeline is opened on a visit rather than on the way round
// a site, and it carries the photo viewer's editing tools, so it is its own
// chunk too.
const PhotoTimelinePage = lazy(async () => {
  const module = await import('../pages/PhotoTimelinePage.tsx');
  return { default: module.PhotoTimelinePage };
});
// The audit walk is a visit's tool, with its own camera sheet, so it is its own
// chunk.
const AuditPage = lazy(async () => {
  const module = await import('../pages/AuditPage.tsx');
  return { default: module.AuditPage };
});
// The credential exposure report: a manager's page, its own chunk.
const ExposurePage = lazy(async () => {
  const module = await import('../pages/ExposurePage.tsx');
  return { default: module.ExposurePage };
});
// The API reference renders the OpenAPI document; read by whoever writes a
// script, so it is its own chunk.
const ApiReferencePage = lazy(async () => {
  const module = await import('../pages/ApiReferencePage.tsx');
  return { default: module.ApiReferencePage };
});
// The client portal is its own chunk: a client account never loads the pages it
// cannot use, and a staff account never loads the portal.
const PortalApp = lazy(async () => {
  const module = await import('../portal/PortalApp.tsx');
  return { default: module.PortalApp };
});

/**
 * The routes of a node's page: its overview at the node's own address, and each
 * of its parts at the address under it (RECORD_SECTIONS). A segment that names
 * no part of that kind of node is no page. It comes after the node's other
 * pages (its labels, its topology), which have routes of their own.
 */
function recordRoute<T extends NodeType>(
  type: T,
  page: (id: string, section: RecordSection<T> | undefined) => ReactNode,
) {
  return (
    <Route path={`/${nodeSegment(type)}/:id/:section?`}>
      {({ id, section }: { readonly id: string; readonly section?: string | undefined }) => {
        const part = section === undefined ? undefined : recordSection(type, section);
        return section !== undefined && part === undefined ? <NotFoundPage /> : page(id, part);
      }}
    </Route>
  );
}

/**
 * Desktop rail: every client, or the tree of the client the page belongs to; on
 * Settings and its sections, the list of sections.
 */
function Sidebar() {
  const { clientId } = useCurrentClient();
  const [location] = useLocation();
  if (isSettingsPath(location)) {
    return <SettingsNav />;
  }
  return <SidebarNav clientId={clientId} currentId={nodeIdAt(location)} />;
}

/** The routed page, fenced so a page that throws leaves the shell standing. */
function Pages() {
  // Keyed on the page: leaving one that failed clears the failure panel, and
  // moving between the parts of a node's page keeps its header as it stands.
  const [location] = useLocation();
  return (
    <ErrorBoundary key={pageAt(location)}>
      <Switch>
        <Route path="/" component={ClientsPage} />
        <Route path="/users">
          <PageLayout readable>
            <UsersPage />
          </PageLayout>
        </Route>
        <Route path="/organization">
          <PageLayout readable>
            <Suspense fallback={<StatusMessage>{t('app_routes.loading')}</StatusMessage>}>
              <OrganizationPage />
            </Suspense>
          </PageLayout>
        </Route>
        <Route path="/audit-log">
          <PageLayout readable>
            <Suspense fallback={<StatusMessage>{t('app_routes.loading')}</StatusMessage>}>
              <AuditLogPage />
            </Suspense>
          </PageLayout>
        </Route>
        <Route path="/users/:id/exposure">
          {(params) => (
            <PageLayout readable>
              <Suspense fallback={<StatusMessage>{t('app_routes.loading')}</StatusMessage>}>
                <ExposurePage id={params.id} />
              </Suspense>
            </PageLayout>
          )}
        </Route>
        {/* Readable like every page it lists, so on the widest screens it is
            centered where they are rather than at the rail's edge. */}
        <Route path="/settings">
          <PageLayout readable>
            <SettingsPage />
          </PageLayout>
        </Route>
        <Route path="/settings/appearance">
          <PageLayout readable>
            <AppearancePage />
          </PageLayout>
        </Route>
        <Route path="/profile">
          <PageLayout readable>
            <ProfilePage />
          </PageLayout>
        </Route>
        <Route path="/security">
          <PageLayout readable>
            <SecurityPage />
          </PageLayout>
        </Route>
        <Route path="/api-tokens">
          <PageLayout readable>
            <Suspense fallback={<StatusMessage>{t('app_routes.loading')}</StatusMessage>}>
              <ApiTokensPage />
            </Suspense>
          </PageLayout>
        </Route>
        {/* Readable like the other developer pages: on a 3440px screen its
            operation rows ran 2,570px wide with their words in the first 500. */}
        <Route path="/api-reference">
          <PageLayout readable>
            <Suspense fallback={<StatusMessage>{t('app_routes.loading')}</StatusMessage>}>
              <ApiReferencePage />
            </Suspense>
          </PageLayout>
        </Route>
        <Route path="/webhooks">
          <PageLayout readable>
            <Suspense fallback={<StatusMessage>{t('app_routes.loading')}</StatusMessage>}>
              <WebhooksPage />
            </Suspense>
          </PageLayout>
        </Route>
        <Route path="/backups">
          <PageLayout readable>
            <Suspense fallback={<StatusMessage>{t('app_routes.loading')}</StatusMessage>}>
              <BackupsPage />
            </Suspense>
          </PageLayout>
        </Route>
        <Route path="/templates">
          <PageLayout>
            <Suspense fallback={<StatusMessage>{t('app_routes.loading')}</StatusMessage>}>
              <TemplatesPage />
            </Suspense>
          </PageLayout>
        </Route>
        <Route path="/naming">
          <PageLayout readable>
            <Suspense fallback={<StatusMessage>{t('app_routes.loading')}</StatusMessage>}>
              <NamingPage />
            </Suspense>
          </PageLayout>
        </Route>
        <Route path="/presets/:id/layout">
          {(params) => (
            <PageLayout readable>
              <Suspense fallback={<StatusMessage>{t('app_routes.loading')}</StatusMessage>}>
                <TemplateEditorPage id={params.id} />
              </Suspense>
            </PageLayout>
          )}
        </Route>
        <Route path="/presets">
          <PageLayout readable>
            <Suspense fallback={<StatusMessage>{t('app_routes.loading')}</StatusMessage>}>
              <PresetsPage />
            </Suspense>
          </PageLayout>
        </Route>
        <Route path="/checklist-templates">
          <PageLayout readable>
            <Suspense fallback={<StatusMessage>{t('app_routes.loading')}</StatusMessage>}>
              <ChecklistTemplatesPage />
            </Suspense>
          </PageLayout>
        </Route>
        <Route path="/report-settings">
          <PageLayout readable>
            <Suspense fallback={<StatusMessage>{t('app_routes.loading')}</StatusMessage>}>
              <ReportSettingsPage />
            </Suspense>
          </PageLayout>
        </Route>
        <Route path="/billing">
          <PageLayout readable>
            <Suspense fallback={<StatusMessage>{t('app_routes.loading')}</StatusMessage>}>
              <BillingPage />
            </Suspense>
          </PageLayout>
        </Route>
        <Route path="/platform">
          <PageLayout readable>
            <Suspense fallback={<StatusMessage>{t('app_routes.loading')}</StatusMessage>}>
              <PlatformPage />
            </Suspense>
          </PageLayout>
        </Route>
        <Route path="/billing/success">
          <PageLayout readable>
            <Suspense fallback={<StatusMessage>{t('app_routes.loading')}</StatusMessage>}>
              <BillingReturnPage outcome="success" />
            </Suspense>
          </PageLayout>
        </Route>
        <Route path="/billing/cancel">
          <PageLayout readable>
            <Suspense fallback={<StatusMessage>{t('app_routes.loading')}</StatusMessage>}>
              <BillingReturnPage outcome="cancel" />
            </Suspense>
          </PageLayout>
        </Route>
        <Route path="/terms">
          <PageLayout readable>
            <Suspense fallback={<StatusMessage>{t('app_routes.loading')}</StatusMessage>}>
              <TermsPage />
            </Suspense>
          </PageLayout>
        </Route>
        <Route path="/recycle-bin">
          <PageLayout readable>
            <Suspense fallback={<StatusMessage>{t('app_routes.loading')}</StatusMessage>}>
              <RecycleBinPage />
            </Suspense>
          </PageLayout>
        </Route>
        <Route path="/imports">
          <PageLayout readable>
            <Suspense fallback={<StatusMessage>{t('app_routes.loading')}</StatusMessage>}>
              <ImportsPage />
            </Suspense>
          </PageLayout>
        </Route>
        <Route path="/imports/new/:kind">
          {(params) => {
            const kind = migrationKindSchema.safeParse(params.kind);
            return kind.success ? (
              <PageLayout readable>
                <Suspense fallback={<StatusMessage>{t('app_routes.loading')}</StatusMessage>}>
                  <MigrationImportPage kind={kind.data} />
                </Suspense>
              </PageLayout>
            ) : (
              <NotFoundPage />
            );
          }}
        </Route>
        <Route path="/imports/:id">
          {(params) => (
            <PageLayout readable>
              <Suspense fallback={<StatusMessage>{t('app_routes.loading')}</StatusMessage>}>
                <ImportReviewPage id={params.id} />
              </Suspense>
            </PageLayout>
          )}
        </Route>
        <Route path="/offline">
          <PageLayout readable>
            <Suspense fallback={<StatusMessage>{t('app_routes.loading')}</StatusMessage>}>
              <OfflinePage />
            </Suspense>
          </PageLayout>
        </Route>
        <Route path="/search" component={SearchPage} />
        <Route path="/resources/:type">
          <Suspense fallback={<StatusMessage>{t('app_routes.loading')}</StatusMessage>}>
            <ResourcesPage />
          </Suspense>
        </Route>
        <Route path="/resources">
          <Suspense fallback={<StatusMessage>{t('app_routes.loading')}</StatusMessage>}>
            <ResourcesPage />
          </Suspense>
        </Route>
        <Route path="/racks">
          <Suspense fallback={<StatusMessage>{t('app_routes.loading')}</StatusMessage>}>
            <RacksPage />
          </Suspense>
        </Route>
        <Route path="/stock">
          <PageLayout readable>
            <Suspense fallback={<StatusMessage>{t('app_routes.loading')}</StatusMessage>}>
              <StockPage />
            </Suspense>
          </PageLayout>
        </Route>
        <Route path="/attention" component={AttentionPage} />
        <Route path="/map" component={MapPage} />
        <Route path="/clients/:id/topology">{(params) => <TopologyPage id={params.id} />}</Route>
        {recordRoute('client', (id, section) => (
          <ClientPage id={id} section={section} />
        ))}
        <Route path="/properties/:id/labels">
          {(params) => <LabelsPage scope="property" id={params.id} />}
        </Route>
        <Route path="/properties/:id/rack-audit">
          {(params) => (
            <Suspense fallback={<StatusMessage>{t('app_routes.loading')}</StatusMessage>}>
              <DoorSheetPage scope="property" id={params.id} />
            </Suspense>
          )}
        </Route>
        <Route path="/properties/:id/pathways">
          {(params) => (
            <PageLayout readable>
              <PathwaysPage id={params.id} />
            </PageLayout>
          )}
        </Route>
        <Route path="/properties/:id/audit">
          {(params) => (
            <Suspense fallback={<StatusMessage>{t('app_routes.loading')}</StatusMessage>}>
              <AuditPage id={params.id} />
            </Suspense>
          )}
        </Route>
        <Route path="/properties/:id/import">
          {(params) => (
            <Suspense fallback={<StatusMessage>{t('app_routes.loading')}</StatusMessage>}>
              <PropertyImportPage id={params.id} />
            </Suspense>
          )}
        </Route>
        <Route path="/properties/:id/photos">
          {(params) => (
            <Suspense fallback={<StatusMessage>{t('app_routes.loading')}</StatusMessage>}>
              <PhotoTimelinePage id={params.id} />
            </Suspense>
          )}
        </Route>
        {recordRoute('property', (id, section) => (
          <PropertyPage id={id} section={section} />
        ))}
        <Route path="/rooms/:id/import">
          {(params) => (
            <Suspense fallback={<StatusMessage>{t('app_routes.loading')}</StatusMessage>}>
              <ImportPage id={params.id} />
            </Suspense>
          )}
        </Route>
        <Route path="/rooms/:id/labels">
          {(params) => <LabelsPage scope="room" id={params.id} />}
        </Route>
        <Route path="/rooms/:id/door-sheet">
          {(params) => (
            <Suspense fallback={<StatusMessage>{t('app_routes.loading')}</StatusMessage>}>
              <DoorSheetPage scope="room" id={params.id} />
            </Suspense>
          )}
        </Route>
        {recordRoute('room', (id, section) => (
          <RoomPage id={id} section={section} />
        ))}
        <Route path="/racks/:id/labels">
          {(params) => <LabelsPage scope="rack" id={params.id} />}
        </Route>
        <Route path="/racks/:id/door-sheet">
          {(params) => (
            <Suspense fallback={<StatusMessage>{t('app_routes.loading')}</StatusMessage>}>
              <DoorSheetPage scope="rack" id={params.id} />
            </Suspense>
          )}
        </Route>
        {recordRoute('rack', (id, section) => (
          <RackPage id={id} section={section} />
        ))}
        <Route path="/items/:id/labels">
          {(params) => <LabelsPage scope="item" id={params.id} />}
        </Route>
        <Route path="/items/:id/ports">{(params) => <PortsPage id={params.id} />}</Route>
        {recordRoute('item', (id, section) => (
          <ItemPage id={id} section={section} />
        ))}
        {recordRoute('drop', (id, section) => (
          <DropPage id={id} section={section} />
        ))}
        <Route path="/checklists/:id">{(params) => <ChecklistPage id={params.id} />}</Route>
        <Route path="/vlans/:id">{(params) => <VlanPage id={params.id} />}</Route>
        <Route path="/work-orders/:id">{(params) => <WorkOrderPage id={params.id} />}</Route>
        <Route path="/articles/:id">
          {(params) => (
            <Suspense fallback={<StatusMessage>{t('app_routes.loading')}</StatusMessage>}>
              <ArticlePage id={params.id} />
            </Suspense>
          )}
        </Route>
        <Route component={NotFoundPage} />
      </Switch>
    </ErrorBoundary>
  );
}

/**
 * The shell, pages, and rail; SessionGate has already admitted the user. An
 * account still on a handover password sees only the screen that replaces it,
 * and one whose organization has yet to agree to the service's terms only the
 * page that asks for it.
 * The offline copy is opened here, under the signed-in account's id, because
 * this is the first place the app knows whose it is. A client's portal account
 * gets the portal instead of the shell, and no offline copy: the portal is
 * online-only. Nobody there is asked about terms, which are the organization's.
 */
export function AuthenticatedApp() {
  const session = useSession();
  const role = session.data?.authenticated === true ? session.data.role : undefined;
  const portal = role !== undefined && isPortalAccount(role);
  useOfflineCopy(portal ? null : (session.data?.userId ?? null));
  if (portal) {
    return (
      <PasswordChangeGate>
        <Suspense fallback={<StatusMessage>{t('app_routes.loading')}</StatusMessage>}>
          <PortalApp />
        </Suspense>
      </PasswordChangeGate>
    );
  }
  return (
    <PasswordChangeGate>
      <TermsGate>
        <CurrentClientProvider>
          <AppShell sidebar={<Sidebar />}>
            <PlanBanner />
            <Pages />
          </AppShell>
        </CurrentClientProvider>
      </TermsGate>
    </PasswordChangeGate>
  );
}
