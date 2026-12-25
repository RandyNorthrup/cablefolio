// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import {
  planDocumentValues,
  planMatrix,
  planMatrixDifferences,
  planMatrixProblems,
  policySentences,
  staffSeatSentence,
  storageSentence,
  supportContact,
  supportSentence,
} from './plan-matrix.ts';
import { PLAN_POLICY_FIXTURE, TIER_CONFIG_FIXTURE } from './test-fixtures.ts';
import type { TierConfig } from './schemas/organization.ts';

// The plan matrix as people read it: the ladder check the Worker makes at
// start-up, the copy the public site's pricing content is held to, the support
// and storage sentences, the policies in words, and the guide's placeholders,
// against a matrix shaped like the one wrangler.jsonc ships
// (shared/test-fixtures.ts; wrangler.jsonc's own figures are checked by
// scripts/vite-app-name.test.ts).

const TIERS = TIER_CONFIG_FIXTURE;
const POLICY = PLAN_POLICY_FIXTURE;

describe('a matrix that climbs', () => {
  it('has no problems', () => {
    expect(planMatrixProblems(TIERS)).toEqual([]);
  });
});

describe('the ladder check', () => {
  it('names a tier that lacks a feature of the one below, and every limit that shrinks', () => {
    const shrunk: TierConfig = {
      ...TIERS,
      pro: {
        ...TIERS.pro,
        features: TIERS.pro.features.filter((feature) => feature !== 'competitor_imports'),
        seats: 2,
        maxProperties: 2,
        maxShareLinks: 1,
        recycleBinDays: 7,
        storage: { gb: 1, perSeat: true },
        madeWithFooter: true,
        support: { response: 'community', namedContact: false },
      },
    };
    const problems = planMatrixProblems(shrunk);
    expect(problems).toEqual(
      expect.arrayContaining([
        'Pro gives less than Starter: it lacks competitor_imports',
        'Pro gives less than Starter: staff seats',
        'Pro gives less than Starter: properties',
        'Pro gives less than Starter: recycle-bin days',
        'Pro gives less than Starter: support',
        'Pro gives less than Starter: an unbranded report',
        'Pro gives less than Starter: storage',
      ]),
    );
    // The tier above is now measured against the shrunk one, and climbs from it.
    expect(problems.filter((problem) => problem.startsWith('Business'))).toEqual([]);
  });

  it('counts no cap as more than any cap, and a named contact as more than none', () => {
    const capped: TierConfig = {
      ...TIERS,
      business: {
        ...TIERS.business,
        maxShareLinks: 5,
        support: { response: 'four_business_hours', namedContact: false },
      },
      pro: { ...TIERS.pro, support: { response: 'four_business_hours', namedContact: true } },
    };
    expect(planMatrixProblems(capped)).toEqual([
      'Business gives less than Pro: share links',
      'Business gives less than Pro: support',
    ]);
  });

  it('holds a tier’s field seats to its field_seats feature, both ways', () => {
    const offeredNone: TierConfig = { ...TIERS, pro: { ...TIERS.pro, fieldSeats: 0 } };
    expect(planMatrixProblems(offeredNone)).toContain('Pro includes field seats but allows none');
    const notOffered: TierConfig = { ...TIERS, starter: { ...TIERS.starter, fieldTrialSeats: 2 } };
    expect(planMatrixProblems(notOffered)).toEqual(
      expect.arrayContaining(['Starter allows field seats but does not include them']),
    );
  });

  it('counts a paid plan’s staff seats, which have no cap, as more than any cap', () => {
    expect(planMatrixProblems(TIERS)).toEqual([]);
    const capped: TierConfig = { ...TIERS, business: { ...TIERS.business, seats: 500 } };
    expect(planMatrixProblems(capped)).toEqual(['Business gives less than Pro: staff seats']);
    const asFree: TierConfig = { ...TIERS, starter: { ...TIERS.starter, seats: 1 } };
    expect(planMatrixProblems(asFree)).toEqual([]);
  });

  it('measures field seats up the ladder too', () => {
    const fewer: TierConfig = { ...TIERS, business: { ...TIERS.business, fieldSeats: 1 } };
    expect(planMatrixProblems(fewer)).toContain('Business gives less than Pro: field seats');
  });
});

