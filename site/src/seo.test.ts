// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { ogCardHtml } from './og.ts';
import {
  breadcrumbList,
  faqPage,
  howTo,
  plainText,
  softwareApplication,
  techArticle,
  website,
} from './seo.ts';

describe('the structured data', () => {
  it('describes the website with a search action into the help search', () => {
    expect(website('What it is')).toMatchObject({
      '@type': 'WebSite',
      potentialAction: {
        '@type': 'SearchAction',
        target: { urlTemplate: 'https://cablefolio.com/help/search/?q={search_term_string}' },
        'query-input': 'required name=search_term_string',
      },
    });
  });

  it('describes the software with every plan as an offer, from the free plan to the dearest seat', () => {
    const software = softwareApplication('What it is', ['Racks'], '/screens/rack-light-1440.webp');
    expect(software).toMatchObject({
      '@type': 'SoftwareApplication',
      applicationCategory: 'BusinessApplication',
      offers: {
        '@type': 'AggregateOffer',
        priceCurrency: 'USD',
        lowPrice: '0',
        highPrice: '39',
        offerCount: 4,
      },
    });
    expect(software['screenshot']).toBe('https://cablefolio.com/screens/rack-light-1440.webp');
    const offers = (software['offers'] as { offers: { name: string; price: string }[] }).offers;
    expect(offers.map((offer) => `${offer.name} ${offer.price}`)).toEqual([
      'Cablefolio Free 0',
      'Cablefolio Starter 15',
      'Cablefolio Pro 25',
      'Cablefolio Business 39',
    ]);
  });

  it('writes a breadcrumb from Home through the parents to the page', () => {
    const trail = breadcrumbList('/help/offline/', 'Offline', [
      { name: 'Help center', path: '/help/' },
    ]);
    expect(trail['itemListElement']).toEqual([
      { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://cablefolio.com/' },
      {
        '@type': 'ListItem',
        position: 2,
        name: 'Help center',
        item: 'https://cablefolio.com/help/',
      },
      {
        '@type': 'ListItem',
        position: 3,
        name: 'Offline',
        item: 'https://cablefolio.com/help/offline/',
      },
    ]);
  });

  it('answers FAQ questions in plain text, and numbers a how-to’s steps', () => {
    const faq = faqPage('/pricing/', [
      { question: 'Trial?', answer: 'Yes, **14 days**. See [pricing](/pricing/).' },
    ]);
    expect(faq['mainEntity']).toEqual([
      {
        '@type': 'Question',
        name: 'Trial?',
        acceptedAnswer: { '@type': 'Answer', text: 'Yes, 14 days. See pricing.' },
      },
    ]);
    const steps = howTo('/help/offline/', {
      name: 'Keep it',
      anchor: 'keep-it',
      steps: ['Open', 'Press'],
    });
    expect(steps).toMatchObject({
      '@type': 'HowTo',
      url: 'https://cablefolio.com/help/offline/#keep-it',
    });
    expect(steps['step']).toHaveLength(2);
    expect(plainText('- one\n- two')).toBe('one; two');
  });

  it('describes a help article as a TechArticle by the organization', () => {
    expect(
      techArticle({
        path: '/help/offline/',
        headline: 'Offline',
        description: 'd',
        section: 'Field work',
        lastmod: '2026-11-13',
        wordCount: 649,
      }),
    ).toMatchObject({
      '@type': 'TechArticle',
      articleSection: 'Field work',
      dateModified: '2026-11-13',
      wordCount: 649,
    });
  });
});

describe('ogCardHtml', () => {
  it('draws the brand, the kicker, the name, a shortened description, and the address, escaped', () => {
    const card = ogCardHtml({
      name: 'Racks <and> elevations',
      kicker: 'Feature',
      path: '/features/racks-and-elevations/',
      description: `${'word '.repeat(60)}end`,
    });
    expect(card).toContain('Racks &lt;and&gt; elevations');
    expect(card).toContain('cablefolio.com/features/racks-and-elevations/');
    expect(card).toContain('…</p>');
    expect(card).not.toContain(' end</p>');
    const short = ogCardHtml({
      name: 'Home',
      kicker: 'Network documentation',
      path: '/',
      description: 'Short.',
    });
    expect(short).toContain('<p>Short.</p>');
    expect(short).toContain('>cablefolio.com</div>');
    expect(short).toContain('font-size:76px');
  });
});
