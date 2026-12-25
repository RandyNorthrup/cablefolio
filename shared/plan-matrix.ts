// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { formatFigure } from './number-format.ts';
import {
  type PlanPolicy,
  type PlanTier,
  PLAN_TIER_LABELS,
  PLAN_TIERS,
  type PublicPlan,
  publicPlanSchema,
  SUPPORT_RESPONSES,
  type SupportResponse,
  type SupportTarget,
  type TierConfig,
  type TierLimits,
} from './schemas/organization.ts';

// The plan matrix as people read it, from the one place it is kept: the
// PLAN_TIERS and PLAN_POLICY Worker vars. Billing shows it from what the Worker
// answers (GET /api/organization/billing/plans); the guide's support page has
// it filled in at build from wrangler.jsonc (scripts/ vite-markdown.ts,
// `planDocumentValues`); and the public site's pricing content, kept on its own
// branch, is held to it by `planMatrixDifferences`, which the site's own test
// calls with its file. `planMatrixProblems` is the check that the tiers climb —
// each includes everything the one below it does, with no lower limit and no
// slower support — which the Worker makes at start-up (worker/env.ts) so a
// matrix that does not climb never serves.

/** Each support target in words, as Billing and the guide's support page say it. */
const SUPPORT_RESPONSE_SENTENCES: Readonly<Record<SupportResponse, string>> = {
  community: 'The guide and the community',
  two_business_days: 'Email, with a first answer within two business days',
  one_business_day: 'Email, with a first answer within one business day',
  same_business_day: 'Email, with a first answer the same business day',
  four_business_hours: 'Email, with a first answer within four business hours',
};

/** "Email, with a first answer within four business hours, and a named contact". */
export function supportSentence(support: SupportTarget): string {
  const sentence = SUPPORT_RESPONSE_SENTENCES[support.response];
  return support.namedContact ? `${sentence}, and a named contact` : sentence;
}

/**
 * A tier's staff seats in words, as Billing says them and the public site
 * may: "1 staff seat", "Up to 10 staff seats", or "Any number of staff
 * seats" where the tier has no cap (the paid plans).
 */
export function staffSeatSentence(seats: number | null): string {
  if (seats === null) {
    return 'Any number of staff seats';
  }
  return seats === 1 ? '1 staff seat' : `Up to ${formatFigure(seats)} staff seats`;
}

/** "50 GB a staff seat, pooled across the organization", or "2 GB". */
export function storageSentence(storage: TierLimits['storage']): string {
  return storage.perSeat
    ? `${String(storage.gb)} GB a staff seat, pooled across the organization`
    : `${String(storage.gb)} GB`;
}

/** One tier as Billing, the guide, and the public site present it. */
function publicPlan(tier: PlanTier, limits: TierLimits): PublicPlan {
  return {
    tier,
    staffSeats: limits.seats,
    fieldSeats: limits.fieldSeats,
    properties: limits.maxProperties,
    shareLinks: limits.maxShareLinks,
    storage: limits.storage,
    recycleBinDays: limits.recycleBinDays,
    features: [...limits.features],
    madeWithFooter: limits.madeWithFooter,
    support: limits.support,
  };
}

/** Every tier, lowest first, as it is presented. */
export function planMatrix(tiers: TierConfig): PublicPlan[] {
  return PLAN_TIERS.map((tier) => publicPlan(tier, tiers[tier]));
}

/** A cap that only climbs: null (no cap) is above every number. */
function capBelow(higher: number | null, lower: number | null): boolean {
  return higher !== null && (lower === null || higher < lower);
}

