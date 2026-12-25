// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import {
  API_ERROR,
  CRON_INTERVAL_SECONDS,
  DEFAULT_ORGANIZATION_ID,
  GUEST_PASS_PATH_PREFIX,
  HTTP_STATUS,
  MCP_ENDPOINT,
  MILLISECONDS_PER_SECOND,
  SCHEDULED_BACKUPS_MAX_MS,
  SCHEDULED_WEBHOOKS_MAX_MS,
  SECRET_LINK_PATH_PREFIX,
  SHARE_PATH_PREFIX,
  TAG_PATH_PREFIX,
  UNSUBSCRIBE_PATH_PREFIX,
} from '../shared/constants.ts';
import { plural } from '../shared/plural.ts';
import { BackupAllowance, closeStaleRuns, runDueBackups } from './backup/run.ts';
import { isNightlyRun } from './billing/state.ts';
import { sweepExpiredKeys } from './db/idempotency.ts';
import { processOrganizationDeletion } from './db/organization-deletion.ts';
import { getOrganization, listOrganizationIds } from './db/organizations.ts';
import { purgeExpired } from './db/recycle-bin.ts';
import { loadConfig } from './env.ts';
import { enforceArchive } from './http/archive-guard.ts';
import { enforceClientScope } from './http/client-scope.ts';
import { handleError } from './http/errors.ts';
import { enforceFieldSeat } from './http/field.ts';
import { idempotency } from './http/idempotency.ts';
import {
  csrfProtection,
  refuseBearerOnReservedRoutes,
  refuseEncodedPaths,
  requireSession,
  withConfig,
} from './http/middleware.ts';
import { enforcePlan, organizationRetentionDays, settlePlan } from './http/plan.ts';
import { enforcePortal } from './http/portal.ts';
import { requestContext } from './http/request-context.ts';
import { securityHeaders } from './http/security-headers.ts';
import { describeError, logEvent, type NoteEntry } from './log.ts';
import { accessRoutes } from './routes/access.ts';
import { annotationRoutes } from './routes/annotations.ts';
import { apiTokenRoutes } from './routes/api-tokens.ts';
import { archiveRoutes } from './routes/archive.ts';
import { articleRoutes } from './routes/articles.ts';
import { attachmentRoutes } from './routes/attachments.ts';
import { auditWalkRoutes } from './routes/audit-walk.ts';
import { auditRoutes } from './routes/audit.ts';
import { authRoutes } from './routes/auth.ts';
import { avatarRoutes } from './routes/avatar.ts';
import { backupRoutes } from './routes/backups.ts';
import { billingRoutes, billingWebhookRoutes, reconcileBilling } from './routes/billing.ts';
import { checklistTemplateRoutes } from './routes/checklist-templates.ts';
import { checklistRoutes } from './routes/checklists.ts';
import { circuitRoutes } from './routes/circuits.ts';
import { clientRoutes } from './routes/clients.ts';
import { completenessRoutes } from './routes/completeness.ts';
import { connectionRoutes } from './routes/connections.ts';
import { contactRoutes } from './routes/contacts.ts';
import { credentialRequestRoutes } from './routes/credential-requests.ts';
import { credentialRoutes } from './routes/credentials.ts';
import { csvRoutes } from './routes/csv.ts';
import { customTypeRoutes } from './routes/custom-types.ts';
import { danteRoutes } from './routes/dante.ts';
import { digestPublicRoutes, digestRoutes, sendDueDigests } from './routes/digest.ts';
import { dropBatchRoutes } from './routes/drop-batch.ts';
import { dropRoutes } from './routes/drops.ts';
import { exportRoutes } from './routes/export.ts';
import { exposureRoutes } from './routes/exposure.ts';
import { filesZipRoutes } from './routes/files-zip.ts';
import { geocodeRoutes } from './routes/geocode.ts';
import { guestPassRoutes, guestPublicRoutes } from './routes/guest-passes.ts';
import { handoverRoutes } from './routes/handover.ts';
import { healthRoutes } from './routes/health.ts';
import { historyRoutes } from './routes/history.ts';
import { importRoutes } from './routes/import.ts';
import { importBatchRoutes } from './routes/imports.ts';
import { invitationPublicRoutes, invitationRoutes } from './routes/invitations.ts';
import { ipRoutes } from './routes/ip.ts';
import { itemPresetRoutes } from './routes/item-presets.ts';
import { itemRoutes } from './routes/items.ts';
import { mcpRoutes, mcpTransport } from './routes/mcp.ts';
import { mfaRoutes } from './routes/mfa.ts';
import { moveRoutes } from './routes/moves.ts';
import { namingRoutes } from './routes/naming.ts';
import { noteRoutes } from './routes/notes.ts';
import { identityRoutes, oidcRoutes } from './routes/oidc.ts';
import { openApiRoutes } from './routes/openapi.ts';
import { membershipRoutes, organizationRoutes } from './routes/organizations.ts';
import { overviewRoutes } from './routes/overview.ts';
import { pathwayRoutes } from './routes/pathways.ts';
import { photoRoutes } from './routes/photos.ts';
import { placeRoutes } from './routes/place.ts';
import { planFloorRoutes } from './routes/plan-floors.ts';
import { planRoutes } from './routes/plans.ts';
import { platformRoutes } from './routes/platform.ts';
import { portGroupRoutes } from './routes/port-groups.ts';
import { powerRoutes } from './routes/power.ts';
import { propertyRoutes } from './routes/properties.ts';
import { propertyImportRoutes } from './routes/property-import.ts';
import { rackRoutes, reservationRoutes } from './routes/racks.ts';
import { recordRoutes } from './routes/records.ts';
import { recycleBinRoutes } from './routes/recycle-bin.ts';
import { reportSettingsRoutes } from './routes/report-settings.ts';
import { reportRoutes } from './routes/reports.ts';
import { resourceRoutes } from './routes/resources.ts';
import { roomRoutes } from './routes/rooms.ts';
import { searchRoutes } from './routes/search.ts';
import {
  secretLinkPublicRoutes,
  secretLinkRoutes,
  sweepExpiredSecretLinks,
} from './routes/secret-links.ts';
import { serviceEntryRoutes } from './routes/service-entries.ts';
import { sendDueNotices, serviceNoticeRoutes } from './routes/service-notices.ts';
import { serviceRequestRoutes } from './routes/service-requests.ts';
import { sharePublicRoutes, shareRoutes } from './routes/shares.ts';
import { signoffRoutes } from './routes/signoffs.ts';
import { emailRoutes, signupRoutes } from './routes/signup.ts';
import { snapshotRoutes } from './routes/snapshots.ts';
import { starterRoutes } from './routes/starter.ts';
import { stockRoutes } from './routes/stock.ts';
import { stackRoutes } from './routes/switch-stacks.ts';
import { syncRoutes } from './routes/sync.ts';
import { tagPublicRoutes } from './routes/tags.ts';
import { topologyViewRoutes } from './routes/topology-views.ts';
import { userRoutes } from './routes/users.ts';
import { vaultRoutes } from './routes/vault.ts';
import { vlanRoutes } from './routes/vlans.ts';
import { webhookRoutes } from './routes/webhooks.ts';
import { wlanRoutes } from './routes/wlans.ts';
import { workOrderRoutes } from './routes/work-orders.ts';
import { retryDueDeliveries } from './webhooks/dispatch.ts';
import type { AppEnv } from './app-env.ts';

