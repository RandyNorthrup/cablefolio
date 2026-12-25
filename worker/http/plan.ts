// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  API_ERROR,
  BYTES_PER_GIBIBYTE,
  HTTP_STATUS,
  MCP_ENDPOINT,
  MILLISECONDS_PER_SECOND,
  RECYCLE_BIN_RETENTION_DAYS,
  SECONDS_PER_DAY,
} from '../../shared/constants.ts';
import { isFieldAccount, isPortalAccount } from '../../shared/roles.ts';
import {
  featureTierSentence,
  FREE_PLAN_TIER,
  limitSentence,
  type Organization,
  PLAN_FEATURES,
  PLAN_TIER_LABELS,
  PLAN_TIERS,
  type PlanFeature,
  type PlanPolicy,
  type PlanStanding,
  type PlanTier,
  READ_ONLY_STANDINGS,
  type SeatKind,
  type SubscriptionStatus,
  type TierConfig,
  type TierLimits,
} from '../../shared/schemas/organization.ts';
import {
  type OrganizationTerms,
  type TermsConfig,
  termsStateOf,
} from '../../shared/schemas/terms.ts';
import { keptUntil, offersOf, standingOf, subscriptionGoverns } from '../billing/state.ts';
import { recordAuditEvent } from '../db/audit.ts';
import { countOpenInvitations } from '../db/invitations.ts';
import { countMembers } from '../db/memberships.ts';
import {
  fallToFree,
  getOrganization,
  type OrganizationRecord,
  storageUsedBytes,
} from '../db/organizations.ts';
import { countOrganizationProperties } from '../db/properties.ts';
import { countLiveShareLinks } from '../db/share-links.ts';
import { isoAt, nowSeconds } from '../db/time.ts';
import { AppError } from './errors.ts';
import type { Role } from '../../shared/schemas/user.ts';
import type { AppEnv } from '../app-env.ts';
import type { AppConfig, BillingConfig } from '../env.ts';
import type { Context, MiddlewareHandler } from 'hono';

// What an organization's plan allows, in one place: how many staff and field
// seats it may fill and buy, which features its tier includes, how much photo
// and file storage it has, how many properties and live share links it may
// hold, how long its recycle bin keeps a deletion, whether its reports carry
// the "Made with" footer, and whether it may change anything at all. The tiers'
// numbers are configuration (PLAN_TIERS, worker/env.ts). The installation's own
// organization has no tier, so no cap, every feature, and nothing to pay,
// exactly as `main` is.
//
// `enforcePlan` is the one guard: every feature's routes are named in
// FEATURE_ROUTES below, a token and a portal sign-in are features too, the
// uploads are held to the storage, a new property and a new share link to the
// plan's caps, and a lapsed organization is read-only. The checks that depend
// on a body rather than a route — a portal sign-in or a field seat made by a
// manager or an invitation, the provider-MFA setting turned on, an import from
// a competitor's export, a property restored from the recycle bin — call
// `assertFeature`, `assertRequestFeature`, or `assertPropertyAvailable` from
// their routes.
//
// A staff seat is a staff member or an open staff invitation; a client's
// portal sign-in is free, and a field seat is counted apart, against the
// tier's field-seat cap. The Free plan has one staff seat, and on a trial the
// tier's trial caps hold; the paid plans take any number of staff seats. A
// subscription pays for a number of each: inviting beyond it offers one more
// at its prorated price (worker/routes/billing.ts) — any number of staff
// seats, and field seats up to the tier's field-seat cap.
//
// Where the installation has terms of service (TERMS), an organization with a
// plan changes nothing until an owner or admin has agreed to them once: that is
// asked before anything about the plan. A later version is only told of.
//
// A trial that ends without a subscription falls to the Free plan
// (`settlePlan`) when the organization fits the Free plan's seats; until it
// does it is read-only, with the way out named.

const READS = new Set(['GET', 'HEAD', 'OPTIONS']);
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

interface FeatureRoute {
  readonly methods: readonly string[];
  readonly path: RegExp;
  readonly feature: PlanFeature;
}

/**
 * Every route a tier's feature opens. Revoking, listing, and deleting stay open
 * whatever the tier, so an organization that moves down a tier can still see
 * and close what it made; only making and changing are refused, and reading the
 * two Business reports.
 */
