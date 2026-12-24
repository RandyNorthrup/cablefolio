// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Icon } from '../../../src/components/Icon.tsx';
import { FEATURES } from '../../content/features.ts';
import { HELP_DIR } from '../../content/kb.ts';
import { DEFINITION, HOME, OPEN_SOURCE, TESTIMONIALS } from '../../content/pages.ts';
import { COMMERCIAL_TERMS } from '../../content/plans.ts';
import { primaryScreenFile } from '../../content/screens.ts';
import { SOLUTIONS } from '../../content/solutions.ts';
import { faqsFromMarkdown } from '../documents.ts';
import {
  CardGrid,
  Checklist,
  ClosingCta,
  CtaButtons,
  FaqList,
  Screenshot,
} from '../render/parts.tsx';
import { faqPage, softwareApplication } from '../seo.ts';
import { bullets, faqMarkdown, heading, linkList, twin } from '../twin.ts';
import type { BuildContext } from '../context.ts';
import type { PageDraft } from '../model.ts';

// The home page: what Cablefolio is in one sentence, the reasons it
// exists, that it is open source and can be run by anybody, every feature area, who it is for, the questions people ask first
// (the head of the help center's FAQ, from its one file), and the call to
// action.

const FAQ_FILE = `${HELP_DIR}/faq.md`;
/** The feature pages the home page shows beside a picture, after the cards. */
const SHOWCASE = ['floor-plans-and-topology', 'ports-and-cable-runs', 'reports'] as const;