describe('the public site’s copy of the matrix (planMatrixDifferences)', () => {
  it('finds nothing in a faithful copy, as the site’s own test will', () => {
    expect(planMatrixDifferences(planMatrix(TIERS), TIERS)).toEqual([]);
    // A copy that went through JSON, as a content file does, is as faithful.
    const content = JSON.stringify(planMatrix(TIERS));
    expect(planMatrixDifferences(JSON.parse(content), TIERS)).toEqual([]);
  });

  it('names a field that promises something else, a tier left out, and a tier twice', () => {
    const [free, starter, pro, business] = planMatrix(TIERS);
    const published = [
      { ...free, properties: 5 },
      starter,
      pro,
      pro,
      business === undefined ? business : { ...business, features: [] },
    ].filter((plan) => plan !== undefined);
    const differences = planMatrixDifferences(published, TIERS);
    expect(differences).toContain('Free properties: published 5, PLAN_TIERS 3');
    expect(differences).toContain('Pro is published twice');
    expect(differences.some((line) => line.startsWith('Business features: published []'))).toBe(
      true,
    );
    expect(planMatrixDifferences([starter, pro, business], TIERS)).toEqual([
      'Free is not published',
    ]);
  });

  it('holds the paid plans’ staff seats to “any number”, so a capped copy is named', () => {
    const plans = planMatrix(TIERS);
    expect(plans.map((plan) => plan.staffSeats)).toEqual([1, null, null, null]);
    const capped = plans.map((plan) =>
      plan.tier === 'starter' ? { ...plan, staffSeats: 3 } : plan,
    );
    expect(planMatrixDifferences(capped, TIERS)).toEqual([
      'Starter staffSeats: published 3, PLAN_TIERS null',
    ]);
    expect(plans.map((plan) => staffSeatSentence(plan.staffSeats))).toEqual([
      '1 staff seat',
      'Any number of staff seats',
      'Any number of staff seats',
      'Any number of staff seats',
    ]);
  });

  it('refuses a copy that is not in the matrix’s shape, naming where', () => {
    const [differences] = planMatrixDifferences([{ tier: 'gold' }], TIERS);
    expect(differences).toMatch(/^The published plans are not in the matrix's shape: 0\.tier/u);
  });
});

describe('the words', () => {
  it('says each support target, with a named contact where there is one', () => {
    expect(supportSentence({ response: 'community', namedContact: false })).toBe(
      'The guide and the community',
    );
    expect(supportSentence({ response: 'two_business_days', namedContact: false })).toBe(
      'Email, with a first answer within two business days',
    );
    expect(supportSentence({ response: 'four_business_hours', namedContact: true })).toBe(
      'Email, with a first answer within four business hours, and a named contact',
    );
  });

  it('says a tier’s staff seats: one, a cap, or any number', () => {
    expect(staffSeatSentence(1)).toBe('1 staff seat');
    expect(staffSeatSentence(1000)).toBe('Up to 1,000 staff seats');
    expect(staffSeatSentence(null)).toBe('Any number of staff seats');
  });

  it('says pooled storage per seat and flat storage as such', () => {
    expect(storageSentence({ gb: 50, perSeat: true })).toBe(
      '50 GB a staff seat, pooled across the organization',
    );
    expect(storageSentence({ gb: 2, perSeat: false })).toBe('2 GB');
  });

  it('points at the support address when there is one, and at the receipts until then', () => {
    expect(supportContact(POLICY, 'Northwind Docs')).toBe(
      'the support address on your Northwind Docs receipts and invoices',
    );
    const addressed = { ...POLICY, supportEmail: 'help@northwind.example' };
    expect(supportContact(addressed, 'Northwind Docs')).toBe('help@northwind.example');
    expect(policySentences(addressed, 'Northwind Docs').moneyBack).toContain(
      'at help@northwind.example',
    );
  });

  it('states every policy from its figures', () => {
    const sentences = policySentences(
      {
        ...POLICY,
        priceLockMonths: 18,
        priceRiseMaxPercent: 3,
        priceRiseNoticeDays: 60,
        foundingOrganizations: 50,
        moneyBackDays: 45,
        trialExtensionDays: 21,
        migrationHelp: { minSeats: 8, hoursCap: 6 },
      },
      'Northwind Docs',
    );
    expect(sentences.priceLock).toBe(
      'A seat’s price does not change for 18 months from the day your paid subscription starts. After that it rises at most once a year, by at most 3%, and you are told by email at least 60 days before.',
    );
    expect(sentences.founding).toContain('The first 50 organizations to pay for a subscription');
    expect(sentences.moneyBack).toContain('45-day money-back guarantee');
    expect(sentences.moneyBack).toContain('refunded in full');
    expect(planDocumentValues(TIERS, POLICY, 'Northwind Docs')['POLICY_PRICE_SCOPE']).toBe(
      sentences.priceScope,
    );
    expect(sentences.trialExtension).toContain('to 21 days in all');
    expect(sentences.migrationHelp).toContain('8 or more staff seats');
    expect(sentences.migrationHelp).toContain('up to 6 hours of work');
  });

  it('gives the guide each tier’s and each policy’s value', () => {
    const values = planDocumentValues(TIERS, POLICY, 'Northwind Docs');
    expect(values).toMatchObject({
      SUPPORT_FREE: 'The guide and the community',
      STORAGE_FREE: '2 GB',
      STAFF_SEATS_FREE: 1,
      STAFF_SEATS_BUSINESS: 'any number of',
      TRIAL_SEATS_PRO: 5,
      PROPERTIES_FREE: 3,
      PROPERTIES_PRO: 'any number of',
      SHARE_LINKS_STARTER: 1,
      SHARE_LINKS_BUSINESS: 'any number of',
      PRICE_LOCK_MONTHS: 24,
      MONEY_BACK_DAYS: 60,
      TRIAL_EXTENSION_DAYS: 30,
      MIGRATION_MIN_SEATS: 5,
      SUPPORT_CONTACT: 'the support address on your Northwind Docs receipts and invoices',
    });
  });
});