const FEATURE_ROUTES: readonly FeatureRoute[] = [
  { methods: ['POST'], path: /^\/api\/properties\/[^/]+\/shares$/u, feature: 'share_links' },
  {
    methods: ['POST'],
    path: /^\/api\/(?:vault|items)\/[^/]+\/secret-links$/u,
    feature: 'secret_links',
  },
  {
    methods: ['POST'],
    path: /^\/api\/clients\/[^/]+\/credential-requests$/u,
    feature: 'credential_requests',
  },
  { methods: ['POST'], path: /^\/api\/users\/me\/tokens$/u, feature: 'api_tokens' },
  { methods: ['POST'], path: /^\/api\/webhooks$/u, feature: 'webhooks' },
  {
    methods: ['PATCH', 'POST'],
    path: /^\/api\/webhooks\/[^/]+(?:\/(?:secret|test))?$/u,
    feature: 'webhooks',
  },
  // The MCP server: the endpoint a customer's AI client talks to, sold from
  // Pro; `MCP_ENDPOINT` names the route and the feature in one place, which
  // main ships as the hook for this line.
  {
    methods: ['POST'],
    path: new RegExp(`^${MCP_ENDPOINT.path}$`, 'u'),
    feature: MCP_ENDPOINT.planFeature,
  },
  // Backups to the organization's own S3 or R2 bucket, on every paid plan:
  // adding a destination, changing it, testing it, and backing up now. Listing,
  // the history, and removing stay open, and the cron writes nothing to a
  // destination while the plan lacks the feature (worker/backup/run.ts
  // `runDueBackups`).
  { methods: ['POST'], path: /^\/api\/backups$/u, feature: 'scheduled_backups' },
  {
    methods: ['PATCH', 'POST'],
    path: /^\/api\/backups\/[^/]+(?:\/(?:test|run))?$/u,
    feature: 'scheduled_backups',
  },
  { methods: ['PUT'], path: /^\/api\/report-settings(?:\/logo)?$/u, feature: 'report_branding' },
  {
    methods: ['POST', 'PATCH'],
    path: /^\/api\/custom-types(?:\/[^/]+)?$/u,
    feature: 'custom_types',
  },
  {
    methods: ['POST', 'PATCH'],
    path: /^\/api\/checklist-templates(?:\/[^/]+)?$/u,
    feature: 'checklist_templates',
  },
  { methods: ['GET'], path: /^\/api\/audit\/export\.csv$/u, feature: 'audit_export' },
  {
    methods: ['GET'],
    path: /^\/api\/users\/[^/]+\/exposure(?:\.csv)?$/u,
    feature: 'exposure_reports',
  },
  // Time-limited guest contributor passes (SaaS Business): listing and revoking
  // stay open on downgrade so managers can always close existing access.
  { methods: ['POST'], path: /^\/api\/properties\/[^/]+\/guests$/u, feature: 'guest_contributors' },
  // Point-in-time sealed audit snapshots (SaaS Business): listing, reading,
  // downloading, verifying, attestation certificates, and client sign-off on
  // existing snapshots stay open on downgrade.
  { methods: ['POST'], path: /^\/api\/properties\/[^/]+\/snapshots$/u, feature: 'audit_snapshots' },
];

/**
 * The routes that make a property, held to the plan's cap on properties: a new
 * property, one made from a gallery template, and the sample client's clinic.
 */
const PROPERTY_ROUTES: readonly RegExp[] = [
  /^\/api\/clients\/[^/]+\/properties(?:\/from-template)?$/u,
  // The sample client brings its clinic, a property like any other.
  /^\/api\/sample-client$/u,
];
/** The route that makes a share link, held to the plan's cap on live links. */
const SHARE_LINK_ROUTES: readonly RegExp[] = [/^\/api\/properties\/[^/]+\/shares$/u];

/**
 * The uploads that add to the organization's photo and file storage: a photo or
 * a file on a node, a plan's revision, and a migration's files (an IT Glue
 * export's attachments, document images).
 */
const STORAGE_ROUTES: readonly RegExp[] = [
  /^\/api\/(?:clients|properties|rooms|racks|items|drops)\/[^/]+\/(?:photos|attachments)$/u,
  /^\/api\/attachments\/[^/]+\/revision$/u,
  /^\/api\/imports\/[^/]+\/files$/u,
];

/** A person's own account, which a portal sign-in and a read-only organization always reach. */
const OWN_ACCOUNT = /^\/api\/users\/me(?:\/|$)/u;

/** A write a guard lets through whatever it refuses. */
interface OpenRoute {
  readonly method: Method;
  readonly path: RegExp;
}

function opens(routes: readonly OpenRoute[], method: string, path: string): boolean {
  return routes.some((route) => route.method === method && route.path.test(path));
}

const ACCEPT_TERMS: OpenRoute = { method: 'POST', path: /^\/api\/organization\/terms$/u };
/** Asking for the organization to be deleted, and thinking better of it. */
const DELETION_ROUTES: readonly OpenRoute[] = [
  { method: 'POST', path: /^\/api\/organization\/deletion$/u },
  { method: 'DELETE', path: /^\/api\/organization\/deletion$/u },
];

/**
 * The writes of an organization that has not agreed to the terms, beside its
 * people's own accounts: agreeing, and leaving, since whoever does not agree
 * must still be able to have the organization deleted.
 */
const OPEN_BEFORE_TERMS: readonly OpenRoute[] = [ACCEPT_TERMS, ...DELETION_ROUTES];

/**
 * The writes a read-only organization still makes: its people's own accounts,
 * agreeing to the terms (which paying asks for first), paying (Checkout and
 * the Billing Portal) or extending the trial once, and closing access —
 * revoking a link or a token, ending a request or a session, removing a member
 * or an invitation (the way an ended trial comes down to the Free plan's
 * seats), deleting a webhook — which never changes the map.
 */