export function homePage(context: BuildContext): PageDraft {
  const faqs = faqsFromMarkdown(context.read(FAQ_FILE)).slice(0, HOME.faqCount);
  const featureCards = FEATURES.map((feature) => ({
    title: feature.name,
    text: feature.summary,
    href: `/features/${feature.slug}/`,
    icon: feature.icon,
  }));
  const solutionCards = SOLUTIONS.map((solution) => ({
    title: solution.name,
    text: solution.summary,
    href: `/solutions/${solution.slug}/`,
    icon: solution.icon,
  }));
  const showcase = SHOWCASE.map((slug) => {
    const feature = FEATURES.find((each) => each.slug === slug);
    if (feature === undefined) {
      throw new Error(`The home page shows the feature "${slug}", which does not exist`);
    }
    return feature;
  });
  return {
    path: '/',
    title: HOME.title,
    name: 'Cablefolio',
    description: HOME.description,
    group: 'Product',
    kicker: 'Network documentation',
    crumbs: [],
    sources: [
      'site/content/pages.ts',
      'site/content/features.ts',
      'site/content/solutions.ts',
      FAQ_FILE,
    ],
    indexable: true,
    jsonLd: [
      softwareApplication(
        DEFINITION,
        FEATURES.map((feature) => feature.name),
        `/${primaryScreenFile('rack')}`,
      ),
      faqPage('/', faqs),
    ],
    body: (resolve) => (
      <>
        <section className="hero" aria-labelledby="hero-title">
          <div className="container hero-inner">
            <div className="hero-copy">
              <p className="kicker">Network and low-voltage documentation</p>
              <h1 id="hero-title">{HOME.heading}</h1>
              <p className="lead">{DEFINITION}</p>
              <CtaButtons
                cta={context.cta}
                secondary={{ label: 'See the features', href: '/features/' }}
              />
            </div>
            <div className="hero-media">
              <Screenshot name="rack" screens={context.screens} priority />
              <Screenshot name="phone-cable-run" screens={context.screens} />
            </div>
          </div>
        </section>
        <section className="band values" aria-label="Why Cablefolio">
          <ul className="container value-list">
            {HOME.values.map((value) => (
              <li key={value.title} className="value">
                <span className="value-icon" aria-hidden="true">
                  <Icon name={value.icon} size="1.5rem" />
                </span>
                <h2>{value.title}</h2>
                <p>{value.body}</p>
              </li>
            ))}
          </ul>
        </section>
        <section className="container section" aria-labelledby="open-source-title">
          <h2 id="open-source-title">{OPEN_SOURCE.heading}</h2>
          <p className="section-lead">{OPEN_SOURCE.lead}</p>
          <Checklist items={OPEN_SOURCE.points} label="Running Cablefolio yourself" />
          {OPEN_SOURCE.links.map((link) => (
            <p key={link.href}>
              <a className="more" href={link.href} rel="noopener">
                {link.label}
              </a>
            </p>
          ))}
        </section>
        <section className="container section" aria-labelledby="features-title">
          <h2 id="features-title">Everything a site needs, in one record</h2>
          <p className="section-lead">
            {FEATURES.length} areas, one model: client → property → room → rack, devices, ports, and
            cable runs.
          </p>
          <CardGrid cards={featureCards} label="Feature areas" heading="h3" />
        </section>
        <section className="band terms" aria-labelledby="terms-title">
          <div className="container terms-inner">
            <h2 id="terms-title">Fair terms on the paid service</h2>
            <Checklist items={COMMERCIAL_TERMS} label="Commercial terms" inline />
            <p>
              <a className="more" href="/pricing/">
                See the plans
              </a>
            </p>
          </div>
        </section>
        {showcase.map((feature, index) => (
          <section
            key={feature.slug}
            className={`container showcase${index % 2 === 1 ? ' showcase-flip' : ''}`}
            aria-labelledby={`showcase-${feature.slug}`}
          >
            <div className="showcase-copy">
              <h2 id={`showcase-${feature.slug}`}>{feature.name}</h2>
              <p>{feature.lead}</p>
              <p>
                <a className="more" href={`/features/${feature.slug}/`}>
                  More about {feature.name.toLowerCase()}
                </a>
              </p>
            </div>
            <Screenshot name={feature.screen} screens={context.screens} />
          </section>
        ))}
        <section className="container section" aria-labelledby="solutions-title">
          <h2 id="solutions-title">Built for the people who install and look after networks</h2>
          <CardGrid cards={solutionCards} label="Who Cablefolio is for" heading="h3" />
        </section>
        <section className="container section" aria-labelledby="evidence-title">
          <h2 id="evidence-title">Engineering you can see</h2>
          <ul className="evidence">
            {HOME.evidence.map((entry) => (
              <li key={entry.href}>
                <a href={entry.href}>{entry.title}</a>
                <p>{entry.body}</p>
              </li>
            ))}
          </ul>
        </section>
        {TESTIMONIALS.length === 0 ? null : (
          <section className="container section" aria-labelledby="stories-title">
            <h2 id="stories-title">What teams say</h2>
            <ul className="quotes">
              {TESTIMONIALS.map((entry) => (
                <li key={entry.name}>
                  <blockquote>
                    <p>{entry.quote}</p>
                  </blockquote>
                  <p>
                    {entry.name}, {entry.role}, {entry.company}
                  </p>
                </li>
              ))}
            </ul>
          </section>
        )}
        <div className="container section">
          <FaqList faqs={faqs} resolve={resolve} title="Common questions" />
          <p>
            <a className="more" href="/help/faq/">
              All questions and answers
            </a>
          </p>
        </div>
        <ClosingCta cta={context.cta} title="Document your next site in Cablefolio." />
      </>
    ),
    markdown: (resolve) =>
      twin([
        heading(1, 'Cablefolio'),
        `> ${DEFINITION}`,
        heading(2, HOME.heading),
        bullets(HOME.values.map((value) => `**${value.title}.** ${value.body}`)),
        heading(2, OPEN_SOURCE.heading),
        OPEN_SOURCE.lead,
        bullets(OPEN_SOURCE.points),
        linkList(OPEN_SOURCE.links),
        heading(2, 'Fair terms on the paid service'),
        bullets(COMMERCIAL_TERMS),
        heading(2, 'Features'),
        linkList(
          FEATURES.map((feature) => ({
            label: feature.name,
            href: `/features/${feature.slug}/`,
            text: feature.summary,
          })),
        ),
        heading(2, 'Who it is for'),
        linkList(
          SOLUTIONS.map((solution) => ({
            label: solution.name,
            href: `/solutions/${solution.slug}/`,
            text: solution.summary,
          })),
        ),
        heading(2, 'Engineering you can see'),
        linkList(
          HOME.evidence.map((entry) => ({
            label: entry.title,
            href: entry.href,
            text: entry.body,
          })),
        ),
        faqMarkdown(faqs, resolve, 'Common questions'),
        heading(2, context.cta.label),
        linkList([{ label: context.cta.label, href: context.cta.href, text: context.cta.note }]),
      ]),
  };
}