// Single Worker entry. Only `/api/*` and `/share/*` reach this code
// (wrangler.jsonc `run_worker_first`); every other path is served from
// static assets with SPA fallback.
//
// Middleware order matters: the request id and log line wrap everything
// (so even a misconfiguration is logged under an id), headers wrap every
// reply, the environment is validated before any handler can touch a
// secret, CSRF is checked on every mutation including login, a bearer
// token is turned away from the routes that never take one (sign-in, the
// second factor, secrets, tokens) before anything looks at it, and every
// route below the auth block requires a session or a token — an unknown
// path answers 401 before it answers 404.
//
// `/share/*` is the one branch outside all of that. It is answered before
// `requireSession` is installed, exactly as /api/health and /api/auth are,
// because a share link is anonymous by design: the secret in the URL is
// the whole of its authority, no cookie and no Authorization header is
// read, and it can reach nothing but one property's HTML report
// (worker/routes/shares.ts). It is not under /api, so none of the API's
// own middleware — session, CSRF, bearer tokens — can be entered through
// it, and no API token can be spent on it.
//
// One-time secret links open under the same branch, at /share/once/*, and get
// exactly the share report's treatment: anonymous, rate-limited per address,
// audited, never cached. They show one stored login once, after a press
// (worker/routes/secret-links.ts). The expiry digest's one-click unsubscribe
// opens there too, at /share/unsubscribe/*: its signed token can turn one
// person's digest off and nothing else (worker/routes/digest.ts). Exported so
// the API reference's drift test (test/openapi.test.ts) can hold the route
// registry against the routes actually mounted here.
export const app = new Hono<AppEnv>();
const SHARE_ROUTE_PATTERN = `${SHARE_PATH_PREFIX}/*`;