const OPEN_WHEN_READ_ONLY: readonly OpenRoute[] = [
  ACCEPT_TERMS,
  {
    method: 'POST',
    path: /^\/api\/organization\/billing\/(?:checkout|portal|trial-extension)$/u,
  },
  { method: 'POST', path: /^\/api\/organization\/keys\/rotate$/u },
  ...DELETION_ROUTES,
  { method: 'POST', path: /^\/api\/organization\/support-grants$/u },
  { method: 'DELETE', path: /^\/api\/organization\/support-grants\/[^/]+$/u },
  { method: 'DELETE', path: /^\/api\/shares\/[^/]+$/u },
  { method: 'POST', path: /^\/api\/shares\/revoke-all$/u },
  { method: 'DELETE', path: /^\/api\/secret-links\/[^/]+$/u },
  { method: 'DELETE', path: /^\/api\/credential-requests\/[^/]+$/u },
  { method: 'POST', path: /^\/api\/credential-requests\/[^/]+\/reject$/u },
  { method: 'DELETE', path: /^\/api\/users\/[^/]+\/tokens\/[^/]+$/u },
  { method: 'DELETE', path: /^\/api\/users\/[^/]+(?:\/sessions)?$/u },
  { method: 'DELETE', path: /^\/api\/invitations\/[^/]+$/u },
  { method: 'DELETE', path: /^\/api\/webhooks\/[^/]+$/u },
];

/** The statuses in which a subscription pays for its seats: paid up, on Stripe's trial, or in its grace. */
const PAYING: ReadonlySet<SubscriptionStatus> = new Set(['active', 'trialing', 'past_due']);

/** The feature a route opens, or null for a route every tier has. */
export function featureOfRoute(method: string, path: string): PlanFeature | null {
  return (
    FEATURE_ROUTES.find((route) => route.methods.includes(method) && route.path.test(path))
      ?.feature ?? null
  );
}

/** The tiers, or a refusal naming the missing configuration: a tiered organization needs them. */
function tiersOf(tiers: TierConfig | null): TierConfig {
  if (tiers === null) {
    throw new AppError(
      HTTP_STATUS.SERVICE_UNAVAILABLE,
      API_ERROR.MISCONFIGURED,
      'The plans are not configured on this server (PLAN_TIERS)',
    );
  }
  return tiers;
}

/** The organization's tier's limits; null for the installation's own organization. */
function limitsOf(organization: OrganizationRecord, tiers: TierConfig | null): TierLimits | null {
  return organization.tier === null ? null : tiersOf(tiers)[organization.tier];
}

/** Where the organization stands at `nowSeconds` (worker/billing/state.ts). */
export function standing(organization: OrganizationRecord, nowSeconds: number): PlanStanding {
  return standingOf(organization, isoAt(nowSeconds));
}

/**
 * Whether the organization is on a trial at `nowSeconds`: Stripe's, while a
 * subscription governs (a paid one ends the organization's own trial early);
 * else its own, while it runs.
 */
export function onTrial(organization: OrganizationRecord, nowSeconds: number): boolean {
  return subscriptionGoverns(organization.status)
    ? organization.status === 'trialing'
    : organization.trialEndsAt !== null && organization.trialEndsAt > isoAt(nowSeconds);
}

/**
 * When the trial the organization is on ends: the subscription's (its period
 * end, which on Stripe's trial is `trial_end`) while one governs, else its own;
 * null when it is on none.
 */
function trialEnd(organization: OrganizationRecord, nowSeconds: number): string | null {
  if (!onTrial(organization, nowSeconds)) {
    return null;
  }
  return subscriptionGoverns(organization.status)
    ? organization.periodEnd
    : organization.trialEndsAt;
}

/** Whether the organization's seats are paid for by a subscription: one that has not lapsed or ended. */
export function paysForSeats(organization: OrganizationRecord): boolean {
  return (
    organization.paidSeats !== null &&
    organization.status !== null &&
    PAYING.has(organization.status)
  );
}

/**
 * The most seats of a kind the tier allows (its trial cap on a trial; 0
 * field seats on a tier without them); null for no cap: no tier, or a paid
 * plan's staff seats.
 */
export function seatMax(
  organization: OrganizationRecord,
  tiers: TierConfig | null,
  nowSeconds: number,
  kind: SeatKind = 'staff',
): number | null {
  const limits = limitsOf(organization, tiers);
  if (limits === null) {
    return null;
  }
  const trial = onTrial(organization, nowSeconds);
  if (kind === 'field') {
    return trial ? limits.fieldTrialSeats : limits.fieldSeats;
  }
  return trial ? limits.trialSeats : limits.seats;
}

/** The seats of a kind the subscription pays for (a field item it lacks pays for none). */
function paidOf(organization: OrganizationRecord, kind: SeatKind): number {
  return (kind === 'staff' ? organization.paidSeats : organization.paidFieldSeats) ?? 0;
}

/**
 * The seats of a kind the organization may fill now: the subscription's paid
 * seats of that kind (never past the tier's cap, where it has one), or the
 * tier's cap without one; null for no cap — the installation's own
 * organization, or a paid plan's staff seats with no subscription paying for
 * them (a plan the operator set).
 */
export function seatCap(
  organization: OrganizationRecord,
  tiers: TierConfig | null,
  nowSeconds: number,
  kind: SeatKind = 'staff',
): number | null {
  const max = seatMax(organization, tiers, nowSeconds, kind);
  if (limitsOf(organization, tiers) === null || !paysForSeats(organization)) {
    return max;
  }
  const paid = paidOf(organization, kind);
  return max === null ? paid : Math.min(paid, max);
}

/** The features of PLAN_FEATURES the organization's tier includes (all of them without a tier). */
export function featuresOf(
  organization: OrganizationRecord,
  tiers: TierConfig | null,
): readonly PlanFeature[] {
  return limitsOf(organization, tiers)?.features ?? PLAN_FEATURES;
}

