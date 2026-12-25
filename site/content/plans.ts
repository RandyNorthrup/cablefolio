// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  BACKUP_MAX_OBJECTS,
  BILLING_CANCELLED_KEEP_DAYS,
  ORGANIZATION_CANCELLED_NOTICE_DAYS,
} from '../../shared/constants.ts';
import { staffSeatSentence } from '../../shared/plan-matrix.ts';
import { SITE } from '../config.ts';
import type { PlanTier, PublicPlan } from '../../shared/schemas/organization.ts';
import type { DatedFact, Faq } from './types.ts';

// The pricing page's data, and nothing else's: the free plan, the three paid
// tiers with their prices, features, seats, storage, and support targets, the
// field seat, the policies, the cost example, and the pricing FAQ. Every
// price on the site — the pricing page, the home page's terms, llms.txt, the
// help center's FAQ, the SoftwareApplication offers — is read from here.
//
// THIS MIRRORS THE PLAN MATRIX in wrangler.hosted.jsonc, which the service
// enforces from its PLAN_TIERS Worker var (shared/schemas/organization.ts
// `tierConfigSchema`, worker/http/plan.ts), and the prices and policies.
// `PUBLISHED_PLANS` below is the matrix as the site states it, and `npm run
// site:check` fails when it differs from PLAN_TIERS (site/src/checks.ts
// `checkPricing`), so a change there must be made here in the same commit.
// Prices live in Stripe and are the owner's to keep equal to the ones here.

export const PLAN_NAMES = ['Starter', 'Pro', 'Business'] as const;
export type PlanName = (typeof PLAN_NAMES)[number];

/** Prices are in US dollars, per staff seat. */
export const CURRENCY = 'USD';

export interface Plan {
  readonly name: PlanName;
  /** One line under the name: who the plan is for. */
  readonly forWhom: string;
  /** Per staff seat per month, billed monthly. */
  readonly monthly: number;
  /** Per staff seat per year, billed annually (two months free). */
  readonly annual: number;
  /** The most staff seats the plan takes; null for any number (every paid plan). */
  readonly staffSeats: number | null;
  /** Photo and file storage per staff seat, in GB, pooled across the organization. */
  readonly storageGbPerSeat: number;
  /** The first-response target for support: aimed for, not guaranteed (the terms say so). */
  readonly support: string;
  /** The plan the free trial runs on. */
  readonly trial: boolean;
}

/**
 * The plan matrix the site publishes, in the service's own shape
 * (`publicPlanSchema`, shared/schemas/organization.ts): every tier's staff
 * seats (null: any number), field seats, properties, live share links,
 * storage, recycle-bin days, features, footer, and support target. `npm run
 * site:check` and site/src/checks.test.ts hold it to the Worker's
 * PLAN_TIERS with `planMatrixDifferences` (shared/plan-matrix.ts), so the
 * pricing page can never promise what the service does not enforce; the
 * cards, tables, and answers below read their figures from it.
 */
export const PUBLISHED_PLANS: readonly PublicPlan[] = [
  {
    tier: 'free',
    staffSeats: 1,
    fieldSeats: 0,
    properties: 3,
    shareLinks: 1,
    storage: { gb: 2, perSeat: false },
    recycleBinDays: 30,
    features: ['share_links'],
    madeWithFooter: true,
    support: { response: 'community', namedContact: false },
  },
  {
    tier: 'starter',
    staffSeats: null,
    fieldSeats: 0,
    properties: null,
    shareLinks: 1,
    storage: { gb: 10, perSeat: true },
    recycleBinDays: 30,
    features: ['share_links', 'competitor_imports', 'scheduled_backups'],
    madeWithFooter: false,
    support: { response: 'two_business_days', namedContact: false },
  },
  {
    tier: 'pro',
    staffSeats: null,
    fieldSeats: 100,
    properties: null,
    shareLinks: null,
    storage: { gb: 50, perSeat: true },
    recycleBinDays: 30,
    features: [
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
    ],
    madeWithFooter: false,
    support: { response: 'one_business_day', namedContact: false },
  },
  {
    tier: 'business',
    staffSeats: null,
    fieldSeats: 1000,
    properties: null,
    shareLinks: null,
    storage: { gb: 150, perSeat: true },
    recycleBinDays: 90,
    features: [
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
    ],
    madeWithFooter: false,
    support: { response: 'one_business_day', namedContact: true },
  },
];

