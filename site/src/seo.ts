// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { spansText, parseArticle } from '../../shared/article-body.ts';
import { SITE } from '../config.ts';
import { SITE_NAME } from '../constants.ts';
import { CURRENCY, PLANS } from '../content/plans.ts';
import { absolute } from './paths.ts';
import type { Faq } from '../content/types.ts';
import type { HowTo } from './documents.ts';
import type { Crumb, JsonLd, Page } from './model.ts';

// The site's structured data (schema.org JSON-LD). Every page carries the
// Organization, the WebSite with its search action, the page itself, and its
// breadcrumb trail; pages add what they are: the SoftwareApplication (with
// its plans as offers, from site/content/plans.ts), an FAQPage where a page answers
// questions, a TechArticle for a help article, and a HowTo for each of its
// sections that is numbered steps. Nodes refer to each other by `@id`, so a
// page's graph is one connected description.

const ORGANIZATION_ID = absolute('/#organization');
const WEBSITE_ID = absolute('/#website');
const SOFTWARE_ID = absolute('/#software');
/** The search page's query parameter, which the WebSite's SearchAction fills in. */
export const SEARCH_QUERY_PARAMETER = 'q';
const LOGO_SIZE = 512;
const SOFTWARE_LICENSE_URL = 'https://www.gnu.org/licenses/agpl-3.0.html';
/** Nothing can be bought until sign-up opens, and the offers say so. */
const OFFER_AVAILABILITY = `https://schema.org/${SITE.signupOpen ? 'InStock' : 'OutOfStock'}`;

export function organization(): JsonLd {
  return {
    '@type': 'Organization',
    '@id': ORGANIZATION_ID,
    name: SITE_NAME,
    url: absolute('/'),
    logo: {
      '@type': 'ImageObject',
      url: absolute('/icons/icon-512.png'),
      width: LOGO_SIZE,
      height: LOGO_SIZE,
    },
    email: SITE.supportEmail,
    contactPoint: {
      '@type': 'ContactPoint',
      contactType: 'customer support',
      email: SITE.supportEmail,
      url: absolute('/support/'),
      availableLanguage: 'en',
    },
  };
}

export function website(description: string): JsonLd {
  return {
    '@type': 'WebSite',
    '@id': WEBSITE_ID,
    url: absolute('/'),
    name: SITE_NAME,
    description,
    inLanguage: 'en',
    publisher: { '@id': ORGANIZATION_ID },
    potentialAction: {
      '@type': 'SearchAction',
      target: {
        '@type': 'EntryPoint',
        urlTemplate: `${absolute('/help/search/')}?${SEARCH_QUERY_PARAMETER}={search_term_string}`,
      },
      'query-input': 'required name=search_term_string',
    },
  };
}

export function softwareApplication(
  description: string,
  features: readonly string[],
  screenshot: string,
): JsonLd {
  return {
    '@type': 'SoftwareApplication',
    '@id': SOFTWARE_ID,
    name: SITE_NAME,
    url: absolute('/'),
    description,
    applicationCategory: 'BusinessApplication',
    applicationSubCategory: 'Network documentation',
    operatingSystem: 'Web browser',
    license: SOFTWARE_LICENSE_URL,
    featureList: features,
    screenshot: absolute(screenshot),
    publisher: { '@id': ORGANIZATION_ID },
    offers: planOffers(),
  };
}

/** The plans as offers: the free plan, then each paid plan's monthly price per seat. */
export function planOffers(): JsonLd {
  const url = absolute('/pricing/');
  const prices = PLANS.map((plan) => plan.monthly);
  return {
    '@type': 'AggregateOffer',
    priceCurrency: CURRENCY,
    lowPrice: '0',
    highPrice: String(Math.max(...prices)),
    offerCount: PLANS.length + 1,
    offers: [
      {
        '@type': 'Offer',
        name: `${SITE_NAME} Free`,
        price: '0',
        priceCurrency: CURRENCY,
        availability: OFFER_AVAILABILITY,
        url,
      },
      ...PLANS.map((plan) => ({
        '@type': 'Offer',
        name: `${SITE_NAME} ${plan.name}`,
        price: String(plan.monthly),
        priceCurrency: CURRENCY,
        availability: OFFER_AVAILABILITY,
        url,
        priceSpecification: {
          '@type': 'UnitPriceSpecification',
          price: plan.monthly,
          priceCurrency: CURRENCY,
          unitText: 'per staff seat per month',
          billingDuration: 'P1M',
        },
      })),
    ],
  };
}

/** Home, the parents, then the page itself. */
export function breadcrumbList(path: string, name: string, crumbs: readonly Crumb[]): JsonLd {
  const trail = [{ name: 'Home', path: '/' }, ...crumbs, { name, path }];
  return {
    '@type': 'BreadcrumbList',
    '@id': `${absolute(path)}#breadcrumb`,
    itemListElement: trail.map((crumb, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: crumb.name,
      item: absolute(crumb.path),
    })),
  };
}

export function webPage(
  page: Pick<Page, 'path' | 'name' | 'description' | 'crumbs'>,
  lastmod: string,
): JsonLd {
  return {
    '@type': 'WebPage',
    '@id': absolute(page.path),
    url: absolute(page.path),
    name: page.name,
    description: page.description,
    inLanguage: 'en',
    dateModified: lastmod,
    isPartOf: { '@id': WEBSITE_ID },
    ...(page.path === '/' ? {} : { breadcrumb: { '@id': `${absolute(page.path)}#breadcrumb` } }),
  };
}

/** Markdown as plain text: what an answer or a step says, markup removed. */
export function plainText(markdown: string): string {
  return parseArticle(markdown, { document: true })
    .map((block) => {
      switch (block.kind) {
        case 'paragraph':
        case 'quote': {
          return block.lines.map((line) => spansText(line)).join(' ');
        }
        case 'bullets':
        case 'ordered': {
          return block.items.map((item) => spansText(item.spans)).join('; ');
        }
        case 'code': {
          return block.text;
        }
        case 'heading': {
          return spansText(block.spans);
        }
      }
    })
    .join(' ')
    .trim();
}

export function faqPage(path: string, faqs: readonly Faq[]): JsonLd {
  return {
    '@type': 'FAQPage',
    '@id': `${absolute(path)}#faq`,
    mainEntity: faqs.map((faq) => ({
      '@type': 'Question',
      name: faq.question,
      acceptedAnswer: { '@type': 'Answer', text: plainText(faq.answer) },
    })),
  };
}

export interface ArticleFacts {
  readonly path: string;
  readonly headline: string;
  readonly description: string;
  readonly section: string;
  readonly lastmod: string;
  readonly wordCount: number;
}

export function techArticle(article: ArticleFacts): JsonLd {
  return {
    '@type': 'TechArticle',
    '@id': `${absolute(article.path)}#article`,
    headline: article.headline,
    description: article.description,
    url: absolute(article.path),
    mainEntityOfPage: { '@id': absolute(article.path) },
    articleSection: article.section,
    dateModified: article.lastmod,
    wordCount: article.wordCount,
    inLanguage: 'en',
    author: { '@id': ORGANIZATION_ID },
    publisher: { '@id': ORGANIZATION_ID },
    about: { '@id': SOFTWARE_ID },
  };
}

export function howTo(path: string, steps: HowTo): JsonLd {
  const url = `${absolute(path)}#${steps.anchor}`;
  return {
    '@type': 'HowTo',
    '@id': `${url}-howto`,
    name: steps.name,
    url,
    step: steps.steps.map((text, index) => ({
      '@type': 'HowToStep',
      position: index + 1,
      text,
      url,
    })),
  };
}