/** Whether the organization's reports and share links carry the "Made with" footer (the Free plan). */
export function carriesMadeWithFooter(
  organization: OrganizationRecord,
  tiers: TierConfig | null,
): boolean {
  return limitsOf(organization, tiers)?.madeWithFooter ?? false;
}

/** How long the organization's recycle bin keeps a deletion, in days. */
export function recycleBinDays(organization: OrganizationRecord, tiers: TierConfig | null): number {
  return limitsOf(organization, tiers)?.recycleBinDays ?? RECYCLE_BIN_RETENTION_DAYS;
}

/** How long an organization's recycle bin keeps a deletion: what the bin and the cron purge by. */
export async function organizationRetentionDays(
  db: D1Database,
  organizationId: string,
  tiers: TierConfig | null,
): Promise<number> {
  const organization = await getOrganization(db, organizationId);
  return organization === null ? RECYCLE_BIN_RETENTION_DAYS : recycleBinDays(organization, tiers);
}

/**
 * The organization's photo and file storage in bytes: the tier's gigabytes for
 * each staff seat it may fill, pooled — the seats paid for, or the trial's;
 * with no cap to fill (a paid plan the operator set, with no subscription),
 * each of the `staffInUse` it has, one at least — or its gigabytes flat (the
 * Free plan); null for none.
 */
function storageCap(
  organization: OrganizationRecord,
  tiers: TierConfig | null,
  nowSeconds: number,
  staffInUse: number,
): number | null {
  const limits = limitsOf(organization, tiers);
  if (limits === null) {
    return null;
  }
  const { gb, perSeat } = limits.storage;
  const seats = seatCap(organization, tiers, nowSeconds) ?? Math.max(staffInUse, 1);
  return gb * BYTES_PER_GIBIBYTE * (perSeat ? seats : 1);
}

/**
 * Seats of a kind in use: staff members (not portal sign-ins or field
 * seats) and open staff invitations, or field members and open field
 * invitations.
 */
export async function seatsUsed(
  db: D1Database,
  organizationId: string,
  nowSeconds: number,
  kind: SeatKind = 'staff',
): Promise<number> {
  const [members, invited] = await Promise.all([
    countMembers(db, organizationId, kind),
    countOpenInvitations(db, organizationId, nowSeconds, kind),
  ]);
  return members + invited;
}

/** "Pro trial" or "Pro plan": how a refusal names the organization's plan. */
function planName(organization: OrganizationRecord, nowSeconds: number): string {
  const tier = organization.tier === null ? '' : PLAN_TIER_LABELS[organization.tier];
  return onTrial(organization, nowSeconds) ? `${tier} trial` : `${tier} plan`;
}

/** "1 staff seat", "5 field seats". */
function seatCount(count: number, kind: SeatKind): string {
  return `${String(count)} ${kind} ${count === 1 ? 'seat' : 'seats'}`;
}

/** What each kind of seat adds to a refusal: who takes no seat at all, or how field seats are billed. */
const SEAT_AFTERWORD: Readonly<Record<SeatKind, string>> = {
  staff: 'client portal sign-ins do not take a seat.',
  field: 'field seats are counted and billed apart from staff seats.',
};

/** What a seat beyond the paid ones needs: nothing, or buying up to `quantity` paid seats of its kind. */
export type SeatCheck =
  | { readonly kind: 'free' }
  | { readonly kind: 'purchase'; readonly seat: SeatKind; readonly quantity: number };

/**
 * Whether `adding` more seats of a kind fit: free within the seats the
 * organization may fill, a purchase when a subscription pays for fewer than the
 * tier allows (always, for a paid plan's staff seats, which have no cap), and
 * otherwise 402 `seat_limit`. `held` is a seat the change already counts (an
 * invitation being accepted).
 */
export async function seatCheck(
  db: D1Database,
  organization: OrganizationRecord,
  tiers: TierConfig | null,
  nowSeconds: number,
  adding: number,
  held = 0,
  seat: SeatKind = 'staff',
): Promise<SeatCheck> {
  const cap = seatCap(organization, tiers, nowSeconds, seat);
  if (cap === null || adding === 0) {
    return { kind: 'free' };
  }
  const wanted = (await seatsUsed(db, organization.id, nowSeconds, seat)) - held + adding;
  if (wanted <= cap) {
    return { kind: 'free' };
  }
  const max = seatMax(organization, tiers, nowSeconds, seat);
  const paying = paysForSeats(organization);
  if (paying && (max === null || wanted <= max)) {
    return { kind: 'purchase', seat, quantity: wanted };
  }
  const plan = planName(organization, nowSeconds);
  const subscribe =
    organization.tier === FREE_PLAN_TIER ? ', or subscribe in Settings → Billing' : '';
  throw new AppError(
    HTTP_STATUS.PAYMENT_REQUIRED,
    API_ERROR.SEAT_LIMIT,
    paying
      ? `The ${plan} has at most ${seatCount(max ?? cap, seat)}, and every one is taken. Move to a larger plan in Settings → Billing, or remove someone first; ${SEAT_AFTERWORD[seat]}`
      : `The ${plan} has ${seatCount(cap, seat)}, and every one is taken by a member or an open invitation. Remove someone or revoke an invitation first${subscribe}; ${SEAT_AFTERWORD[seat]}`,
  );
}

