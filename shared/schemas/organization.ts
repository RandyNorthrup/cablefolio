// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import {
  BILLING_INTERVALS,
  FREE_TIER,
  ORGANIZATION_DELETION_REASON_MAX_LENGTH,
  ORGANIZATION_NAME_MAX_LENGTH,
  type SIGNUP_PLANS,
  SUPPORT_GRANT_DEFAULT_HOURS,
  SUPPORT_GRANT_MAX_HOURS,
  SUPPORT_GRANT_MIN_HOURS,
  SUPPORT_GRANT_REASON_MAX_LENGTH,
  TRIAL_TIER,
} from '../constants.ts';
import { commonRecord, tCommon } from '../i18n/index.ts';
import { auditEventSchema } from './audit.ts';
import { currencySchema, idSchema, localeSchema, timestampSchema } from './common.ts';
import { organizationTermsSchema } from './terms.ts';
import { roleSchema } from './user.ts';

// An organization as its members see it: its name, the tier it is on and when
// its trial ends, how many staff and field seats it uses of how many it may
// have, its subscription, what its tier includes and allows, whether it has
// agreed to the service's terms (./terms.ts), and its sign-in settings. The
// tiers and what each includes are configuration (the PLAN_TIERS
// Worker var, read by worker/env.ts against `tierConfigSchema`), not code; so
// are the published billing policies (PLAN_POLICY, `planPolicySchema`) and the
// Stripe Prices each paid tier is sold at (STRIPE_PRICES).
// shared/plan-matrix.ts turns the matrix into the words and figures Billing,
// the guide, and the public site show, and holds the checks that keep it a
// ladder.

export const PLAN_TIERS = ['free', 'starter', 'pro', 'business'] as const;
export type PlanTier = (typeof PLAN_TIERS)[number];
export const planTierSchema = z.enum(PLAN_TIERS);
export const PLAN_TIER_LABELS: Readonly<Record<PlanTier, string>> = commonRecord({
  free: 'label.plan_tier.free',
  starter: 'label.plan_tier.starter',
  pro: 'label.plan_tier.pro',
  business: 'label.plan_tier.business',
});
/** The tiers a subscription is sold for: every one but Free, which has no Stripe subscription. */
export const PAID_PLAN_TIERS = [
  'starter',
  'pro',
  'business',
] as const satisfies readonly PlanTier[];
export type PaidPlanTier = (typeof PAID_PLAN_TIERS)[number];
export const paidPlanTierSchema = z.enum(PAID_PLAN_TIERS);
/** The tier a sign-up's trial runs on: the middle paid one, so a team sees what it would buy. */
export const TRIAL_PLAN_TIER: PlanTier = TRIAL_TIER;
/** The tier with no subscription: chosen at sign-up, or fallen to when a trial ends. */
export const FREE_PLAN_TIER = FREE_TIER satisfies PlanTier;

/** What a sign-up starts on: the paid tier's trial, or the Free plan. */
export type SignupPlan = (typeof SIGNUP_PLANS)[number];

/**
 * The features a tier may include, each enforced on the Worker by
 * worker/http/plan.ts: a tier without one is answered 402 `tier_required`
 * naming the tier that has it. What every tier has (the map itself, plans,
 * topology, labels, offline, importing from a spreadsheet) is not listed:
 * nothing refuses it.
 */