app.onError(handleError);
app.use('/api/*', requestContext);
app.use('/api/*', securityHeaders);
app.use('/api/*', withConfig);
app.use('/api/*', refuseEncodedPaths);
// Stripe's webhook is answered here, before the CSRF check and the session:
// Stripe posts it from its own servers, with no Origin and no cookie, and the
// signature over the raw body under the endpoint's secret is the whole of its
// authority (worker/routes/billing.ts). It reads no token, and no token is
// spent on it.
app.route('/api/billing', billingWebhookRoutes);
app.use('/api/*', csrfProtection);
app.use('/api/*', refuseBearerOnReservedRoutes);
// The MCP endpoint's transport rules, before the session: POST only, no foreign
// Origin, and a bearer token rather than the cookie, each answered as the
// protocol expects (worker/routes/mcp.ts).
app.use(MCP_ENDPOINT.path, mcpTransport);

// The share branch gets the request id, the headers, and the validated
// environment — an audit row is also a webhook event, which is signed under
// a key from the config — but never the session, CSRF, or bearer middleware.
app.use(SHARE_ROUTE_PATTERN, requestContext);
app.use(SHARE_ROUTE_PATTERN, securityHeaders);
app.use(SHARE_ROUTE_PATTERN, withConfig);
app.use(SHARE_ROUTE_PATTERN, refuseEncodedPaths);

app.route('/api/health', healthRoutes);
app.route('/api/auth', authRoutes);
// Sign-up, the links that prove an address, accepting an invitation, and the
// Google and Microsoft sign-ins are sign-in routes too: before the session,
// with every mutation CSRF-checked and every bearer refused (/api/auth).
// The providers' callback is a GET, which the CSRF check passes as a safe
// method: it is the provider's cross-site redirect, made safe by the signed
// pm_oidc cookie and its one-use state (worker/routes/oidc.ts).
app.route('/api/auth', signupRoutes);
app.route('/api/auth', invitationPublicRoutes);
app.route('/api/auth', oidcRoutes);
app.route(SECRET_LINK_PATH_PREFIX, secretLinkPublicRoutes);
app.route(UNSUBSCRIBE_PATH_PREFIX, digestPublicRoutes);
app.route(GUEST_PASS_PATH_PREFIX, guestPublicRoutes);
app.route(TAG_PATH_PREFIX, tagPublicRoutes);
app.route(SHARE_PATH_PREFIX, sharePublicRoutes);

app.use('/api/*', requireSession);
// A field seat captures and reads the map; every other write, and the reads
// that run the organization, are refused by the route's shape alone, before the
// tenant guard reads anything.
app.use('/api/*', enforceFieldSeat);
// A per-client-scoped account may reach only its own client's nodes; a no-op
// for every unscoped account (owner, admin, and the default user), so it costs
// nothing until a scope is set.
app.use('/api/*', enforceClientScope);
// A portal account reads its client and raises service requests; every other
// route is refused to it before a handler runs.
app.use('/api/*', enforcePortal);
// The organization's plan: a feature its tier lacks is refused 402 naming the
// tier that has it, an upload past its storage likewise, and a lapsed
// organization is read-only — before the idempotency store, so a refusal is
// never kept as a key's reply.
app.use('/api/*', enforcePlan);
// An archived client or property is read-only: every write beneath one is
// refused before a handler runs — and before the idempotency store, so the
// refusal is never kept as a key's reply.
app.use('/api/*', enforceArchive);
// Resolve current account and node scope before considering a stored reply.
app.use('/api/*', idempotency);