/**
 * 402 `seat_limit` when `adding` more seats of a kind would pass the cap, for
 * the person who takes the seat rather than the manager who could buy it: an
 * invitation being accepted. A manager is shown the price of one more instead
 * (worker/routes/billing.ts `takeSeat`).
 */
export async function assertSeatAvailable(
  db: D1Database,
  organization: OrganizationRecord,
  tiers: TierConfig | null,
  nowSeconds: number,
  adding: number,
  held = 0,
  seat: SeatKind = 'staff',
): Promise<void> {
  const check = await seatCheck(db, organization, tiers, nowSeconds, adding, held, seat);
  if (check.kind === 'purchase') {
    throw new AppError(
      HTTP_STATUS.PAYMENT_REQUIRED,
      API_ERROR.SEAT_LIMIT,
      `Every ${seat} seat the subscription pays for is taken. Ask an owner or admin to add one in Settings → Accounts; ${SEAT_AFTERWORD[seat]}`,
    );
  }
}

/** The kind of seat a role takes, or null for a client's portal sign-in, which takes none. */
export function seatKindOf(role: Role): SeatKind | null {
  if (isPortalAccount(role)) {
    return null;
  }
  return isFieldAccount(role) ? 'field' : 'staff';
}

/** The tier that first includes a feature, or null when no tier does. */
function tierWith(tiers: TierConfig, feature: PlanFeature): PlanTier | null {
  return PLAN_TIERS.find((candidate) => tiers[candidate].features.includes(feature)) ?? null;
}

/**
 * 402 `tier_required` when the organization's tier lacks a feature, naming the
 * tier that has it in the message and in `tier` (null when none does).
 */
export function assertFeature(
  organization: OrganizationRecord,
  tiers: TierConfig | null,
  feature: PlanFeature,
): void {
  if (featuresOf(organization, tiers).includes(feature)) {
    return;
  }
  const tier = tierWith(tiersOf(tiers), feature);
  throw new AppError(
    HTTP_STATUS.PAYMENT_REQUIRED,
    API_ERROR.TIER_REQUIRED,
    tier === null
      ? featureTierSentence(feature, tier)
      : `${featureTierSentence(feature, tier)} An owner or admin can change the plan in Settings → Billing.`,
    {},
    { feature, tier },
  );
}

/**
 * 402 `tier_required` when a client's portal sign-in (the `client` role) is
 * being made — by a manager, or by an invitation — on a tier without the
 * client portal, or a field seat on a tier without field seats. A portal
 * sign-in's own requests are held to the same feature by `enforcePlan`.
 */
export function assertRoleIncluded(
  organization: OrganizationRecord,
  tiers: TierConfig | null,
  role: Role,
): void {
  if (isPortalAccount(role)) {
    assertFeature(organization, tiers, 'client_portal');
  }
  if (isFieldAccount(role)) {
    assertFeature(organization, tiers, 'field_seats');
  }
}

/**
 * 402 `tier_required` when the request's organization lacks a feature a body
 * asks for — an import from a competitor's export — read where the route needs
 * it, after the body is parsed.
 */
export async function assertRequestFeature(
  c: Context<AppEnv>,
  feature: PlanFeature,
): Promise<void> {
  assertFeature(await organizationOfRequest(c), c.get('config').tiers, feature);
}

/**
 * Whether the request's organization's plan includes a feature, for a route
 * that does less, rather than refuses, without it: a gallery template's
 * checklist kept in the templates only with `checklist_templates`.
 */
export async function requestIncludes(c: Context<AppEnv>, feature: PlanFeature): Promise<boolean> {
  return featuresOf(await organizationOfRequest(c), c.get('config').tiers).includes(feature);
}

/**
 * 402 `property_limit` when `adding` more properties would pass the plan's
 * cap (the Free plan's three), naming the plan: a new property, or those a
 * restore from the recycle bin brings back. Archived properties count; they
 * are still kept.
 */
export async function assertPropertyAvailable(
  db: D1Database,
  organization: OrganizationRecord,
  tiers: TierConfig | null,
  nowSeconds: number,
  adding = 1,
): Promise<void> {
  const cap = limitsOf(organization, tiers)?.maxProperties ?? null;
  if (cap === null || (await countOrganizationProperties(db, organization.id)) + adding <= cap) {
    return;
  }
  throw new AppError(
    HTTP_STATUS.PAYMENT_REQUIRED,
    API_ERROR.PROPERTY_LIMIT,
    `${limitSentence('properties', cap, planName(organization, nowSeconds))} Subscribe to a paid plan in Settings → Billing for any number, or delete one first; archived properties count, since they are kept.`,
    {},
    { limit: cap },
  );
}

/**
 * 402 `share_link_limit` when one more live share link would pass the plan's
 * cap, naming the plan: a revoked or expired link frees its place.
 */
async function assertShareLinkAvailable(
  db: D1Database,
  organization: OrganizationRecord,
  tiers: TierConfig | null,
  nowSeconds: number,
): Promise<void> {
  const cap = limitsOf(organization, tiers)?.maxShareLinks ?? null;
  if (cap === null || (await countLiveShareLinks(db, organization.id, isoAt(nowSeconds))) < cap) {
    return;
  }
  throw new AppError(
    HTTP_STATUS.PAYMENT_REQUIRED,
    API_ERROR.SHARE_LINK_LIMIT,
    `${limitSentence('shareLinks', cap, planName(organization, nowSeconds))} Revoke one in its property's Share section to make another, or move to a larger plan in Settings → Billing.`,
    {},
    { limit: cap },
  );
}