export const PLAN_FEATURES = [
  'client_portal',
  'share_links',
  'secret_links',
  'credential_requests',
  'api_tokens',
  'webhooks',
  'mcp_server',
  'competitor_imports',
  'scheduled_backups',
  'field_seats',
  'report_branding',
  'custom_types',
  'checklist_templates',
  'audit_export',
  'exposure_reports',
  'provider_mfa_trust',
  'guest_contributors',
  'audit_snapshots',
] as const;
export type PlanFeature = (typeof PLAN_FEATURES)[number];
export const planFeatureSchema = z.enum(PLAN_FEATURES);
/** Each feature as the subject of "… comes with the Pro plan". */
export const PLAN_FEATURE_LABELS: Readonly<Record<PlanFeature, string>> = commonRecord({
  client_portal: 'label.plan_feature.client_portal',
  share_links: 'label.plan_feature.share_links',
  secret_links: 'label.plan_feature.secret_links',
  credential_requests: 'label.plan_feature.credential_requests',
  api_tokens: 'label.plan_feature.api_tokens',
  webhooks: 'label.plan_feature.webhooks',
  mcp_server: 'label.plan_feature.mcp_server',
  competitor_imports: 'label.plan_feature.competitor_imports',
  scheduled_backups: 'label.plan_feature.scheduled_backups',
  field_seats: 'label.plan_feature.field_seats',
  report_branding: 'label.plan_feature.report_branding',
  custom_types: 'label.plan_feature.custom_types',
  checklist_templates: 'label.plan_feature.checklist_templates',
  audit_export: 'label.plan_feature.audit_export',
  exposure_reports: 'label.plan_feature.exposure_reports',
  provider_mfa_trust: 'label.plan_feature.provider_mfa_trust',
  guest_contributors: 'label.plan_feature.guest_contributors',
  audit_snapshots: 'label.plan_feature.audit_snapshots',
});
/** Each feature as a line of what a plan includes. */
export const INCLUDED_FEATURE_LABELS: Readonly<Record<PlanFeature, string>> = commonRecord({
  client_portal: 'label.included_feature.client_portal',
  share_links: 'label.included_feature.share_links',
  secret_links: 'label.included_feature.secret_links',
  credential_requests: 'label.included_feature.credential_requests',
  api_tokens: 'label.included_feature.api_tokens',
  webhooks: 'label.included_feature.webhooks',
  mcp_server: 'label.included_feature.mcp_server',
  competitor_imports: 'label.included_feature.competitor_imports',
  scheduled_backups: 'label.included_feature.scheduled_backups',
  field_seats: 'label.included_feature.field_seats',
  report_branding: 'label.included_feature.report_branding',
  custom_types: 'label.included_feature.custom_types',
  checklist_templates: 'label.included_feature.checklist_templates',
  audit_export: 'label.included_feature.audit_export',
  exposure_reports: 'label.included_feature.exposure_reports',
  provider_mfa_trust: 'label.included_feature.provider_mfa_trust',
  guest_contributors: 'label.included_feature.guest_contributors',
  audit_snapshots: 'label.included_feature.audit_snapshots',
});

/**
 * The sentence that says which tier a feature comes with — the Worker's 402
 * and the app's note beside a locked action say it in the same words.
 */
export function featureTierSentence(feature: PlanFeature, tier: PlanTier | null): string {
  return tier === null
    ? tCommon('plan.feature.none', { feature: PLAN_FEATURE_LABELS[feature] })
    : tCommon('plan.feature.included', {
        feature: PLAN_FEATURE_LABELS[feature],
        tier: PLAN_TIER_LABELS[tier],
      });
}

/** The volumes a tier may cap: the properties held, and the share links live at once. */
export type PlanLimit = 'properties' | 'shareLinks';

/** "3 properties", "1 live share link": a count with its noun, singular or plural. */
function countOf(count: number, one: string, many: string): string {
  return `${String(count)} ${count === 1 ? one : many}`;
}

/**
 * The sentence that says a cap is reached — the Worker's 402 and the app's
 * note beside the locked action open with the same words. `plan` names the
 * plan ("Free plan").
 */
export function limitSentence(limit: PlanLimit, cap: number, plan: string): string {
  return limit === 'properties'
    ? `The ${plan} holds ${countOf(cap, 'property', 'properties')}, and every one is in use.`
    : `The ${plan} keeps ${countOf(cap, 'live share link', 'live share links')} at a time, and every one is in use.`;
}

/**
 * How fast a tier's support answers (the published targets): docs and the
 * community only, or a first answer by email within two business days, one, the
 * same business day, or four business hours.
 */
export const SUPPORT_RESPONSES = [
  'community',
  'two_business_days',
  'one_business_day',
  'same_business_day',
  'four_business_hours',
] as const;
export type SupportResponse = (typeof SUPPORT_RESPONSES)[number];
const supportSchema = z.object({
  response: z.enum(SUPPORT_RESPONSES),
  /** A named person who answers for the organization. */
  namedContact: z.boolean(),
});
export type SupportTarget = z.infer<typeof supportSchema>;