/** Where `higher` gives less than `lower`, the tier beneath it, in words. */
function ladderProblems(lower: PublicPlan, higher: PublicPlan): string[] {
  const name = `${PLAN_TIER_LABELS[higher.tier]} gives less than ${PLAN_TIER_LABELS[lower.tier]}`;
  const problems: string[] = [];
  const missing = lower.features.filter((feature) => !higher.features.includes(feature));
  if (missing.length > 0) {
    problems.push(`${name}: it lacks ${missing.join(', ')}`);
  }
  const fewer: [string, boolean][] = [
    ['staff seats', capBelow(higher.staffSeats, lower.staffSeats)],
    ['field seats', higher.fieldSeats < lower.fieldSeats],
    ['properties', capBelow(higher.properties, lower.properties)],
    ['share links', capBelow(higher.shareLinks, lower.shareLinks)],
    ['recycle-bin days', higher.recycleBinDays < lower.recycleBinDays],
    [
      'support',
      SUPPORT_RESPONSES.indexOf(higher.support.response) <
        SUPPORT_RESPONSES.indexOf(lower.support.response) ||
        (lower.support.namedContact && !higher.support.namedContact),
    ],
    ['an unbranded report', higher.madeWithFooter && !lower.madeWithFooter],
  ];
  for (const [what, short] of fewer) {
    if (short) {
      problems.push(`${name}: ${what}`);
    }
  }
  // Pooled storage is compared for one seat: the least an organization on it
  // has.
  if (higher.storage.gb < lower.storage.gb) {
    problems.push(`${name}: storage`);
  }
  return problems;
}

/** Where one tier's field seats and its `field_seats` feature disagree. */
function fieldProblems(plan: PublicPlan, limits: TierLimits): string[] {
  const offered = plan.features.includes('field_seats');
  const label = PLAN_TIER_LABELS[plan.tier];
  if (offered && (limits.fieldSeats === 0 || limits.fieldTrialSeats === 0)) {
    return [`${label} includes field seats but allows none`];
  }
  if (!offered && (limits.fieldSeats > 0 || limits.fieldTrialSeats > 0)) {
    return [`${label} allows field seats but does not include them`];
  }
  return [];
}

/**
 * Why the matrix is not a ladder, or nothing when it is: each tier must
 * include every feature of the one below and give no fewer seats,
 * properties, share links, storage, or recycle-bin days, no slower support,
 * and no "Made with" footer the one below is spared; and a tier offers field
 * seats exactly when it includes them.
 */
export function planMatrixProblems(tiers: TierConfig): string[] {
  const plans = planMatrix(tiers);
  const problems = plans.flatMap((plan) => fieldProblems(plan, tiers[plan.tier]));
  for (const [index, plan] of plans.entries()) {
    const lower = plans[index - 1];
    if (lower !== undefined) {
      problems.push(...ladderProblems(lower, plan));
    }
  }
  return problems;
}

/**
 * Where a published copy of the matrix — the public site's pricing content,
 * an array of plans in `publicPlanSchema`'s shape — differs from PLAN_TIERS:
 * a tier missing, one there is not, or a field that says something else. The
 * site's test calls this with its own file, so its pricing page can never
 * promise what the Worker does not enforce.
 */
export function planMatrixDifferences(published: unknown, tiers: TierConfig): string[] {
  const parsed = z.safeParse(z.array(publicPlanSchema), published);
  if (!parsed.success) {
    return [
      `The published plans are not in the matrix's shape: ${parsed.error.issues.map((issue) => `${issue.path.map(String).join('.')}: ${issue.message}`).join('; ')}`,
    ];
  }
  const expected = planMatrix(tiers);
  const differences: string[] = [];
  for (const plan of expected) {
    const copy = parsed.data.find((entry) => entry.tier === plan.tier);
    if (copy === undefined) {
      differences.push(`${PLAN_TIER_LABELS[plan.tier]} is not published`);
      continue;
    }
    for (const key of Object.keys(plan) as (keyof PublicPlan)[]) {
      if (JSON.stringify(copy[key]) !== JSON.stringify(plan[key])) {
        differences.push(
          `${PLAN_TIER_LABELS[plan.tier]} ${key}: published ${JSON.stringify(copy[key])}, PLAN_TIERS ${JSON.stringify(plan[key])}`,
        );
      }
    }
  }
  // Every tier the shape allows is expected, so what is left over is a repeat.
  const repeated = parsed.data.filter(
    (entry, index) => parsed.data.findIndex((other) => other.tier === entry.tier) !== index,
  );
  for (const entry of repeated) {
    differences.push(`${PLAN_TIER_LABELS[entry.tier]} is published twice`);
  }
  return differences;
}

/** The published billing policies, each a sentence for Billing and the guide. */
export interface PolicySentences {
  readonly priceLock: string;
  readonly founding: string;
  /** What the two above are the price of: the plan and way to pay an organization is on. */
  readonly priceScope: string;
  readonly moneyBack: string;
  readonly trialExtension: string;
  readonly migrationHelp: string;
}