/** The day of an ISO moment, as the Worker writes days for people (it has no reader's locale). */
function dayOf(iso: string | null): string {
  return iso === null ? 'its end' : iso.slice(0, 'YYYY-MM-DD'.length);
}

/** Why a read-only organization cannot change anything, and the way out. */
function readOnlyMessage(
  organization: OrganizationRecord,
  standingNow: PlanStanding,
  tiers: TierConfig | null,
): string {
  const reading = 'Everything can still be read and exported, and the client portal keeps working.';
  if (standingNow === 'trial_ended') {
    const free = tiersOf(tiers)[FREE_PLAN_TIER].seats;
    return `The trial ended on ${dayOf(organization.trialEndsAt)} with more people than the Free plan’s ${seatCount(free, 'staff')} and no field seats, so this organization is read-only until it subscribes, or until an owner or admin removes people down to that, when it moves to the Free plan. Both are in Settings: Billing to subscribe, Accounts to remove people. ${reading}`;
  }
  if (standingNow === 'cancelled') {
    return `The subscription ended on ${dayOf(organization.endedAt)}, so this organization is read-only; its data is kept until ${dayOf(keptUntil(organization))}. An owner or admin can subscribe again in Settings → Billing. ${reading}`;
  }
  return `Payment is overdue${organization.graceEndsAt === null ? '' : ` and the grace period ended on ${dayOf(organization.graceEndsAt)}`}, so this organization is read-only until the bill is paid. An owner or admin pays it in Settings → Billing. ${reading}`;
}

/** 402 `read_only` when the organization's subscription has lapsed. */
function assertWritable(
  organization: OrganizationRecord,
  tiers: TierConfig | null,
  nowSeconds: number,
): void {
  const standingNow = standing(organization, nowSeconds);
  if (READ_ONLY_STANDINGS.has(standingNow)) {
    throw new AppError(
      HTTP_STATUS.PAYMENT_REQUIRED,
      API_ERROR.READ_ONLY,
      readOnlyMessage(organization, standingNow, tiers),
      {},
      { standing: standingNow },
    );
  }
}

/**
 * An ended trial falls to the Free plan (the packaging's decision): once a
 * trial ends without a subscription, the organization is moved to the Free plan
 * as soon as it fits the Free plan's seats — its staff members and open staff
 * invitations within the Free plan's staff seats, and no field seat — with an
 * audit row saying so. One that does not fit stays read-only (`trial_ended`)
 * until it subscribes or comes down to them. Its records stay whatever the Free
 * plan's other caps: what is over a cap is kept and read, and only adding more
 * is refused. Run where the plan is read for a decision — the guard, GET
 * /api/organization, and the cron — and the organization as it now stands is
 * returned.
 */
export async function settlePlan(
  db: D1Database,
  organization: OrganizationRecord,
  config: Pick<AppConfig, 'tiers' | 'appName'>,
  nowSeconds: number,
): Promise<OrganizationRecord> {
  const { tiers } = config;
  if (tiers === null || standing(organization, nowSeconds) !== 'trial_ended') {
    return organization;
  }
  const [staff, field] = await Promise.all([
    seatsUsed(db, organization.id, nowSeconds, 'staff'),
    seatsUsed(db, organization.id, nowSeconds, 'field'),
  ]);
  if (staff > tiers[FREE_PLAN_TIER].seats || field > 0) {
    return organization;
  }
  if (!(await fallToFree(db, organization.id, FREE_PLAN_TIER, isoAt(nowSeconds)))) {
    return organization;
  }
  await recordAuditEvent(db, {
    organizationId: organization.id,
    action: 'plan_fell_to_free',
    actorId: null,
    actorUsername: config.appName,
    ip: '',
    userAgent: '',
    detail: `The trial ended on ${dayOf(organization.trialEndsAt)}; moved to the Free plan`,
  });
  return { ...organization, tier: FREE_PLAN_TIER };
}

/** Gigabytes, for a refusal: "25 GB". */
function gigabytes(bytes: number): string {
  return `${String(Math.round(bytes / BYTES_PER_GIBIBYTE))} GB`;
}

/**
 * 402 `storage_limit` when an upload would pass the organization's photo and
 * file storage: the body's declared length is counted against what is kept (the
 * route still holds the file to its own, tighter limit).
 */
async function assertStorageAvailable(
  c: Context<AppEnv>,
  organization: OrganizationRecord,
  nowSeconds: number,
): Promise<void> {
  const tiers = c.get('config').tiers;
  // The installation's own organization keeps what it likes, unread.
  if (limitsOf(organization, tiers) === null) {
    return;
  }
  const [used, staff] = await Promise.all([
    storageUsedBytes(c.env.DB, organization.id),
    seatsUsed(c.env.DB, organization.id, nowSeconds),
  ]);
  const cap = storageCap(organization, tiers, nowSeconds, staff);
  if (cap === null) {
    return;
  }
  const declared = Number(c.req.header('Content-Length') ?? '0');
  const incoming = Number.isFinite(declared) && declared > 0 ? declared : 0;
  if (used + incoming > cap) {
    throw new AppError(
      HTTP_STATUS.PAYMENT_REQUIRED,
      API_ERROR.STORAGE_LIMIT,
      `This organization keeps ${gigabytes(used)} of the ${gigabytes(cap)} of photos and files its ${planName(organization, nowSeconds)} gives its seats. Delete what is no longer needed, or add seats or move to a larger plan in Settings → Billing.`,
    );
  }
}