/**
 * A tier's photo and file storage: `gb` for each staff seat the organization
 * may fill, pooled across the organization, or `gb` flat.
 */
const storageSchema = z.object({
  gb: z.int().check(z.positive()),
  perSeat: z.boolean(),
});

/**
 * One tier's limits: staff seats while paid (null for any number, as the paid
 * plans take) and while on trial; field seats (capture only) likewise, 0 for a
 * tier without them; its features; its photo and file storage; how long its
 * recycle bin keeps a deletion; the most properties and active share links it
 * may hold (null for no cap); whether its reports carry the "Made with" footer;
 * and its support target.
 */
export const tierLimitsSchema = z.object({
  seats: z.nullable(z.int().check(z.positive())),
  trialSeats: z.int().check(z.positive()),
  fieldSeats: z.int().check(z.nonnegative()),
  fieldTrialSeats: z.int().check(z.nonnegative()),
  features: z.array(planFeatureSchema),
  storage: storageSchema,
  recycleBinDays: z.int().check(z.positive()),
  maxProperties: z.nullable(z.int().check(z.positive())),
  maxShareLinks: z.nullable(z.int().check(z.positive())),
  madeWithFooter: z.boolean(),
  support: supportSchema,
});
export type TierLimits = z.infer<typeof tierLimitsSchema>;
/**
 * Every tier's limits, as the PLAN_TIERS Worker var holds them. The Free
 * plan's staff seats are always a number: an ended trial falls to it only
 * when it fits them.
 */
export const tierConfigSchema = z.object({
  free: z.extend(tierLimitsSchema, { seats: z.int().check(z.positive()) }),
  starter: tierLimitsSchema,
  pro: tierLimitsSchema,
  business: tierLimitsSchema,
});
export type TierConfig = z.infer<typeof tierConfigSchema>;

/**
 * The billing policies the service publishes (the PLAN_POLICY Worker var): the
 * price lock (no change for `priceLockMonths`, then at most
 * `priceRiseMaxPercent` a year with `priceRiseNoticeDays` of notice, and the
 * first `foundingOrganizations` to subscribe keep their price while that
 * subscription runs), the money-back
 * days on a first annual payment, how long a trial runs once extended, free
 * migration help on an annual plan of `minSeats` or more (up to `hoursCap`
 * hours), and where to write for support, when there is an address.
 */
export const planPolicySchema = z.object({
  priceLockMonths: z.int().check(z.positive()),
  priceRiseMaxPercent: z.int().check(z.positive()),
  priceRiseNoticeDays: z.int().check(z.positive()),
  foundingOrganizations: z.int().check(z.positive()),
  moneyBackDays: z.int().check(z.positive()),
  trialExtensionDays: z.int().check(z.positive()),
  migrationHelp: z.object({
    minSeats: z.int().check(z.positive()),
    hoursCap: z.int().check(z.positive()),
  }),
  supportEmail: z.nullable(z.email()),
});
export type PlanPolicy = z.infer<typeof planPolicySchema>;

export type BillingInterval = (typeof BILLING_INTERVALS)[number];
export const billingIntervalSchema = z.enum(BILLING_INTERVALS);
export const BILLING_INTERVAL_LABELS: Readonly<Record<BillingInterval, string>> = commonRecord({
  month: 'label.billing_interval.month',
  year: 'label.billing_interval.year',
});

/** A Stripe subscription's status, as Stripe names it. */
export const SUBSCRIPTION_STATUSES = [
  'incomplete',
  'incomplete_expired',
  'trialing',
  'active',
  'past_due',
  'canceled',
  'unpaid',
  'paused',
] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];
export const subscriptionStatusSchema = z.enum(SUBSCRIPTION_STATUSES);

