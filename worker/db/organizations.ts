// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { DEFAULT_ORGANIZATION_ID, ORGANIZATION_SLUG_MAX_LENGTH } from '../../shared/constants.ts';
import {
  type AppLocale,
  DEFAULT_CURRENCY,
  DEFAULT_LOCALE,
  normalizeLocale,
} from '../../shared/i18n/core.ts';
import { DEFAULT_ID_PREFIXES } from '../../shared/naming.ts';
import { builtInTemplateStatements } from './checklist-templates.ts';
import { newId } from './ids.ts';
import { scopedPrepare } from './scope.ts';
import { selectAll, selectOne } from './sql.ts';
import { nowIso } from './time.ts';
import type {
  BillingInterval,
  PlanTier,
  SubscriptionStatus,
} from '../../shared/schemas/organization.ts';
import type { SubscriptionState } from '../billing/state.ts';

// Organizations (migration 0106): the tenant every row belongs to. An
// organization is made together with the two per-organization settings rows of
// 0107 — its naming scheme and its report settings — because the short-ID
// triggers read the scheme of the organization a node belongs to and the
// reports read its settings: an organization without either could not add a
// client or print a report. A new one also gets the three built-in checklist
// procedures (worker/db/checklist-templates.ts) as its own rows. The default
// organization's rows come from 0107's copy of the installation's; every later
// one starts from the defaults.
//
// The plan columns (0109, 0111): the tier, when the trial ends and when it was
// extended, and whether the organization trusts a provider's own second factor.
// The default organization has no tier: it is the installation's own, with no
// seat cap and every feature, as `main` is. The two plan changes a member's
// request makes — extending the trial, and an ended trial falling to the Free
// plan — are `extendTrial` and `fallToFree` below, each a single conditional
// UPDATE that changes nothing once a subscription exists.
//
// The subscription columns (0110) are written here only by the statements
// the Stripe webhook and the nightly reconciliation batch
// (worker/routes/billing.ts): `subscriptionStatement` and
// `checkoutLinkStatement`. Nothing a member sends reaches them.