/** The staff seats the Pro trial takes (PLAN_TIERS' trial seats, held to it by the site's check). */
export const TRIAL_STAFF_SEATS = 5;

/** A published tier's plan; the matrix above lists all four. */
export function publishedPlan(tier: PlanTier): PublicPlan {
  const plan = PUBLISHED_PLANS.find((entry) => entry.tier === tier);
  if (plan === undefined) {
    throw new Error(`The published plans have no ${tier} tier`);
  }
  return plan;
}

/** A cap a plan always has, or a refusal: the matrix gives it a number. */
function planCap(tier: PlanTier, what: 'properties' | 'shareLinks'): number {
  const value = publishedPlan(tier)[what];
  if (value === null) {
    throw new Error(`The published ${tier} plan has no cap on ${what}`);
  }
  return value;
}

const FREE = publishedPlan('free');
const FREE_PROPERTIES = planCap('free', 'properties');
const FREE_SHARE_LINKS = planCap('free', 'shareLinks');

export const PLANS: readonly Plan[] = [
  {
    name: 'Starter',
    forWhom: 'For a small team documenting its own sites.',
    monthly: 15,
    annual: 150,
    staffSeats: publishedPlan('starter').staffSeats,
    storageGbPerSeat: publishedPlan('starter').storage.gb,
    support: 'Email, first response within 2 business days',
    trial: false,
  },
  {
    name: 'Pro',
    forWhom: 'For MSPs and contractors who hand sites over to clients.',
    monthly: 25,
    annual: 250,
    staffSeats: publishedPlan('pro').staffSeats,
    storageGbPerSeat: publishedPlan('pro').storage.gb,
    support: 'Email, first response within 1 business day',
    trial: true,
  },
  {
    name: 'Business',
    forWhom: 'For larger teams with audit and compliance needs.',
    monthly: 39,
    annual: 390,
    staffSeats: publishedPlan('business').staffSeats,
    storageGbPerSeat: publishedPlan('business').storage.gb,
    support: 'Email, first response within 1 business day, and a named contact',
    trial: false,
  },
];

/** The free plan: one person, a few properties, and Cablefolio's name on the reports. */
export const FREE_PLAN = {
  name: 'Free',
  forWhom: 'For one person trying Cablefolio on a few sites.',
  limits: [
    staffSeatSentence(FREE.staffSeats),
    `Up to ${String(FREE_PROPERTIES)} properties`,
    `${String(FREE.storage.gb)} GB of photo and file storage`,
    `${String(FREE_SHARE_LINKS)} share link${FREE_SHARE_LINKS === 1 ? '' : 's'} to a report at a time`,
    'Reports carry a “Made with Cablefolio” footer',
  ],
  support: 'The help center',
} as const;

/** The field seat: a cheaper seat for the people who capture on site. */
export const FIELD_SEAT = {
  monthly: 6,
  annual: 60,
  plans: ['Pro', 'Business'] satisfies PlanName[],
  capture: 'photos, cable runs, test results, device facts, checklists, sign-off, and offline work',
} as const;

/** The most field seats a plan takes, as the tables write it. */
function fieldSeats(tier: PlanTier): string {
  return publishedPlan(tier).fieldSeats.toLocaleString('en-US');
}

/** A row of the feature matrix: what it covers, and which plans include it. */
export interface PlanFeatureRow {
  readonly features: string;
  readonly included: Readonly<Record<PlanName, boolean>>;
}

const ALL = { Starter: true, Pro: true, Business: true } as const;
const PRO_UP = { Starter: false, Pro: true, Business: true } as const;
const BUSINESS = { Starter: false, Pro: false, Business: true } as const;