app.route('/api/users/me/mfa', mfaRoutes);
app.route('/api/users/me/identities', identityRoutes);
app.route('/api/users/me/organizations', membershipRoutes);
app.route('/api/users/me/email', emailRoutes);
app.route('/api/users/me/digest', digestRoutes);
app.route('/api/users', apiTokenRoutes);
app.route('/api/users', avatarRoutes);
app.route('/api/users', userRoutes);
app.route('/api', invitationRoutes);
app.route('/api/organization/billing', billingRoutes);
app.route('/api/organization', organizationRoutes);
app.route('/api/platform/notices', serviceNoticeRoutes);
app.route('/api/platform', platformRoutes);
app.route('/api/clients', clientRoutes);
app.route('/api', archiveRoutes);
app.route('/api', auditWalkRoutes);
app.route('/api', annotationRoutes);
app.route('/api/properties', propertyRoutes);
app.route('/api/rooms', roomRoutes);
app.route('/api', moveRoutes);
app.route('/api', recycleBinRoutes);
app.route('/api/rooms', dropBatchRoutes);
app.route('/api/racks', rackRoutes);
app.route('/api', reservationRoutes);
app.route('/api/items', itemRoutes);
app.route('/api/drops', dropRoutes);
app.route('/api', pathwayRoutes);
app.route('/api', photoRoutes);
app.route('/api', attachmentRoutes);
app.route('/api', filesZipRoutes);
app.route('/api', handoverRoutes);
app.route('/api', planRoutes);
app.route('/api', planFloorRoutes);
app.route('/api', placeRoutes);
app.route('/api', reportRoutes);
app.route('/api', reportSettingsRoutes);
app.route('/api', csvRoutes);
app.route('/api', connectionRoutes);
app.route('/api', portGroupRoutes);
app.route('/api', stackRoutes);
app.route('/api', powerRoutes);
app.route('/api', credentialRoutes);
app.route('/api', accessRoutes);
app.route('/api', vaultRoutes);
app.route('/api', secretLinkRoutes);
app.route('/api', credentialRequestRoutes);
app.route('/api', contactRoutes);
app.route('/api', articleRoutes);
app.route('/api', recordRoutes);
app.route('/api', serviceEntryRoutes);
app.route('/api', stockRoutes);
app.route('/api', customTypeRoutes);
app.route('/api', vlanRoutes);
app.route('/api', ipRoutes);
app.route('/api', circuitRoutes);
app.route('/api', danteRoutes);
app.route('/api', wlanRoutes);
app.route('/api', searchRoutes);
app.route('/api', resourceRoutes);
app.route('/api', syncRoutes);
app.route('/api', shareRoutes);
app.route('/api', guestPassRoutes);
app.route('/api', overviewRoutes);
app.route('/api', historyRoutes);
app.route('/api', noteRoutes);
app.route('/api', namingRoutes);
app.route('/api', checklistTemplateRoutes);
app.route('/api', checklistRoutes);
app.route('/api', completenessRoutes);
app.route('/api', workOrderRoutes);
app.route('/api', signoffRoutes);
app.route('/api', snapshotRoutes);
app.route('/api', serviceRequestRoutes);
app.route('/api', itemPresetRoutes);
app.route('/api', topologyViewRoutes);
app.route('/api', geocodeRoutes);
app.route('/api', exportRoutes);
app.route('/api', importRoutes);
app.route('/api', importBatchRoutes);
app.route('/api', propertyImportRoutes);
app.route('/api', auditRoutes);
app.route('/api', exposureRoutes);
app.route('/api', webhookRoutes);
app.route('/api', backupRoutes);
app.route('/api', starterRoutes);
// The API reference: the OpenAPI document of every route a token may call,
// behind the session like the routes it describes.
app.route('/api', openApiRoutes);
// The MCP server: each tool answers from GETs of the routes above, sent through
// this app with the caller's own token.
app.route(
  '/api',
  mcpRoutes((request, env, executionCtx) => app.fetch(request, env, executionCtx)),
);

app.notFound((c) =>
  c.json(
    { error: API_ERROR.NOT_FOUND, message: 'No such route', requestId: c.get('requestId') },
    HTTP_STATUS.NOT_FOUND,
  ),
);