export interface OrganizationRecord extends SubscriptionState {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
  /** Null for the installation's own organization. */
  readonly tier: PlanTier | null;
  readonly trialEndsAt: string | null;
  /** When an owner or admin extended the trial (once, before subscribing), or null. */
  readonly trialExtendedAt: string | null;
  /** The organization's place among those that have subscribed, from its first paid-up subscription. */
  readonly subscriberNumber: number | null;
  /** The version of the service's terms it agreed to last, and when (0143); null for none. */
  readonly termsVersion: string | null;
  readonly termsAcceptedAt: string | null;
  /** The renewal day its managers were last reminded of (0143), YYYY-MM-DD; null for none. */
  readonly renewalRemindedFor: string | null;
  /** Where the app was open when a manager last went to Stripe from it, for a mailed link; '' for nowhere yet. */
  readonly billingOrigin: string;
  readonly trustProviderMfa: boolean;
  /** Default locale for the organization's interface, emails, and reports (0112). */
  readonly locale: AppLocale;
  /** ISO-4217 3-letter currency code for recorded costs (0112). */
  readonly currency: string;
  /** The Unix second of the newest Stripe event or reconciliation the subscription columns hold. */
  readonly billingSyncedAt: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

interface OrganizationRow {
  id: string;
  name: string;
  slug: string;
  plan_tier: PlanTier | null;
  trial_ends_at: string | null;
  trial_extended_at: string | null;
  subscriber_number: number | null;
  terms_version: string | null;
  terms_accepted_at: string | null;
  renewal_reminded_for: string | null;
  billing_origin: string;
  trust_provider_mfa: number;
  locale: string;
  currency: string;
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  subscription_status: SubscriptionStatus | null;
  subscription_interval: BillingInterval | null;
  paid_seats: number | null;
  paid_field_seats: number | null;
  current_period_end: string | null;
  cancel_at_period_end: number;
  grace_ends_at: string | null;
  subscription_ended_at: string | null;
  billing_synced_at: number;
  created_at: string;
  updated_at: string;
}

const COLUMNS =
  'id, name, slug, plan_tier, trial_ends_at, trust_provider_mfa, locale, currency, created_at, updated_at';
const BILLING_COLUMNS =
  'stripe_customer_id, stripe_subscription_id, subscription_status, subscription_interval, paid_seats, paid_field_seats, current_period_end, cancel_at_period_end, grace_ends_at, subscription_ended_at, billing_synced_at, trial_extended_at, subscriber_number';
const TERMS_COLUMNS = 'terms_version, terms_accepted_at, renewal_reminded_for, billing_origin';
const SELECTED = `${COLUMNS}, ${BILLING_COLUMNS}, ${TERMS_COLUMNS}`;

function storedOrgLocale(raw: string): AppLocale {
  const matched = normalizeLocale(raw, { allowPseudo: false });
  return matched === null || matched === 'en-XA' ? DEFAULT_LOCALE : matched;
}

function toOrganization(row: OrganizationRow): OrganizationRecord {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    tier: row.plan_tier,
    trialEndsAt: row.trial_ends_at,
    trialExtendedAt: row.trial_extended_at,
    subscriberNumber: row.subscriber_number,
    termsVersion: row.terms_version,
    termsAcceptedAt: row.terms_accepted_at,
    renewalRemindedFor: row.renewal_reminded_for,
    billingOrigin: row.billing_origin,
    trustProviderMfa: row.trust_provider_mfa === 1,
    locale: storedOrgLocale(row.locale),
    currency: row.currency || DEFAULT_CURRENCY,
    stripeCustomerId: row.stripe_customer_id,
    stripeSubscriptionId: row.stripe_subscription_id,
    status: row.subscription_status,
    interval: row.subscription_interval,
    paidSeats: row.paid_seats,
    paidFieldSeats: row.paid_field_seats,
    periodEnd: row.current_period_end,
    cancelAtPeriodEnd: row.cancel_at_period_end === 1,
    graceEndsAt: row.grace_ends_at,
    endedAt: row.subscription_ended_at,
    billingSyncedAt: row.billing_synced_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function getOrganization(
  db: D1Database,
  id: string,
): Promise<OrganizationRecord | null> {
  const row = await selectOne<OrganizationRow>(
    db.prepare(`SELECT ${SELECTED} FROM organizations WHERE id = ?1`).bind(id),
  );
  return row === null ? null : toOrganization(row);
}

/**
 * The organization a Stripe object is for: the one holding its subscription,
 * else the one holding its customer. Null when neither is anyone's yet.
 */
export async function organizationOfStripe(
  db: D1Database,
  subscriptionId: string | null,
  customerId: string | null,
): Promise<OrganizationRecord | null> {
  const row = await selectOne<OrganizationRow>(
    db
      .prepare(
        `SELECT ${SELECTED} FROM organizations
         WHERE (?1 IS NOT NULL AND stripe_subscription_id = ?1)
            OR (?2 IS NOT NULL AND stripe_customer_id = ?2)
         ORDER BY stripe_subscription_id IS NOT ?1 LIMIT 1`,
      )
      .bind(subscriptionId, customerId),
  );
  return row === null ? null : toOrganization(row);
}

/**
 * The statement that writes a subscription's state onto its organization,
 * stamped with the Unix second of the event or reading it came from. It writes
 * only while the stamp is not older than the one the row holds, so an event
 * Stripe delivers late never rolls back a newer one, whatever the order two
 * deliveries are handled in. The first time the state is paid up (`active`),
 * the organization is given the next subscriber number, in the same statement,
 * so two organizations paying at once never share one; it is never changed
 * after.
 */
export function subscriptionStatement(
  db: D1Database,
  organizationId: string,
  state: SubscriptionState,
  syncedAt: number,
): D1PreparedStatement {
  return db
    .prepare(
      `UPDATE organizations SET stripe_customer_id = ?2, stripe_subscription_id = ?3,
         subscription_status = ?4, plan_tier = ?5, subscription_interval = ?6, paid_seats = ?7,
         current_period_end = ?8, cancel_at_period_end = ?9, grace_ends_at = ?10,
         subscription_ended_at = ?11, billing_synced_at = ?12, updated_at = ?13,
         paid_field_seats = ?14,
         subscriber_number = CASE
           WHEN subscriber_number IS NULL AND ?4 = 'active'
             THEN (SELECT coalesce(max(subscriber_number), 0) + 1 FROM organizations)
           ELSE subscriber_number END
       WHERE id = ?1 AND billing_synced_at <= ?12`,
    )
    .bind(
      organizationId,
      state.stripeCustomerId,
      state.stripeSubscriptionId,
      state.status,
      state.tier,
      state.interval,
      state.paidSeats,
      state.periodEnd,
      state.cancelAtPeriodEnd ? 1 : 0,
      state.graceEndsAt,
      state.endedAt,
      syncedAt,
      nowIso(),
      state.paidFieldSeats,
    );
}

/**
 * The statement that files a completed Checkout's customer and subscription
 * under the organization that started it; its status follows in the
 * subscription's own events. A customer is never moved from one organization to
 * another, so an organization that has one keeps it.
 */
export function checkoutLinkStatement(
  db: D1Database,
  organizationId: string,
  customerId: string,
  subscriptionId: string | null,
): D1PreparedStatement {
  return db
    .prepare(
      `UPDATE organizations SET stripe_customer_id = ?2,
         stripe_subscription_id = coalesce(?3, stripe_subscription_id), updated_at = ?4
       WHERE id = ?1 AND (stripe_customer_id IS NULL OR stripe_customer_id = ?2)`,
    )
    .bind(organizationId, customerId, subscriptionId, nowIso());
}

/**
 * The photo and file bytes an organization keeps, which a plan caps per seat:
 * every photo and file under its clients, archived ones too, since their bytes
 * are still in the bucket.
 */
export async function storageUsedBytes(db: D1Database, organizationId: string): Promise<number> {
  const prepare = scopedPrepare(db, { organizationId, clientId: null });
  const row = await selectOne<{ bytes: number }>(
    prepare(
      `SELECT (SELECT coalesce(sum(size_bytes), 0) FROM photos)
         + (SELECT coalesce(sum(size_bytes), 0) FROM attachments)
         + (SELECT coalesce(sum(size_bytes), 0) FROM property_snapshots) AS bytes`,
    ),
  );
  return row?.bytes ?? 0;
}

/** Every organization's id, oldest first: what the scheduled jobs run over, one at a time. */
export async function listOrganizationIds(db: D1Database): Promise<string[]> {
  const rows = await selectAll<{ id: string }>(
    db.prepare('SELECT id FROM organizations ORDER BY created_at, id'),
  );
  return rows.map((row) => row.id);
}

/** Whether the installation holds any organization besides its own. */
export async function hasTenants(db: D1Database): Promise<boolean> {
  const row = await selectOne<{ id: string }>(
    db.prepare('SELECT id FROM organizations WHERE id <> ? LIMIT 1').bind(DEFAULT_ORGANIZATION_ID),
  );
  return row !== null;
}

/** What a slug may hold; everything else becomes a dash. */
const NOT_SLUG = /[^a-z0-9]+/gu;
const EDGE_DASHES = /^-+|-+$/gu;
/** The slug a name with nothing usable in it starts from. */
const FALLBACK_SLUG = 'organization';
/** The random tail a slug gets when its name's is taken. */
const SLUG_SUFFIX_LENGTH = 8;

/**
 * A slug nobody has, made from a name ("Harbor IT" → `harbor-it`), with a
 * random tail when it is taken: a slug is only an address-safe handle, so a
 * second "Harbor IT" is as welcome as the first.
 */
export async function availableSlug(db: D1Database, name: string): Promise<string> {
  const cleaned = name
    .toLowerCase()
    .replaceAll(NOT_SLUG, '-')
    .replaceAll(EDGE_DASHES, '')
    .slice(0, ORGANIZATION_SLUG_MAX_LENGTH - SLUG_SUFFIX_LENGTH - 1)
    .replaceAll(EDGE_DASHES, '');
  const base = cleaned === '' ? FALLBACK_SLUG : cleaned;
  const taken = await selectOne(
    db.prepare('SELECT 1 FROM organizations WHERE slug = ?1').bind(base),
  );
  return taken === null ? base : `${base}-${crypto.randomUUID().slice(0, SLUG_SUFFIX_LENGTH)}`;
}

export interface NewOrganization {
  readonly name: string;
  /** Lower-case letters, digits, and dashes; unique across the installation. */
  readonly slug: string;
  /** The tier it starts on; absent for an organization of the installation's own (no tier). */
  readonly tier?: PlanTier;
  /** When its trial ends, for one that starts on a trial. */
  readonly trialEndsAt?: string;
}

/**
 * A new organization with the default naming scheme, blank report settings, and
 * the built-in checklist procedures, in one batch.
 */
export async function createOrganization(
  db: D1Database,
  input: NewOrganization,
): Promise<OrganizationRecord> {
  const id = newId();
  const at = nowIso();
  await db.batch([
    db
      .prepare(
        `INSERT INTO organizations (${COLUMNS}) VALUES (?1, ?2, ?3, ?4, ?5, 0, ?6, ?7, ?8, ?8)`,
      )
      .bind(
        id,
        input.name,
        input.slug,
        input.tier ?? null,
        input.trialEndsAt ?? null,
        DEFAULT_LOCALE,
        DEFAULT_CURRENCY,
        at,
      ),
    db
      .prepare(
        'INSERT INTO organization_naming (organization_id, prefixes, created_at, updated_at) VALUES (?1, ?2, ?3, ?3)',
      )
      .bind(id, JSON.stringify(DEFAULT_ID_PREFIXES), at),
    db
      .prepare(
        'INSERT INTO organization_report_settings (organization_id, created_at, updated_at) VALUES (?1, ?2, ?2)',
      )
      .bind(id, at),
    ...builtInTemplateStatements(db, id, at),
  ]);
  const created = await getOrganization(db, id);
  if (created === null) {
    throw new Error('organization vanished after insert');
  }
  return created;
}

/**
 * Take away an organization made a moment ago whose owner could not be made (a
 * sign-up that lost the race for its address): the procedures it was seeded
 * with, then the organization, whose naming and report settings go with it.
 * Nothing else can hang off it yet.
 */
export async function discardOrganization(db: D1Database, id: string): Promise<void> {
  await db.batch([
    db.prepare('DELETE FROM checklist_templates WHERE organization_id = ?1').bind(id),
    db.prepare('DELETE FROM organizations WHERE id = ?1').bind(id),
  ]);
}

/**
 * An ended trial falls to the Free plan: the tier becomes Free once the trial
 * is over and no subscription ever began — none, or a Checkout that never
 * completed. The caller has checked the organization fits the Free plan's
 * seats. False when nothing changed: it is already Free, its trial still runs,
 * or a subscription exists (a canceled one keeps its own rule, read-only while
 * its data is kept).
 */
export async function fallToFree(
  db: D1Database,
  id: string,
  freeTier: PlanTier,
  now: string,
): Promise<boolean> {
  const result = await db
    .prepare(
      `UPDATE organizations SET plan_tier = ?2, updated_at = ?3
       WHERE id = ?1 AND plan_tier IS NOT NULL AND plan_tier <> ?2
         AND trial_ends_at IS NOT NULL AND trial_ends_at <= ?3
         AND (subscription_status IS NULL OR subscription_status IN ('incomplete', 'incomplete_expired'))`,
    )
    .bind(id, freeTier, now)
    .run();
  return result.meta.changes > 0;
}

/**
 * The trial's one extension: the organization goes back to the trial's tier
 * with its trial running to `endsAt`. Only once, and only before it has ever
 * had a subscription; false when either is not so.
 */
export async function extendTrial(
  db: D1Database,
  id: string,
  tier: PlanTier,
  endsAt: string,
  now: string,
): Promise<boolean> {
  const result = await db
    .prepare(
      `UPDATE organizations SET plan_tier = ?2, trial_ends_at = ?3, trial_extended_at = ?4,
         updated_at = ?4
       WHERE id = ?1 AND plan_tier IS NOT NULL AND trial_extended_at IS NULL
         AND stripe_subscription_id IS NULL`,
    )
    .bind(id, tier, endsAt, now)
    .run();
  return result.meta.changes > 0;
}

/**
 * Record that the organization agreed to a version of the service's terms
 * (0143). Only a later version than the one it holds is written, so two people
 * agreeing at once leave one moment, the first; false when nothing was.
 */
export async function acceptTerms(
  db: D1Database,
  id: string,
  version: string,
  at: string,
): Promise<boolean> {
  const result = await db
    .prepare(
      `UPDATE organizations SET terms_version = ?2, terms_accepted_at = ?3, updated_at = ?3
       WHERE id = ?1 AND plan_tier IS NOT NULL AND (terms_version IS NULL OR terms_version < ?2)`,
    )
    .bind(id, version, at)
    .run();
  return result.meta.changes > 0;
}

/** Record the renewal day the managers have just been reminded of, so no later night does it again. */
export async function setRenewalReminded(db: D1Database, id: string, day: string): Promise<void> {
  await db
    .prepare('UPDATE organizations SET renewal_reminded_for = ?2, updated_at = ?3 WHERE id = ?1')
    .bind(id, day, nowIso())
    .run();
}

/** Keep where the app is open, for the link in a mail that no request asks for. */
export async function setBillingOrigin(db: D1Database, id: string, origin: string): Promise<void> {
  await db
    .prepare('UPDATE organizations SET billing_origin = ?2 WHERE id = ?1 AND billing_origin <> ?2')
    .bind(id, origin)
    .run();
}

/** Turn the organization's trust of a provider's own second factor on or off. */
export async function setTrustProviderMfa(
  db: D1Database,
  id: string,
  trust: boolean,
): Promise<OrganizationRecord | null> {
  await db
    .prepare('UPDATE organizations SET trust_provider_mfa = ?1, updated_at = ?2 WHERE id = ?3')
    .bind(trust ? 1 : 0, nowIso(), id)
    .run();
  return await getOrganization(db, id);
}

/** Update the organization's default locale and/or ISO-4217 currency code (0112). */
export async function setOrganizationPreferences(
  db: D1Database,
  id: string,
  patch: { readonly locale?: AppLocale | undefined; readonly currency?: string | undefined },
): Promise<OrganizationRecord | null> {
  const current = await getOrganization(db, id);
  if (current === null) {
    return null;
  }
  await db
    .prepare('UPDATE organizations SET locale = ?1, currency = ?2, updated_at = ?3 WHERE id = ?4')
    .bind(patch.locale ?? current.locale, patch.currency ?? current.currency, nowIso(), id)
    .run();
  return await getOrganization(db, id);
}
