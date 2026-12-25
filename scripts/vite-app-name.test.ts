// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { planMatrix, planMatrixProblems } from '../shared/plan-matrix.ts';
import { COMMITTED_CONFIG, HOSTED_CONFIG } from './deploy-config.ts';
import {
  appNameDefine,
  appNameFromConfig,
  namedHtml,
  planConfigFromConfig,
  readAppName,
  readPlanConfig,
  readPlanValues,
  webManifest,
} from './vite-app-name.ts';

// The deployment's name comes from one place, its configuration's `vars.APP_NAME`,
// and everything built ahead of the Worker takes it from there: the SPA's
// `import.meta.env.APP_NAME`, index.html's title, and the web app manifest.
// Each is checked under a name no deployment of this repository has, so a
// copy of the name hard-coded anywhere on the way fails here.

const ROOT = path.join(import.meta.dirname, '..');
const OTHER_NAME = 'Northwind Docs';

describe('appNameFromConfig', () => {
  it('reads vars.APP_NAME from JSONC, comments and trailing commas and all', () => {
    const text = [
      '// A deployment of the app.',
      '{',
      '  "name": "worker", /* the Worker */',
      '  "vars": {',
      '    "APP_NAME": "Northwind // Docs",',
      '  },',
      '}',
    ].join('\n');
    expect(appNameFromConfig(text, 'w.jsonc')).toBe('Northwind // Docs');
  });

  it('refuses a file that names no deployment, or does not parse', () => {
    expect(() => appNameFromConfig('{ "vars": {} }', 'w.jsonc')).toThrow(
      'w.jsonc sets no vars.APP_NAME; every deployment names itself there',
    );
    expect(() => appNameFromConfig('{ "vars": { "APP_NAME": "  " } }', 'w.jsonc')).toThrow(
      /sets no vars\.APP_NAME/u,
    );
    expect(() => appNameFromConfig('{ "vars": { oops } }', 'w.jsonc')).toThrow(
      /^w\.jsonc does not parse: /u,
    );
  });

  it('reads the name a configuration file of this repository gives', () => {
    const text = readFileSync(path.join(ROOT, COMMITTED_CONFIG), 'utf8');
    const written = /"APP_NAME":\s*"(?<name>[^"]+)"/u.exec(text)?.groups?.['name'];
    expect(written).toBeDefined();
    expect(readAppName(COMMITTED_CONFIG)).toBe(written);
  });
});