/** One job of an organization's scheduled work, and what its log line says it did. */
interface ScheduledJob {
  readonly event: NoteEntry['event'];
  readonly message: string;
  readonly run: () => Promise<string | number>;
}

/**
 * Run an organization's jobs in turn; whether every one of them succeeded. A
 * job that fails is logged with the organization's id and costs the jobs after
 * it nothing.
 */
async function runJobs(organizationId: string, jobs: readonly ScheduledJob[]): Promise<boolean> {
  let succeeded = true;
  for (const { event, message, run } of jobs) {
    try {
      const detail = `${organizationId}: ${String(await run())}`;
      logEvent({ level: 'info', event, message, detail });
    } catch (error) {
      succeeded = false;
      logEvent({
        level: 'error',
        event: 'scheduled',
        organizationId,
        job: message,
        ...describeError(error),
      });
    }
  }
  return succeeded;
}

/**
 * One organization's share of the scheduled work that takes a moment: a
 * deletion that is due is announced or carried out, an ended trial that fits
 * the Free plan is moved to it (a request does the same the moment anyone
 * looks), its replies kept for replaying a queued offline write are swept once
 * they are past IDEMPOTENCY_TTL_HOURS, its recycle bin entries past its tier's
 * retention (RECYCLE_BIN_RETENTION_DAYS without a tier) are purged, its
 * one-time links past their date unopened are closed with an audit row each in
 * its own log, and, on the night's run, its subscription is read back from
 * Stripe and any drift repaired. The expiry digest goes to each of its members
 * whose week or month has come, when mail is set up, listing this
 * organization's records alone. Each job reads and writes that organization's
 * rows alone, and nothing it writes lands in another's log. Answers whether
 * every job succeeded.
 */
export async function scheduledFor(
  env: Env,
  organizationId: string,
  now: number,
): Promise<boolean> {
  const config = loadConfig(env);
  const at = new Date(now * MILLISECONDS_PER_SECOND);
  const deletion: { outcome: string } = { outcome: '' };
  const settled = await runJobs(organizationId, [
    {
      event: 'organization_deletion',
      message: 'looked at the deletion',
      run: async () => {
        const outcome = await processOrganizationDeletion(
          env.DB,
          env.PHOTOS,
          config,
          organizationId,
          now,
        );
        deletion.outcome = outcome;
        return outcome;
      },
    },
  ]);
  if (deletion.outcome === 'purged') {
    return settled;
  }
  const rest = await runJobs(organizationId, [
    {
      event: 'billing',
      message: 'settled the plan',
      run: async () => {
        const organization = await getOrganization(env.DB, organizationId);
        if (organization === null) {
          return 'gone';
        }
        await settlePlan(env.DB, organization, config, now);
        return 'done';
      },
    },
    {
      event: 'idempotency',
      message: 'swept expired keys',
      run: async () => await sweepExpiredKeys(env.DB, organizationId, now),
    },
    {
      event: 'recycle_bin',
      message: 'purged expired entries',
      run: async () =>
        await purgeExpired(
          env.DB,
          env.PHOTOS,
          organizationId,
          await organizationRetentionDays(env.DB, organizationId, config.tiers),
        ),
    },
    {
      event: 'secret_link',
      message: 'closed expired one-time links',
      run: async () => await sweepExpiredSecretLinks(env.DB, organizationId, config.appName),
    },
    ...(isNightlyRun(now)
      ? [
          {
            event: 'billing' as const,
            message: 'reconciled the subscription',
            run: async () => await reconcileBilling(env.DB, config, organizationId, now),
          },
        ]
      : []),
    {
      event: 'digest',
      message: 'sent due digests',
      run: async () => await sendDueDigests(env.DB, config, organizationId, at),
    },
  ]);
  return settled && rest;
}

/**
 * The operator's notices to every organization (worker/routes/service-notices.ts),
 * a batch a run. They are the installation's rather than any one customer's, so
 * they are one job of the run, logged under its own organization.
 */
async function sendNotices(env: Env, now: number): Promise<boolean> {
  return await runJobs(DEFAULT_ORGANIZATION_ID, [
    {
      event: 'service_notice',
      message: 'sent due service notices',
      run: async () => await sendDueNotices(env.DB, loadConfig(env), now),
    },
  ]);
}