/**
 * The terms the organization is asked to agree to and where it stands with
 * them, or null where there are none for it: none are set here, or it is the
 * installation's own, whose operator would be agreeing with itself.
 */
export function termsOf(
  organization: OrganizationRecord,
  terms: TermsConfig | null,
): OrganizationTerms | null {
  if (terms === null || organization.tier === null) {
    return null;
  }
  return {
    ...terms,
    state: termsStateOf(organization.termsVersion, terms.version),
    acceptedVersion: organization.termsVersion,
    acceptedAt: organization.termsAcceptedAt,
  };
}

/** 403 `terms_required` while nobody has agreed to the terms for the organization. */
function assertTermsAccepted(organization: OrganizationRecord, terms: TermsConfig | null): void {
  if (termsOf(organization, terms)?.state === 'needed') {
    throw new AppError(
      HTTP_STATUS.FORBIDDEN,
      API_ERROR.TERMS_REQUIRED,
      'Nothing can be changed here until an owner or admin agrees to the terms of service for this organization. Everything can still be read.',
    );
  }
}

/** The session's organization, which requireSession has already placed the request in. */
async function organizationOfRequest(c: Context<AppEnv>): Promise<OrganizationRecord> {
  const organization = await getOrganization(c.env.DB, c.get('organizationId'));
  if (organization === null) {
    throw new Error(`The request's organization ${c.get('organizationId')} is gone`);
  }
  return organization;
}

/**
 * The plan guard, after the session and the portal's boundary and before the
 * idempotency store (so a refusal is never kept as a key's reply). A read that
 * opens no feature, with the session cookie of a staff account, passes without
 * reading the organization; everything else is held to the plan, and a write
 * first to the terms.
 */
export const enforcePlan: MiddlewareHandler<AppEnv> = async (c, next) => {
  const method = c.req.method;
  const path = c.req.path;
  const writes = !READS.has(method);
  const feature = featureOfRoute(method, path);
  const token = c.get('apiToken') !== null;
  const portal = isPortalAccount(c.get('user').role) && !OWN_ACCOUNT.test(path);
  if (!writes && feature === null && !token && !portal) {
    await next();
    return;
  }
  const now = nowSeconds();
  const config = c.get('config');
  const organization = await settlePlan(c.env.DB, await organizationOfRequest(c), config, now);
  if (organization.tier === null) {
    await next();
    return;
  }
  if (writes && !portal && !OWN_ACCOUNT.test(path) && !opens(OPEN_BEFORE_TERMS, method, path)) {
    assertTermsAccepted(organization, config.terms);
  }
  const tiers = config.tiers;
  if (token) {
    assertFeature(organization, tiers, 'api_tokens');
  }
  if (portal) {
    assertFeature(organization, tiers, 'client_portal');
  }
  if (feature !== null) {
    assertFeature(organization, tiers, feature);
  }
  const open = portal || OWN_ACCOUNT.test(path) || opens(OPEN_WHEN_READ_ONLY, method, path);
  if (writes && !open) {
    assertWritable(organization, tiers, now);
  }
  if (method === 'POST' && PROPERTY_ROUTES.some((route) => route.test(path))) {
    await assertPropertyAvailable(c.env.DB, organization, tiers, now);
  }
  if (method === 'POST' && SHARE_LINK_ROUTES.some((route) => route.test(path))) {
    await assertShareLinkAvailable(c.env.DB, organization, tiers, now);
  }
  if (writes && STORAGE_ROUTES.some((route) => route.test(path))) {
    await assertStorageAvailable(c, organization, now);
  }
  await next();
};

/** For each feature the organization's tier lacks, the tier that first has it. */
function availableIn(
  organization: OrganizationRecord,
  tiers: TierConfig | null,
): Partial<Record<PlanFeature, PlanTier>> {
  const included = featuresOf(organization, tiers);
  const named: Partial<Record<PlanFeature, PlanTier>> = {};
  for (const feature of PLAN_FEATURES.filter((candidate) => !included.includes(candidate))) {
    const tier = tierWith(tiersOf(tiers), feature);
    if (tier !== null) {
      named[feature] = tier;
    }
  }
  return named;
}

/**
 * When the trial would end if extended now: the organization's sign-up plus
 * PLAN_POLICY.trialExtensionDays, once, for an organization that had a trial
 * and has never subscribed, while that is later than both now and the trial's
 * present end. Null when it cannot be extended: no tier, no policy, never on a
 * trial (Free from sign-up), extended already, a subscription ever made, or the
 * extension's end gone by.
 */