/**
 * Where the organization stands: what it may do follows from this.
 *   unbilled     the installation's own organization: no tier, nothing to pay
 *   free         on the Free plan: no subscription, nothing to pay, its caps hold
 *   trial        on its trial, not yet subscribed
 *   active       subscribed and paid up (or on a tier the operator set, unbilled)
 *   grace        a payment failed; everything works until the grace period ends
 *   trial_ended  the trial ran out without a subscription, with more staff or
 *                field seats in use than the Free plan has: read-only until it
 *                subscribes or comes down to the Free plan's seats
 *   overdue      the grace period ran out, or the subscription is unpaid: read-only
 *   canceled    the subscription ended: read-only, kept for BILLING_CANCELLED_KEEP_DAYS
 */
export const PLAN_STANDINGS = [
  'unbilled',
  'free',
  'trial',
  'active',
  'grace',
  'trial_ended',
  'overdue',
  'cancelled',
] as const;
export type PlanStanding = (typeof PLAN_STANDINGS)[number];
export const planStandingSchema = z.enum(PLAN_STANDINGS);
/** The standings in which nothing may be changed until the organization pays. */
export const READ_ONLY_STANDINGS: ReadonlySet<PlanStanding> = new Set([
  'trial_ended',
  'overdue',
  'cancelled',
]);

/** The organization's subscription as GET /api/organization answers it. */
export const organizationBillingSchema = z.object({
  /** Whether billing is set up on this server (the Stripe keys and Prices). */
  available: z.boolean(),
  standing: planStandingSchema,
  status: z.nullable(subscriptionStatusSchema),
  /** The interval of the subscription that governs; null when none does (ended or never begun). */
  interval: z.nullable(billingIntervalSchema),
  /** Staff seats the subscription pays for, or null when none does (no subscription, or a lapsed one). */
  paidSeats: z.nullable(z.int()),
  /** Field seats the subscription pays for (0 without its field item), or null when none pays. */
  paidFieldSeats: z.nullable(z.int()),
  /**
   * When the governing subscription's period ends (and renews, unless it is
   * set to cancel); on Stripe's trial, when that trial ends. Null without one.
   */
  periodEnd: z.nullable(z.string()),
  cancelAtPeriodEnd: z.boolean(),
  /** When a past-due organization becomes read-only. */
  graceEndsAt: z.nullable(z.string()),
  /** Until when a canceled organization's data is kept, read-only. */
  keptUntil: z.nullable(z.string()),
  /** The tiers and intervals Checkout offers here, from STRIPE_PRICES. */
  offers: z.array(z.object({ tier: paidPlanTierSchema, interval: billingIntervalSchema })),
  /** Whether the Billing Portal can open: the organization has a Stripe customer. */
  portal: z.boolean(),
  /**
   * The organization's place among those that have subscribed (1 for the
   * first), from the first time a subscription of its was paid up; null before.
   * The price lock's founding organizations are the first
   * PLAN_POLICY.foundingOrganizations of them.
   */
  subscriberNumber: z.nullable(z.int()),
  /** Whether it is one of the founding organizations, which keep their price while subscribed. */
  founding: z.boolean(),
  /**
   * When the trial would end if an owner or admin extended it now (the
   * one-time extension, before subscribing), or null when it cannot be.
   */
  trialExtendsTo: z.nullable(z.string()),
});
export type OrganizationBilling = z.infer<typeof organizationBillingSchema>;

