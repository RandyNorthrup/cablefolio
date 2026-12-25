// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { HOSTED_CONFIG } from '../../scripts/deploy-config.ts';
import { planPassages } from '../../scripts/plan-passages.ts';
import { readPlanValues } from '../../scripts/vite-app-name.ts';
import { type ArticleBlock, blockText, headingSlug, spansText } from '../../shared/article-body.ts';
import * as constants from '../../shared/constants.ts';
import {
  documentFromMarkdown,
  type DocumentSection,
  documentOutline,
  fillPlaceholders,
  guideSlug,
} from '../../shared/documents.ts';
import { SITE } from '../config.ts';
import { FORM_RETENTION_MONTHS, RATE_ROW_RETENTION_SECONDS, SITE_NAME } from '../constants.ts';
import {
  MONEY_BACK_DAYS,
  PLANS,
  PRICE_KEPT_ORGANISATIONS,
  PRICE_LOCK_MONTHS,
  PRICE_NOTICE_DAYS,
  PRICE_RISE_MAX_PERCENT,
  priceSummary,
  TRIAL_EXTENDED_DAYS,
} from '../content/plans.ts';

// The site reads the app's own documents — the in-app guide (docs/guide),
// the privacy notice and the accessibility statement (docs/) — from the same
// Markdown files, through the same pipeline the app's build uses
// (shared/documents.ts): placeholders filled from shared/constants.ts and the
// plans' configuration, then parsed in document mode. Nothing is copied into a second place.
//
// The site is the product's own, so its documents say "Cablefolio" whatever
// the app's deployment is called. A product-name placeholder is answered with
// that name ({{APP_NAME}}, or {{PRODUCT_NAME}}; any other unknown name still
// fails the build, as it does in the app), and a document written before the
// placeholder existed has its literal former name replaced. Either way no
// built page carries a placeholder or the former name; site/scripts/check.ts
// asserts both on every page.

/** The app's name before it was a setting; documents may still carry it literally. */
export const FORMER_NAME = 'Project Map';
/** The former name as Markdown may wrap it: across a line break as well as on one line. */
const FORMER_NAME_WRAPPED = /Project\s+Map/gu;
/** The placeholder names a document may use for the product's name. */
const NAME_PLACEHOLDERS = { APP_NAME: SITE_NAME, PRODUCT_NAME: SITE_NAME } as const;
const SECONDS_PER_HOUR = 3600;
/**
 * The site's own facts a site document may name ({{SUPPORT_EMAIL}} in the
 * legal pages), from the site's configuration, so the page and the setting
 * cannot disagree.
 */
const SITE_VALUES = {
  SITE_OWNER: SITE.owner,
  SUPPORT_EMAIL: SITE.supportEmail,
  SOURCE_URL: SITE.sourceUrl,
  SELF_HOSTING_URL: SITE.selfHostingUrl,
  SIGN_UP_STATUS: SITE.signupOpen
    ? 'Anybody can sign up.'
    : 'That service is not open yet; you can ask to be told when it is.',
  HOSTED_STATUS: SITE.signupOpen ? '' : 'The hosted service is not open yet.',
  LEGAL_STATE:
    SITE.legal.state === null
      ? 'the US state that this page will name before the service opens'
      : `the State of ${SITE.legal.state}`,
  POSTAL_ADDRESS:
    SITE.legal.postalAddress === null
      ? 'The postal address will be here before the service opens.'
      : `Postal address: ${SITE.legal.postalAddress}.`,
  TRIAL_DAYS: SITE.trialDays,
  FORM_RETENTION_MONTHS,
  RATE_ROW_RETENTION_HOURS: RATE_ROW_RETENTION_SECONDS / SECONDS_PER_HOUR,
  TRIAL_EXTENDED_DAYS,
  MONEY_BACK_DAYS,
  PRICE_LOCK_MONTHS,
  PRICE_RISE_MAX_PERCENT,
  PRICE_NOTICE_DAYS,
  PRICE_KEPT_ORGANIZATIONS: PRICE_KEPT_ORGANISATIONS,
  PRICE_SUMMARY: priceSummary(),
  SUPPORT_TARGETS: PLANS.map(
    (plan) => `${plan.name}: ${plan.support.replace(/^Email, /u, '')}`,
  ).join('; '),
} as const;
/**
 * The plans' figures and sentences the guide's Plans and support page names
 * ({{STAFF_SEATS_FREE}} …), read from the paid service's PLAN_TIERS and
 * PLAN_POLICY (wrangler.hosted.jsonc) as its app's build reads them
 * (scripts/vite-app-name.ts), so the help center and the app's guide say the
 * same figures.
 */