export const PLAN_FEATURES: readonly PlanFeatureRow[] = [
  {
    features:
      'Clients, properties, rooms, racks, devices, cable runs, photos, files, checklists, and reports',
    included: ALL,
  },
  {
    features: 'Floor plans, topology, ports, labels and QR codes, and offline work',
    included: ALL,
  },
  {
    features:
      'Imports from spreadsheets, NetBox, password managers, and other tools, including IT Glue, Hudu, and Passportal',
    included: ALL,
  },
  {
    features: 'Nightly encrypted backups to your own S3 or R2 bucket',
    included: ALL,
  },
  {
    features: `Share links to a report (${String(planCap('starter', 'shareLinks'))} at a time on Starter, any number on Pro and Business)`,
    included: ALL,
  },
  {
    features:
      'Client portal (unlimited free sign-ins), one-time secret links, and credential requests',
    included: PRO_UP,
  },
  { features: 'API tokens and webhooks', included: PRO_UP },
  { features: 'An MCP server your own AI client connects to, read-only', included: PRO_UP },
  { features: 'Report branding, custom asset types, and checklist templates', included: PRO_UP },
  {
    features: `Field seats at $${String(FIELD_SEAT.monthly)} a month, capture only (up to ${fieldSeats('pro')} on Pro, ${fieldSeats('business')} on Business)`,
    included: PRO_UP,
  },
  {
    features:
      'Audit log export, reports of the logins one account has revealed that are still unchanged, trusting Google’s and Microsoft’s own second factor, and a 90-day recycle bin',
    included: BUSINESS,
  },
  {
    features: 'Guest passes for subcontractors, and sealed audit snapshots of a property',
    included: BUSINESS,
  },
];

/** "$25", the way every price is written. */
export function dollars(amount: number): string {
  return `$${amount.toLocaleString('en-US')}`;
}

/** The words for a plan's staff seats: any number on every paid plan. */
export function seatsLabel(plan: Plan): string {
  return plan.staffSeats === null ? 'Any number' : `Up to ${String(plan.staffSeats)}`;
}

/** The words for a plan's storage. */
export function storageLabel(plan: Plan): string {
  return `${String(plan.storageGbPerSeat)} GB per seat, pooled`;
}

/** The trial: Pro, with no card, and a self-serve extension. */
export const TRIAL_EXTENDED_DAYS = 30;
export const MONEY_BACK_DAYS = 60;
export const PRICE_LOCK_MONTHS = 24;
export const PRICE_RISE_MAX_PERCENT = 5;
export const PRICE_NOTICE_DAYS = 90;
export const PRICE_KEPT_ORGANISATIONS = 100;
export const MIGRATION_HELP_MIN_SEATS = 5;
export const MIGRATION_HELP_HOURS = 4;

/** The commercial terms every plan shares. */
export const COMMERCIAL_TERMS: readonly string[] = [
  'No long-term contract',
  'No minimum',
  'No setup fee',
  'Client portal sign-ins never take a seat',
  `Price locked for ${String(PRICE_LOCK_MONTHS)} months`,
  'Leave any time, with your documentation',
];

/** The policies the pricing page publishes, each one sentence that stands alone. */
export const POLICIES: readonly string[] = [
  'No long-term contract, no minimum, and no setup fee: pay for the staff seats you use, monthly or annually. A subscription renews by itself until you cancel it, which takes a moment on the Billing page.',
  `Price lock: a seat’s price does not change for ${String(PRICE_LOCK_MONTHS)} months from the day your paid subscription starts, then rises at most once a year, by at most ${String(PRICE_RISE_MAX_PERCENT)}%, with ${String(PRICE_NOTICE_DAYS)} days’ notice by email. The first ${String(PRICE_KEPT_ORGANISATIONS)} organizations to pay for a subscription keep their price for as long as it runs. Another plan, or another way to pay, starts at its price of the day, kept in the same way.`,
  `A ${String(SITE.trialDays)}-day trial of Pro for up to ${String(TRIAL_STAFF_SEATS)} staff seats with no card, which you can extend yourself to ${String(TRIAL_EXTENDED_DAYS)} days.`,
  `${String(MONEY_BACK_DAYS)}-day money-back guarantee on your first annual payment: ask within ${String(MONEY_BACK_DAYS)} days of paying, and what you paid for that year is refunded in full.`,
  `Free hands-on migration help, up to ${String(MIGRATION_HELP_HOURS)} hours, on annual plans of ${String(MIGRATION_HELP_MIN_SEATS)} or more seats.`,
  `After a paid plan ends, everything can still be read and exported for ${String(BILLING_CANCELLED_KEEP_DAYS)} days, and the client portal stays open. Then it is deleted, after an email ${String(ORGANIZATION_CANCELLED_NOTICE_DAYS)} days before.`,
];