/** The session's organization: GET /api/organization. */
export const organizationSchema = z.object({
  id: idSchema,
  name: z.string(),
  /** Null for the installation's own organization: no tier, no cap, every feature. */
  tier: z.nullable(planTierSchema),
  /**
   * When the trial the organization is on ends — Stripe's, while a subscription
   * governs; else the organization's own — or null when it is on none. A paid
   * subscription ends the organization's own trial early.
   */
  trialEndsAt: z.nullable(z.string()),
  /**
   * Staff seats in use (members and open staff invitations; portal sign-ins and
   * field seats are not staff seats); `cap`, how many it may fill now (a
   * subscription's paid seats, or the tier's); `max`, how many its tier allows
   * at most, buying seats up to it. Each null for no cap: `max` on a paid plan,
   * which takes any number of staff seats, and `cap` too where no subscription
   * pays for seats, as on the installation's own organization. `field` counts
   * the capture-only field seats the same way, separately (a tier without them
   * has a cap of 0).
   */
  seats: z.object({
    used: z.int(),
    cap: z.nullable(z.int()),
    max: z.nullable(z.int()),
    field: z.object({ used: z.int(), cap: z.nullable(z.int()), max: z.nullable(z.int()) }),
  }),
  /** What the tier includes of PLAN_FEATURES. */
  features: z.array(planFeatureSchema),
  /** For each feature the tier lacks, the tier that first has it: what the app names beside it. */
  availableIn: z.partialRecord(planFeatureSchema, planTierSchema),
  /**
   * Photo and file storage (its cap null for none), how long the recycle bin
   * keeps a deletion, and the properties and active share links held of the
   * most the tier allows (each cap null for none).
   */
  limits: z.object({
    storageBytes: z.nullable(z.number()),
    storageUsedBytes: z.number(),
    recycleBinDays: z.int(),
    properties: z.object({ used: z.int(), cap: z.nullable(z.int()) }),
    shareLinks: z.object({ used: z.int(), cap: z.nullable(z.int()) }),
  }),
  /** Whether its reports and share links carry the "Made with …" footer (the Free plan). */
  madeWithFooter: z.boolean(),
  billing: organizationBillingSchema,
  /**
   * The service's terms and whether the organization has agreed to them; null
   * where there are none to agree to: none are set here, or it is the
   * installation's own organization. A copy kept on a device from before there
   * were any says nothing of them, which reads the same.
   */
  terms: z._default(z.nullable(organizationTermsSchema), null),
  /** A Google or Microsoft sign-in is accepted without this app's own second factor. */
  trustProviderMfa: z.boolean(),
  /** Default interface/email/report locale for the organization. */
  locale: z.optional(localeSchema),
  /** ISO-4217 3-letter currency code for recorded costs. */
  currency: z.optional(currencySchema),
});
export type Organization = z.infer<typeof organizationSchema>;
export const organizationEnvelopeSchema = z.object({ organization: organizationSchema });

/**
 * The organization's staff seats in words, as Billing and Accounts both say
 * them: "3 of 4 paid staff seats used" while a subscription pays for seats, "2
 * of 5 staff seats used" on a trial or the Free plan, and only the seats in use
 * — "1 staff seat in use" — where there is no cap to fill (the installation's
 * own organization, or a paid plan the operator set with no subscription) and
 * for a read-only one, which can fill no more.
 */
export function describeSeats(organization: Organization): string {
  const { used, cap } = organization.seats;
  const { paidSeats, standing } = organization.billing;
  return seatSentence('staff', used, cap, paidSeats, READ_ONLY_STANDINGS.has(standing));
}

/**
 * The organization's field seats in words, the same way: null where its tier
 * has none and none are in use, so the pages say nothing of them.
 */
export function describeFieldSeats(organization: Organization): string | null {
  const { used, cap } = organization.seats.field;
  const { paidFieldSeats, standing } = organization.billing;
  if (used === 0 && cap === 0) {
    return null;
  }
  return seatSentence('field', used, cap, paidFieldSeats, READ_ONLY_STANDINGS.has(standing));
}

function seatSentence(
  kind: SeatKind,
  used: number,
  cap: number | null,
  paid: number | null,
  readOnly: boolean,
): string {
  if (cap === null || readOnly) {
    return tCommon('seats.in_use', { used, kind });
  }
  return paid === null
    ? tCommon('seats.of_cap', { used, cap, kind })
    : tCommon('seats.of_paid', { used, paid, kind });
}

/** A seat's kind: a staff seat, or a capture-only field seat billed as its own item. */
export const SEAT_KINDS = ['staff', 'field'] as const;
export type SeatKind = (typeof SEAT_KINDS)[number];

/** POST /api/organization/billing/checkout: the paid tier and interval to subscribe to. */
export const billingCheckoutSchema = z.strictObject({
  tier: paidPlanTierSchema,
  interval: billingIntervalSchema,
});
export type BillingCheckout = z.infer<typeof billingCheckoutSchema>;
/**
 * What moving a subscription to another plan, or another way to pay, comes to:
 * what Stripe's preview says is due now, or is kept as credit for later bills
 * when the change costs less than what is already paid; the seats it carries
 * over; what each renewal is then, where its Prices are flat amounts; and the
 * moment it was priced at, which making the change sends back. `periodEnd` is
 * when that renewal is due, or null when the change starts a new period today
 * (another way to pay).
 */