const PLAN_VALUES = readPlanValues(SITE_NAME, HOSTED_CONFIG);
const VALUES: Readonly<Record<string, unknown>> = {
  ...constants,
  ...NAME_PLACEHOLDERS,
  ...PLAN_VALUES,
  ...SITE_VALUES,
};

/** A document's source with its placeholders filled and the product named Cablefolio. */
export function fillSiteDocument(source: string): string {
  return fillPlaceholders(planPassages(source, true), VALUES).replaceAll(
    FORMER_NAME_WRAPPED,
    SITE_NAME,
  );
}

/** A Markdown document read for the site: the same shape the app's guide page has. */
export interface SiteDocument {
  /** The file it was read from, repository-relative. */
  readonly file: string;
  /** Its address segment: `03-ports-and-links.md` → `ports-and-links`. */
  readonly slug: string;
  readonly title: string;
  /** The opening paragraph, as plain text. */
  readonly summary: string;
  /** Its `##` sections, in order. */
  readonly sections: readonly DocumentSection[];
  readonly blocks: readonly ArticleBlock[];
}

const SECTION_LEVEL = 2;

/** Read one Markdown document for the site. */
export function readDocument(file: string, source: string): SiteDocument {
  const document = documentFromMarkdown(fillSiteDocument(source));
  return {
    file,
    slug: guideSlug(file),
    title: document.title,
    ...documentOutline(document),
    blocks: document.blocks,
  };
}

/** A how-to: one section of an article whose body is numbered steps. */
export interface HowTo {
  readonly name: string;
  readonly anchor: string;
  readonly steps: readonly string[];
}

/** The fewest steps a numbered list needs to count as a how-to. */
const MIN_HOWTO_STEPS = 2;

/** Every `##` section of a document that holds a numbered list, as a how-to (its first such list). */
export function howTos(blocks: readonly ArticleBlock[]): HowTo[] {
  const found: HowTo[] = [];
  let section: DocumentSection | null = null;
  let taken = false;
  for (const block of blocks) {
    if (block.kind === 'heading' && block.level === SECTION_LEVEL) {
      section = { slug: headingSlug(block.spans), title: spansText(block.spans) };
      taken = false;
    } else if (
      block.kind === 'ordered' &&
      section !== null &&
      !taken &&
      block.items.length >= MIN_HOWTO_STEPS
    ) {
      found.push({
        name: section.title,
        anchor: section.slug,
        steps: block.items.map((item) => spansText(item.spans)),
      });
      taken = true;
    }
  }
  return found;
}

/** A document's plain text, for the search index and the word count. */
export function documentText(blocks: readonly ArticleBlock[]): string {
  return blocks
    .map((block) => blockText(block))
    .join(' ')
    .replaceAll(/\s+/gu, ' ')
    .trim();
}

/** An FAQ document's questions: each `## Question` and the Markdown under it, up to the next. */
export function faqsFromMarkdown(source: string): { question: string; answer: string }[] {
  const lines = fillSiteDocument(source).replaceAll(/\r\n?/gu, '\n').split('\n');
  const faqs: { question: string; answer: string[] }[] = [];
  for (const line of lines) {
    const question = /^##\s+(?<question>.+)$/u.exec(line)?.groups?.['question'];
    if (question === undefined) {
      faqs.at(-1)?.answer.push(line);
    } else {
      faqs.push({ question: question.trim(), answer: [] });
    }
  }
  return faqs.map((faq) => ({ question: faq.question, answer: faq.answer.join('\n').trim() }));
}