describe('what the build writes under the name', () => {
  it('gives the SPA the name as import.meta.env.APP_NAME', () => {
    const define = appNameDefine(OTHER_NAME);
    expect(Object.keys(define)).toEqual(['import.meta.env.APP_NAME']);
    expect(define['import.meta.env.APP_NAME']).toBe('"Northwind Docs"');
  });

  it('titles index.html with the name, escaped, and leaves no placeholder', () => {
    const html = readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    expect(html.match(/\{\{APP_NAME\}\}/gu)).toEqual(['{{APP_NAME}}']);
    expect(html).toContain('<title>{{APP_NAME}}</title>');
    const named = namedHtml(html, 'Acme & Sons <Docs>');
    expect(named).toContain('<title>Acme &amp; Sons &lt;Docs&gt;</title>');
    expect(named).not.toContain('{{');
  });

  it('names the installed app in the manifest, beside what every deployment shares', () => {
    const text = webManifest(OTHER_NAME);
    expect(text).toContain('"name": "Northwind Docs"');
    expect(text).toContain('"short_name": "Northwind Docs"');
    expect(JSON.parse(text)).toEqual({
      name: OTHER_NAME,
      short_name: OTHER_NAME,
      description: 'Private, phone-first map of client network installs.',
      start_url: '/',
      scope: '/',
      display: 'standalone',
      background_color: '#f3f5f8',
      theme_color: '#2457d6',
      icons: [
        { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
        { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
      ],
    });
  });
});

describe('the plan matrix wrangler.hosted.jsonc ships', () => {
  it('climbs: each tier gives at least what the one below it does', () => {
    expect(planMatrixProblems(readPlanConfig().tiers)).toEqual([]);
  });

  it('is the packaging the paid service sells', () => {
    const { tiers, policy } = readPlanConfig();
    const [free, starter, pro, business] = planMatrix(tiers);
    expect(free).toMatchObject({
      tier: 'free',
      staffSeats: 1,
      fieldSeats: 0,
      properties: 3,
      shareLinks: 1,
      storage: { gb: 2, perSeat: false },
      madeWithFooter: true,
      support: { response: 'community', namedContact: false },
    });
    // The paid plans take any number of staff seats; the trial has five (2026-11-14).
    expect([starter, pro, business].map((plan) => plan?.staffSeats)).toEqual([null, null, null]);
    expect([tiers.starter.trialSeats, tiers.pro.trialSeats, tiers.business.trialSeats]).toEqual([
      5, 5, 5,
    ]);
    expect([pro?.fieldSeats, business?.fieldSeats]).toEqual([100, 1000]);
    // Starter keeps the Free plan's one live share link, as the owner confirmed.
    expect(starter?.shareLinks).toBe(1);
    expect(free?.features).not.toContain('competitor_imports');
    expect(starter?.features).toContain('competitor_imports');
    expect(starter?.storage).toEqual({ gb: 10, perSeat: true });
    // Targets one person can keep.
    expect(starter?.support).toEqual({ response: 'two_business_days', namedContact: false });
    expect(pro?.features).toEqual(expect.arrayContaining(['field_seats', 'competitor_imports']));
    // The MCP server is Pro and above.
    expect(
      [free, starter, pro, business].map((plan) => plan?.features.includes('mcp_server')),
    ).toEqual([false, false, true, true]);
    // Backups to the customer's own bucket are on every paid plan.
    expect(
      [free, starter, pro, business].map((plan) => plan?.features.includes('scheduled_backups')),
    ).toEqual([false, true, true, true]);
    expect(pro?.storage).toEqual({ gb: 50, perSeat: true });
    expect(pro?.support).toEqual({ response: 'one_business_day', namedContact: false });
    expect(business?.storage).toEqual({ gb: 150, perSeat: true });
    expect(business?.support).toEqual({ response: 'one_business_day', namedContact: true });
    expect([starter, pro, business].every((plan) => plan?.madeWithFooter === false)).toBe(true);
    expect(policy).toMatchObject({
      priceLockMonths: 24,
      priceRiseMaxPercent: 5,
      priceRiseNoticeDays: 90,
      foundingOrganizations: 100,
      moneyBackDays: 60,
      trialExtensionDays: 30,
      migrationHelp: { minSeats: 5 },
      supportEmail: 'support@cablefolio.com',
    });
  });

  it('gives the guide a value for every plan placeholder its plans page names', () => {
    const values = readPlanValues(OTHER_NAME, HOSTED_CONFIG) ?? {};
    expect(values).toMatchObject({
      STAFF_SEATS_FREE: 1,
      STAFF_SEATS_STARTER: 'any number of',
      TRIAL_SEATS_PRO: 5,
      PROPERTIES_FREE: 3,
      STORAGE_FREE: '2 GB',
      SUPPORT_CONTACT: 'support@cablefolio.com',
    });
    expect(values['POLICY_MONEY_BACK']).toContain('at support@cablefolio.com,');
    const page = readFileSync(path.join(ROOT, 'docs', 'guide', '15-plans-and-support.md'), 'utf8');
    const named = [...page.matchAll(/\{\{(?<name>[A-Z_]+)\}\}/gu)].map(
      (match) => match.groups?.['name'] ?? '',
    );
    const planNamed = named.filter((name) =>
      /^(?:SUPPORT|STORAGE|STAFF_SEATS|TRIAL_SEATS|PROPERTIES|SHARE_LINKS|POLICY)_/u.test(name),
    );
    expect(planNamed.length).toBeGreaterThan(0);
    expect(planNamed.filter((name) => !(name in values))).toEqual([]);
  });

  it('gives a self-hosted installation no plan values at all', () => {
    expect(readPlanValues(OTHER_NAME, COMMITTED_CONFIG)).toBeNull();
  });

  it('refuses a file without a valid matrix and policies', () => {
    expect(() => planConfigFromConfig('{ "vars": { "APP_NAME": "x" } }', 'w.jsonc')).toThrow(
      'w.jsonc sets no valid vars.PLAN_TIERS and vars.PLAN_POLICY',
    );
  });
});