export const planChangeSchema = z.object({
  tier: paidPlanTierSchema,
  interval: billingIntervalSchema,
  staffSeats: z.int(),
  fieldSeats: z.int(),
  amountDue: z.int(),
  credit: z.int(),
  renewalAmount: z.nullable(z.int()),
  currency: z.string(),
  periodEnd: z.nullable(z.string()),
  prorationDate: z.int(),
});
export type PlanChange = z.infer<typeof planChangeSchema>;
/** POST /api/organization/billing/plan/preview, which takes what Checkout does. */
export const planChangeEnvelopeSchema = z.object({ change: planChangeSchema });
/**
 * POST /api/organization/billing/plan: the change, with the seats and the price
 * that were shown and the moment they were shown at. The move is made only while
 * it still comes to that.
 */
export const planChangeInputSchema = z.strictObject({
  tier: paidPlanTierSchema,
  interval: billingIntervalSchema,
  staffSeats: z.int(),
  fieldSeats: z.int(),
  amountDue: z.int(),
  credit: z.int(),
  renewalAmount: z.nullable(z.int()),
  prorationDate: z.int().check(z.positive()),
});
export type PlanChangeInput = z.infer<typeof planChangeInputSchema>;

/**
 * POST /api/organization/billing/portal, whose body may be left out: `cancel`
 * opens Stripe's page at canceling the subscription rather than at its front.
 */
export const billingPortalSchema = z.strictObject({ cancel: z.optional(z.boolean()) });
export type BillingPortalInput = z.infer<typeof billingPortalSchema>;

/** A Checkout or Billing Portal session: where the browser goes next. */
export const billingSessionSchema = z.object({ url: z.string() });

/**
 * What one staff seat of a tier costs a period, as its Stripe Price says:
 * the amount in the currency's smallest unit, or null where the Price is not
 * a flat amount for that one interval (the plan is still sold; Stripe's page
 * shows its price).
 */
export const planPriceSchema = z.object({
  tier: paidPlanTierSchema,
  interval: billingIntervalSchema,
  unitAmount: z.nullable(z.int()),
  currency: z.string(),
});
export type PlanPrice = z.infer<typeof planPriceSchema>;
/** What one field seat costs a period, the same way, from its own Price. */
export const fieldPriceSchema = z.object({
  interval: billingIntervalSchema,
  unitAmount: z.nullable(z.int()),
  currency: z.string(),
});
export type FieldPrice = z.infer<typeof fieldPriceSchema>;
/**
 * GET /api/organization/billing/prices: a price for each tier and interval
 * Checkout offers, and the field seat's for each interval it is sold at.
 */
export const planPriceListSchema = z.object({
  prices: z.array(planPriceSchema),
  fieldPrices: z.array(fieldPriceSchema),
});

/**
 * One tier as Billing, the guide, and the public site present it
 * (shared/plan-matrix.ts `planMatrix`): what PLAN_TIERS says of it, in the
 * order the tiers climb, without the trial caps.
 */
export const publicPlanSchema = z.object({
  tier: planTierSchema,
  /** Null for any number of staff seats. */
  staffSeats: z.nullable(z.int()),
  fieldSeats: z.int(),
  properties: z.nullable(z.int()),
  shareLinks: z.nullable(z.int()),
  storage: storageSchema,
  recycleBinDays: z.int(),
  features: z.array(planFeatureSchema),
  madeWithFooter: z.boolean(),
  support: supportSchema,
});
export type PublicPlan = z.infer<typeof publicPlanSchema>;
/** GET /api/organization/billing/plans: every tier, and the published policies. */
export const planCatalogSchema = z.object({
  plans: z.array(publicPlanSchema),
  policy: planPolicySchema,
});
export type PlanCatalog = z.infer<typeof planCatalogSchema>;

/**
 * The price of one more staff or field seat, carried by a 402
 * `seat_purchase_required`: which kind it is, what Stripe's preview says is due
 * now for the rest of the period, the quantity of that kind the subscription
 * would then pay for, and the moment the proration was priced at, which
 * confirming sends back.
 */