/** Where to write to the service: the support address, or what stands in for one until it is set. */
export function supportContact(policy: PlanPolicy, appName: string): string {
  return policy.supportEmail ?? `the support address on your ${appName} receipts and invoices`;
}

export function policySentences(policy: PlanPolicy, appName: string): PolicySentences {
  const contact = supportContact(policy, appName);
  return {
    priceLock: `A seat’s price does not change for ${String(policy.priceLockMonths)} months from the day your paid subscription starts. After that it rises at most once a year, by at most ${String(policy.priceRiseMaxPercent)}%, and you are told by email at least ${String(policy.priceRiseNoticeDays)} days before.`,
    founding: `The first ${String(policy.foundingOrganizations)} organizations to pay for a subscription keep their seat price for as long as that subscription runs.`,
    priceScope:
      'Another plan, or another way to pay, starts at its price of the day, kept in the same way.',
    moneyBack: `Your first yearly payment comes with a ${String(policy.moneyBackDays)}-day money-back guarantee: ask within ${String(policy.moneyBackDays)} days of paying, at ${contact}, and what you paid for that year is refunded in full.`,
    trialExtension: `An owner or admin can extend the trial once, to ${String(policy.trialExtensionDays)} days in all, before subscribing.`,
    migrationHelp: `On a yearly plan of ${String(policy.migrationHelp.minSeats)} or more staff seats, moving your records in from IT Glue, Hudu, NetBox, or spreadsheets is done for you, free, up to ${String(policy.migrationHelp.hoursCap)} hours of work: ask at ${contact}.`,
  };
}

/** A tier's name in a placeholder: `SUPPORT_PRO`, `STORAGE_GB_BUSINESS`. */
function key(prefix: string, tier: PlanTier): string {
  return `${prefix}_${tier.toUpperCase()}`;
}

/**
 * The values the guide's `{{PLACEHOLDER}}`s may name from the plan matrix
 * and the policies, beside shared/constants.ts and the deployment's name:
 * each tier's support target, storage, staff seats ("any number of" where it
 * has no cap), staff seats on a trial, properties, and share links, and each
 * policy's figures and sentence.
 */
export function planDocumentValues(
  tiers: TierConfig,
  policy: PlanPolicy,
  appName: string,
): Readonly<Record<string, string | number>> {
  const values: Record<string, string | number> = {};
  for (const tier of PLAN_TIERS) {
    values[key('TRIAL_SEATS', tier)] = tiers[tier].trialSeats;
  }
  for (const plan of planMatrix(tiers)) {
    values[key('SUPPORT', plan.tier)] = supportSentence(plan.support);
    values[key('STORAGE', plan.tier)] = storageSentence(plan.storage);
    values[key('STAFF_SEATS', plan.tier)] = plan.staffSeats ?? 'any number of';
    values[key('PROPERTIES', plan.tier)] = plan.properties ?? 'any number of';
    values[key('SHARE_LINKS', plan.tier)] = plan.shareLinks ?? 'any number of';
  }
  const sentences = policySentences(policy, appName);
  return {
    ...values,
    PRICE_LOCK_MONTHS: policy.priceLockMonths,
    PRICE_RISE_MAX_PERCENT: policy.priceRiseMaxPercent,
    PRICE_RISE_NOTICE_DAYS: policy.priceRiseNoticeDays,
    FOUNDING_ORGANIZATIONS: policy.foundingOrganizations,
    MONEY_BACK_DAYS: policy.moneyBackDays,
    TRIAL_EXTENSION_DAYS: policy.trialExtensionDays,
    MIGRATION_MIN_SEATS: policy.migrationHelp.minSeats,
    MIGRATION_HOURS: policy.migrationHelp.hoursCap,
    SUPPORT_CONTACT: supportContact(policy, appName),
    POLICY_PRICE_LOCK: sentences.priceLock,
    POLICY_FOUNDING: sentences.founding,
    POLICY_PRICE_SCOPE: sentences.priceScope,
    POLICY_MONEY_BACK: sentences.moneyBack,
    POLICY_TRIAL_EXTENSION: sentences.trialExtension,
    POLICY_MIGRATION_HELP: sentences.migrationHelp,
  };
}