/** One organization's webhook deliveries whose retry is due, attempted again. */
async function retryWebhooksFor(env: Env, organizationId: string, now: number): Promise<boolean> {
  const config = loadConfig(env);
  return await runJobs(organizationId, [
    {
      event: 'webhook',
      message: 'retried due deliveries',
      run: async () =>
        await retryDueDeliveries(
          env.DB,
          config.credentialKeys,
          organizationId,
          now,
          config.appName,
        ),
    },
  ]);
}

/**
 * One organization's backups: a run of its own the Worker stopped under is
 * closed as failed, then each of its destinations that is due backs up its data
 * alone, once for that day, while `allowance` lasts.
 */
async function backUpFor(
  env: Env,
  organizationId: string,
  now: number,
  allowance: BackupAllowance,
): Promise<boolean> {
  const deps = {
    db: env.DB,
    bucket: env.PHOTOS,
    config: loadConfig(env),
    fetcher: async (request: Request) => await fetch(request),
  };
  const at = new Date(now * MILLISECONDS_PER_SECOND);
  return await runJobs(organizationId, [
    {
      event: 'backup',
      message: 'closed stale backups',
      run: async () => await closeStaleRuns(deps, organizationId, at),
    },
    {
      event: 'backup',
      message: 'ran due backups',
      run: async () => await runDueBackups(deps, organizationId, at, allowance),
    },
  ]);
}

/**
 * The organizations, starting from another one on each run, so that time
 * running out does not cost the same ones their turn every time.
 */
function inTurn(organizationIds: readonly string[], now: number): string[] {
  const first = Math.floor(now / CRON_INTERVAL_SECONDS) % Math.max(organizationIds.length, 1);
  return [...organizationIds.slice(first), ...organizationIds.slice(0, first)];
}

/**
 * The cron trigger (wrangler.jsonc `triggers.crons`, every five minutes): the
 * scheduled work above, for each organization in turn. What takes a moment is
 * done for all of them first, then a batch of the operator's notices is sent.
 * Webhook retries, which wait for other people's servers, and backups, which
 * move whole archives, come after, and stop starting more in time for the run
 * to end: one organization's slow receiver or large backup holds up nobody's
 * cleaning up, and the next run goes on from there. One organization's failure
 * never costs the next one its turn. Nothing else runs on a schedule.
 */
async function scheduled(
  controller: ScheduledController,
  env: Env,
  _ctx: ExecutionContext,
): Promise<void> {
  // The run's own scheduled minute, so the night's reconciliation lands on
  // exactly one run however late the run starts.
  const now = Math.floor(controller.scheduledTime / MILLISECONDS_PER_SECOND);
  const organizationIds = inTurn(await listOrganizationIds(env.DB), now);
  const failed = new Set<string>();
  const forEach = async (
    work: (organizationId: string) => Promise<boolean>,
    limitMs = Number.POSITIVE_INFINITY,
  ): Promise<void> => {
    const until = Date.now() + limitMs;
    for (const organizationId of organizationIds) {
      if (Date.now() >= until) {
        logEvent({
          level: 'warn',
          event: 'scheduled',
          message: 'left the rest to the next run',
          detail: `from ${organizationId} on`,
        });
        return;
      }
      if (!(await work(organizationId))) {
        failed.add(organizationId);
      }
    }
  };
  await forEach(async (organizationId) => await scheduledFor(env, organizationId, now));
  if (!(await sendNotices(env, now))) {
    failed.add(DEFAULT_ORGANIZATION_ID);
  }
  await forEach(
    async (organizationId) => await retryWebhooksFor(env, organizationId, now),
    SCHEDULED_WEBHOOKS_MAX_MS,
  );
  const allowance = new BackupAllowance();
  await forEach(
    async (organizationId) => await backUpFor(env, organizationId, now, allowance),
    SCHEDULED_BACKUPS_MAX_MS,
  );
  if (failed.size > 0) {
    // Everybody has had their turn; the run itself is still shown as failed.
    throw new Error(
      `The scheduled work failed for ${plural(failed.size, 'organization', 'organizations')}`,
    );
  }
}

// eslint-disable-next-line import-x/no-default-export -- the Workers runtime requires its handlers as the module's default export
export default { fetch: app.fetch, scheduled } satisfies ExportedHandler<Env>;