export const seatPurchaseSchema = z.object({
  kind: z.enum(SEAT_KINDS),
  amountDue: z.int(),
  currency: z.string(),
  quantity: z.int(),
  prorationDate: z.int(),
  periodEnd: z.nullable(z.string()),
  interval: z.nullable(billingIntervalSchema),
});
export type SeatPurchase = z.infer<typeof seatPurchaseSchema>;

/**
 * Why a seat has to be bought, as the Worker's 402 and the form that carries it
 * both say it: every paid one of its kind is taken, or there is none yet.
 */
export function seatNeededSentence({
  kind,
  quantity,
}: Pick<SeatPurchase, 'kind' | 'quantity'>): string {
  return tCommon(quantity === 1 ? 'seats.none_paid' : 'seats.all_taken', { kind });
}
/** "1 field seat is billed", "3 staff seats are billed": what every renewal then takes. */
export function seatsBilledPhrase({
  kind,
  quantity,
}: Pick<SeatPurchase, 'kind' | 'quantity'>): string {
  return tCommon('seats.billed', { kind, quantity });
}

/** PUT /api/organization/sign-in: the organization's sign-in setting. */
export const organizationSignInSchema = z.strictObject({ trustProviderMfa: z.boolean() });
export type OrganizationSignIn = z.infer<typeof organizationSignInSchema>;

/** PUT /api/organization/preferences: default locale and currency. */
export const organizationPreferencesSchema = z.strictObject({
  locale: z.optional(localeSchema),
  currency: z.optional(currencySchema),
});
export type OrganizationPreferences = z.infer<typeof organizationPreferencesSchema>;

/** One organization the signed-in person belongs to, for the switcher. */
export const membershipEntrySchema = z.object({
  organizationId: idSchema,
  name: z.string(),
  role: roleSchema,
  /** The organization the session acts in. */
  current: z.boolean(),
});
export type MembershipEntry = z.infer<typeof membershipEntrySchema>;
export const membershipListSchema = z.object({ organizations: z.array(membershipEntrySchema) });

/** POST /api/users/me/organizations/switch. */
export const switchOrganizationSchema = z.strictObject({ organizationId: idSchema });
export type SwitchOrganization = z.infer<typeof switchOrganizationSchema>;

/** GET /api/organization/keys: metadata for the organization's envelope encryption key (never key material). */
export const organizationKeyStatusSchema = z.object({
  available: z.boolean(),
  configured: z.boolean(),
  version: z.nullable(z.int()),
  rotatedAt: z.nullable(z.string()),
  rotating: z.boolean(),
  shreddedAt: z.nullable(z.string()),
});
export type OrganizationKeyStatus = z.infer<typeof organizationKeyStatusSchema>;

/** POST /api/organization/keys/rotate: outcome of rotating one organization's data encryption key. */
export const organizationKeyRotateResultSchema = z.object({
  version: z.int(),
  rotatedAt: z.string(),
  resealed: z.int(),
  unreadable: z.int(),
});
export type OrganizationKeyRotateResult = z.infer<typeof organizationKeyRotateResultSchema>;

/** GET /api/organization/export: preview of the full organization zip archive (JSON + R2 files). */
export const organizationExportSummarySchema = z.object({
  tables: z.int(),
  rows: z.int(),
  files: z.int(),
  fileBytes: z.number(),
  maxFiles: z.int(),
  maxBytes: z.number(),
});
export type OrganizationExportSummary = z.infer<typeof organizationExportSummarySchema>;

/** State of an organization's scheduled deletion lifecycle. */
const ORGANIZATION_DELETION_STATES = ['none', 'scheduled', 'cancelled_retention'] as const;

/** GET / POST / DELETE /api/organization/deletion: current deletion status. */
export const organizationDeletionSchema = z.object({
  state: z.enum(ORGANIZATION_DELETION_STATES),
  requestedAt: z.nullable(z.string()),
  scheduledFor: z.nullable(z.string()),
  requestedBy: z.nullable(z.string()),
  reason: z.string(),
  notifiedAt: z.nullable(z.string()),
  canCancel: z.boolean(),
  canDelete: z.boolean(),
  waitDays: z.int(),
});
export type OrganizationDeletion = z.infer<typeof organizationDeletionSchema>;