/** What a year costs a three-technician MSP, against the published prices of two incumbents. */
export const COST_EXAMPLE_SEATS = 3;
const READ = '2026-12-23';
const HUDU_PRICING = { name: 'Hudu pricing', url: 'https://www.hudu.com/pricing' };
const IT_GLUE_PRICING = { name: 'IT Glue pricing', url: 'https://www.itglue.com/pricing/' };
const HUDU_ON_IT_GLUE = {
  name: 'Hudu’s comparison with IT Glue',
  url: 'https://www.hudu.com/comparison/itglue',
};

export interface CostLine {
  readonly product: string;
  readonly reckoning: string;
  readonly yearly: number;
  readonly facts: readonly DatedFact[];
}

const pro = PLANS.find((plan) => plan.name === 'Pro');
if (pro === undefined) {
  throw new Error('The pricing data has no Pro plan');
}
const IT_GLUE_BASIC = 29;
const IT_GLUE_MINIMUM_USERS = 5;
const IT_GLUE_ACTIVATION = 495;
const IT_GLUE_SMALL_TEAM = '$49 to $102';
const HUDU_ANNUAL_PER_MONTH = 27;
const MONTHS = 12;

export const COST_EXAMPLE: readonly CostLine[] = [
  {
    product: 'Cablefolio Pro, annual',
    reckoning: `${String(COST_EXAMPLE_SEATS)} seats × ${dollars(pro.annual)} a year`,
    yearly: COST_EXAMPLE_SEATS * pro.annual,
    facts: [],
  },
  {
    product: 'Hudu, billed annually',
    reckoning: `${String(COST_EXAMPLE_SEATS)} users × ${dollars(HUDU_ANNUAL_PER_MONTH)} a month × 12`,
    yearly: COST_EXAMPLE_SEATS * HUDU_ANNUAL_PER_MONTH * MONTHS,
    facts: [
      {
        text: `Hudu lists ${dollars(HUDU_ANNUAL_PER_MONTH)} per user per month, billed annually.`,
        source: HUDU_PRICING,
        read: READ,
      },
    ],
  },
  {
    product: 'IT Glue Basic, first year',
    reckoning: `the ${String(IT_GLUE_MINIMUM_USERS)}-user minimum × ${dollars(IT_GLUE_BASIC)} a month × 12, plus the one-time fee`,
    yearly: IT_GLUE_MINIMUM_USERS * IT_GLUE_BASIC * MONTHS + IT_GLUE_ACTIVATION,
    facts: [
      {
        text: `IT Glue lists Basic at ${dollars(IT_GLUE_BASIC)} per user per month on a 36-month term with a ${String(IT_GLUE_MINIMUM_USERS)}-user minimum and a one-time fee. A team of 1 to 4 can instead take its Enterprise plan at ${IT_GLUE_SMALL_TEAM} per user per month.`,
        source: IT_GLUE_PRICING,
        read: READ,
      },
      {
        text: `IT Glue’s page does not say how much the fee is. Hudu, a competitor, gives it as ${dollars(IT_GLUE_ACTIVATION)}.`,
        source: HUDU_ON_IT_GLUE,
        read: READ,
      },
    ],
  },
];

/** The prices in one sentence, for llms.txt and the FAQ. */
export function priceSummary(): string {
  const tiers = PLANS.map((plan) => `${plan.name} ${dollars(plan.monthly)}`).join(', ');
  const hosted = SITE.signupOpen
    ? 'The hosted service has'
    : 'The hosted service is not open yet. When it opens it will have';
  return `Running it yourself is free, with every feature on. ${hosted} a free plan for one person; ${tiers} per staff seat a month, or two months free on annual billing; field seats at ${dollars(FIELD_SEAT.monthly)} a month on Pro and Business; and a ${String(SITE.trialDays)}-day Pro trial with no card.`;
}