export function trialExtendsTo(
  organization: OrganizationRecord,
  policy: PlanPolicy | null,
  nowSeconds: number,
): string | null {
  if (
    organization.tier === null ||
    policy === null ||
    organization.trialEndsAt === null ||
    organization.trialExtendedAt !== null ||
    organization.stripeSubscriptionId !== null
  ) {
    return null;
  }
  const signedUp = Math.floor(Date.parse(organization.createdAt) / MILLISECONDS_PER_SECOND);
  const end = isoAt(signedUp + policy.trialExtensionDays * SECONDS_PER_DAY);
  return end > organization.trialEndsAt && end > isoAt(nowSeconds) ? end : null;
}

/**
 * Whether the organization is among the founding subscribers, whose price is
 * kept while subscribed: once the subscription has ended there is no price to
 * keep, so nothing is said of one.
 */
function founding(organization: OrganizationRecord, policy: PlanPolicy | null): boolean {
  return (
    policy !== null &&
    subscriptionGoverns(organization.status) &&
    organization.subscriberNumber !== null &&
    organization.subscriberNumber <= policy.foundingOrganizations
  );
}

/** A count of what the organization holds against the tier's cap on it (null for none). */
function held(used: number, cap: number | null | undefined): { used: number; cap: number | null } {
  return { used, cap: cap ?? null };
}

/** The organization as GET /api/organization answers it. */
export async function organizationView(
  db: D1Database,
  organization: OrganizationRecord,
  config: Pick<AppConfig, 'tiers' | 'policy' | 'terms'> & {
    readonly billing: BillingConfig | null;
  },
  nowSeconds: number,
): Promise<Organization> {
  const { tiers, policy, terms, billing } = config;
  const tiered = organization.tier !== null;
  const limits = limitsOf(organization, tiers);
  // The billing block speaks of the subscription that governs now: one that
  // ended or never began has no interval, paid seats, or period to show, though
  // the columns keep its last values; and how long data is kept is said only
  // while the organization stands canceled.
  const governs = subscriptionGoverns(organization.status);
  const paying = paysForSeats(organization);
  const standingNow = standing(organization, nowSeconds);
  const [staff, field, properties, shareLinks, storageUsed] = await Promise.all([
    seatsUsed(db, organization.id, nowSeconds, 'staff'),
    seatsUsed(db, organization.id, nowSeconds, 'field'),
    countOrganizationProperties(db, organization.id),
    countLiveShareLinks(db, organization.id, isoAt(nowSeconds)),
    storageUsedBytes(db, organization.id),
  ]);
  return {
    id: organization.id,
    name: organization.name,
    tier: organization.tier,
    trialEndsAt: trialEnd(organization, nowSeconds),
    seats: {
      used: staff,
      cap: seatCap(organization, tiers, nowSeconds),
      max: seatMax(organization, tiers, nowSeconds),
      field: {
        used: field,
        cap: seatCap(organization, tiers, nowSeconds, 'field'),
        max: seatMax(organization, tiers, nowSeconds, 'field'),
      },
    },
    features: [...featuresOf(organization, tiers)],
    availableIn: availableIn(organization, tiers),
    limits: {
      storageBytes: storageCap(organization, tiers, nowSeconds, staff),
      storageUsedBytes: storageUsed,
      recycleBinDays: recycleBinDays(organization, tiers),
      properties: held(properties, limits?.maxProperties),
      shareLinks: held(shareLinks, limits?.maxShareLinks),
    },
    madeWithFooter: limits?.madeWithFooter ?? false,
    billing: {
      available: billing !== null,
      standing: standingNow,
      status: organization.status,
      interval: governs ? organization.interval : null,
      paidSeats: paying ? organization.paidSeats : null,
      paidFieldSeats: paying ? paidOf(organization, 'field') : null,
      periodEnd: governs ? organization.periodEnd : null,
      cancelAtPeriodEnd: governs && organization.cancelAtPeriodEnd,
      graceEndsAt: organization.graceEndsAt,
      keptUntil: standingNow === 'cancelled' ? keptUntil(organization) : null,
      offers: billing === null || !tiered ? [] : offersOf(billing.prices),
      portal: billing !== null && organization.stripeCustomerId !== null,
      subscriberNumber: organization.subscriberNumber,
      founding: founding(organization, policy),
      trialExtendsTo: trialExtendsTo(organization, policy, nowSeconds),
    },
    terms: termsOf(organization, terms),
    trustProviderMfa: organization.trustProviderMfa,
    locale: organization.locale,
    currency: organization.currency,
  };
}

/**
 * Enforce read-only standing and storage quota for an anonymous guest pass
 * upload, where `enforcePlan` does not run because `/share/*` sits outside the
 * `/api/*` session middleware.
 */
export async function assertOrganizationAcceptsUpload(
  db: D1Database,
  organizationId: string,
  tiers: TierConfig | null,
  extraBytes: number,
  atSeconds: number = nowSeconds(),
): Promise<void> {
  const organization = await getOrganization(db, organizationId);
  if (organization === null) {
    return;
  }
  assertWritable(organization, tiers, atSeconds);
  if (extraBytes <= 0) {
    return;
  }
  const [used, staff] = await Promise.all([
    storageUsedBytes(db, organization.id),
    seatsUsed(db, organization.id, atSeconds),
  ]);
  const cap = storageCap(organization, tiers, atSeconds, staff);
  if (cap !== null && used + extraBytes > cap) {
    throw new AppError(
      HTTP_STATUS.PAYMENT_REQUIRED,
      API_ERROR.STORAGE_LIMIT,
      'This property’s organization has reached its storage limit.',
    );
  }
}