/** POST /api/organization/deletion: owner confirmation to schedule deletion after the waiting period. */
export const organizationDeletionRequestSchema = z.strictObject({
  confirm: z.string().check(z.trim(), z.minLength(1), z.maxLength(ORGANIZATION_NAME_MAX_LENGTH)),
  reason: z._default(
    z.string().check(z.trim(), z.maxLength(ORGANIZATION_DELETION_REASON_MAX_LENGTH)),
    '',
  ),
});
export type OrganizationDeletionRequest = z.infer<typeof organizationDeletionRequestSchema>;

/** A recorded, time-limited operator support grant. */
export const supportGrantSchema = z.object({
  id: idSchema,
  organizationId: idSchema,
  grantedByUsername: z.string(),
  reason: z.string(),
  createdAt: timestampSchema,
  expiresAt: timestampSchema,
  revokedAt: z.nullable(timestampSchema),
  revokedByUsername: z.string(),
  active: z.boolean(),
});
export type SupportGrant = z.infer<typeof supportGrantSchema>;
export const supportGrantEnvelopeSchema = z.object({ grant: supportGrantSchema });
export const supportGrantListSchema = z.object({ grants: z.array(supportGrantSchema) });

/** POST /api/organization/support-grants: grant the platform operator temporary read-only access. */
export const supportGrantInputSchema = z.strictObject({
  reason: z.string().check(z.trim(), z.minLength(1), z.maxLength(SUPPORT_GRANT_REASON_MAX_LENGTH)),
  durationHours: z._default(
    z.int().check(z.minimum(SUPPORT_GRANT_MIN_HOURS), z.maximum(SUPPORT_GRANT_MAX_HOURS)),
    SUPPORT_GRANT_DEFAULT_HOURS,
  ),
});
export type SupportGrantInput = z.infer<typeof supportGrantInputSchema>;

/** Aggregate usage and billing metadata visible to the platform operator without a support grant. */
export const platformOrganizationSchema = z.object({
  id: idSchema,
  name: z.string(),
  slug: z.string(),
  tier: z.nullable(planTierSchema),
  standing: planStandingSchema,
  subscriptionStatus: z.nullable(subscriptionStatusSchema),
  trialEndsAt: z.nullable(z.string()),
  createdAt: timestampSchema,
  deletionScheduledFor: z.nullable(z.string()),
  keyVersion: z.nullable(z.int()),
  keyShreddedAt: z.nullable(z.string()),
  usage: z.object({
    staffSeats: z.int(),
    fieldSeats: z.int(),
    portalAccounts: z.int(),
    clients: z.int(),
    properties: z.int(),
    items: z.int(),
    storageUsedBytes: z.number(),
  }),
  activeSupportGrant: z.nullable(
    z.object({
      id: idSchema,
      reason: z.string(),
      grantedByUsername: z.string(),
      expiresAt: timestampSchema,
    }),
  ),
});
export type PlatformOrganization = z.infer<typeof platformOrganizationSchema>;
export const platformOrganizationListSchema = z.object({
  organizations: z.array(platformOrganizationSchema),
});

/** Read-only diagnostic view of an organization opened under an active support grant (never secrets). */
export const platformSupportViewSchema = z.object({
  organization: platformOrganizationSchema,
  grant: supportGrantSchema,
  clients: z.array(
    z.object({
      id: idSchema,
      name: z.string(),
      identifier: z.string(),
      archived: z.boolean(),
      properties: z.int(),
      rooms: z.int(),
      items: z.int(),
      drops: z.int(),
    }),
  ),
  members: z.array(
    z.object({
      id: idSchema,
      username: z.string(),
      displayName: z.string(),
      role: roleSchema,
      clientScope: z.nullable(idSchema),
      mfaEnabled: z.boolean(),
      emailVerified: z.boolean(),
    }),
  ),
  recentAudit: z.array(auditEventSchema),
});
export type PlatformSupportView = z.infer<typeof platformSupportViewSchema>;
