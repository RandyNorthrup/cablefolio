// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { guideSlug } from '../shared/documents.ts';
import { planPassages } from './plan-passages.ts';
import { markdownModule } from './vite-markdown.ts';

const GUIDE_DIR = path.join(import.meta.dirname, '..', 'docs', 'guide');
const PLANS_PAGE = '15-plans-and-support.md';

/** A guide page as a build with no plans has it. */
function withoutPlans(file: string): string {
  return planPassages(readFileSync(path.join(GUIDE_DIR, file), 'utf8'), false);
}

/** The module a build with no plans makes of a guide page. */
function moduleWithoutPlans(file: string): string | null {
  return markdownModule(
    `/docs/guide/${file}?document`,
    () => readFileSync(path.join(GUIDE_DIR, file), 'utf8'),
    'Wiring Book',
  );
}

describe('planPassages', () => {
  const source =
    'A field seat<!--plans-->, on Pro<!--/plans-->.\n\n<!--plans-->\n\n## Billing\n\n<!--/plans-->\n\nEnd.';

  it('keeps what is about plans, without its markers, where there are plans', () => {
    expect(planPassages(source, true)).toBe('A field seat, on Pro.\n\n\n\n## Billing\n\n\n\nEnd.');
  });

  it('leaves it out, in a line and by the section, where there are none', () => {
    expect(planPassages(source, false)).toBe('A field seat.\n\n\n\nEnd.');
  });

  it('refuses a passage with only one of its ends', () => {
    expect(() => planPassages('One <!--plans-->two', true)).toThrow('without its other half');
    expect(() => planPassages('One<!--/plans--> two', false)).toThrow('without its other half');
  });
});

describe('the guide of an installation with no plans', () => {
  const files = readdirSync(GUIDE_DIR).filter((file) => file.endsWith('.md'));

  it('leaves the plans page out whole, and every other page in', () => {
    const leftOut = files.filter((file) => moduleWithoutPlans(file) === 'export default null;');
    const kept = files.filter((file) =>
      moduleWithoutPlans(file)?.startsWith('export default {"title":'),
    );
    expect(leftOut).toEqual([PLANS_PAGE]);
    expect(kept).toEqual(files.filter((file) => file !== PLANS_PAGE));
  });

  it('names no plan, and links to no page that was left out', () => {
    const plan = /\bFree plan\b|\bStarter\b|\bPro\b|\bBusiness plan\b|\bper seat\b|\btrial\b/u;
    const link = `/help/${guideSlug(PLANS_PAGE)}`;
    const naming = files.filter((file) => {
      const text = withoutPlans(file);
      return plan.test(text) || text.includes(link);
    });
    expect(naming).toEqual([]);
  });
});