export const PRICING_FAQ: readonly Faq[] = [
  {
    question: 'How much does Cablefolio cost?',
    answer: `${priceSummary()} Client portal sign-ins are free and unlimited on Pro and Business.`,
  },
  {
    question: 'Can I run Cablefolio myself for free?',
    answer: `Yes. Cablefolio is open source under the AGPL-3.0, and your own copy has every feature on, for any number of people. It runs on your own Cloudflare account, which needs Cloudflare’s Workers Paid plan: [$5 a month](https://developers.cloudflare.com/workers/platform/pricing/) at the time of writing. The [self-hosting guide](${SITE.selfHostingUrl}) has the steps.`,
  },
  {
    question: 'Then why pay?',
    answer:
      'Because somebody has to set it up, update it, and look after it. The paid service runs the same code and does that for you, and a person answers when you write. If you are happy to do it yourself, you lose no feature.',
  },
  {
    question: 'Is there a contract or a minimum number of users?',
    answer:
      'There is no long-term contract, no minimum, and no setup fee, and every paid plan takes any number of staff seats. You pay for the staff seats you use, monthly or annually, and the subscription renews until you cancel it on the Billing page. Cancel whenever you like: you keep what you paid for until that period ends, and can export your documentation.',
  },
  {
    question: 'Who can buy the hosted service?',
    answer: `Businesses and other organizations in the United States. It is not sold for personal use, and not yet sold in other countries. Anybody, anywhere, can [run their own copy](${SITE.selfHostingUrl}) for free.`,
  },
  {
    question: 'Is there a free trial?',
    answer: `Yes${SITE.signupOpen ? '. Every new team gets' : ', once sign-up opens. Every new team will get'} a ${String(SITE.trialDays)}-day free trial of the Pro plan for up to ${String(TRIAL_STAFF_SEATS)} staff seats with no card needed, and can extend it to ${String(TRIAL_EXTENDED_DAYS)} days itself.`,
  },
  {
    question: 'Will my price go up?',
    answer: `A seat’s price does not change for ${String(PRICE_LOCK_MONTHS)} months from the day your paid subscription starts. After that it rises at most once a year, by at most ${String(PRICE_RISE_MAX_PERCENT)}%, with ${String(PRICE_NOTICE_DAYS)} days’ notice by email. The first ${String(PRICE_KEPT_ORGANISATIONS)} organizations to pay for a subscription keep their price for as long as it runs. Another plan, or another way to pay, starts at its price of the day, kept in the same way.`,
  },
  {
    question: 'Can I get my money back?',
    answer: `Yes. Your first annual payment carries a ${String(MONEY_BACK_DAYS)}-day money-back guarantee: ask at ${SITE.supportEmail} within ${String(MONEY_BACK_DAYS)} days of paying, and what you paid for that year is refunded in full. Other payments are not refunded; a canceled subscription runs to the end of the period you paid for.`,
  },
  {
    question: 'What is a field seat?',
    answer: `A field seat costs ${dollars(FIELD_SEAT.monthly)} a month or ${dollars(FIELD_SEAT.annual)} a year, on Pro and Business, for someone who captures on site: ${FIELD_SEAT.capture}.`,
  },
  {
    question: 'Do client portal sign-ins count as seats?',
    answer:
      'No. Client portal sign-ins are free and unlimited on Pro and Business, and never take a seat. Seats count staff accounts only.',
  },
  {
    question: 'How much storage do I get?',
    answer: `Photo and file storage is pooled across your organization: ${PLANS.map((plan) => `${String(plan.storageGbPerSeat)} GB per seat on ${plan.name}`).join(', ')}. The free plan has ${String(FREE.storage.gb)} GB.`,
  },
  {
    question: 'Can we keep our own backups?',
    answer: `Yes, on every paid plan. Each night an encrypted copy of your records, photos, and files is written to an S3 or R2 bucket you own, sealed with a passphrase you choose. One backup holds up to ${BACKUP_MAX_OBJECTS.toLocaleString('en-US')} photos and files. Stored logins, access codes, and the audit log are never in it. On every plan, the free one included, you can export your documentation whenever you want.`,
  },
  {
    question: 'Will you help us move from another tool?',
    answer: `Importing from spreadsheets, NetBox, Microsoft 365, Google Workspace, HaloPSA, Syncro, network tools, and the password managers — 1Password, Bitwarden, Keeper, and LastPass — is on every plan, the free one included. IT Glue, Hudu, and Passportal are on every paid plan. Annual plans of ${String(MIGRATION_HELP_MIN_SEATS)} or more seats get up to ${String(MIGRATION_HELP_HOURS)} hours of free hands-on migration help.`,
  },
  {
    question: 'What happens if our plan ends?',
    answer: `Everything can still be read and exported for ${String(BILLING_CANCELLED_KEEP_DAYS)} days, and the client portal stays open, but nothing can be added. Then the organization’s data is deleted, after an email ${String(ORGANIZATION_CANCELLED_NOTICE_DAYS)} days before. A trial that ends moves to the Free plan if one person is using it, and nothing is deleted.`,
  },
];
