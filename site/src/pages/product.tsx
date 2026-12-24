// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { COMPARED_ON, COMPARISONS } from '../../content/comparisons.ts';
import { FEATURES } from '../../content/features.ts';
import { DEFINITION } from '../../content/pages.ts';
import { primaryScreenFile } from '../../content/screens.ts';
import { SOLUTIONS } from '../../content/solutions.ts';
import { articlePath } from '../kb.ts';
import { tableMarkdown } from '../markdown.ts';
import {
  CardGrid,
  Checklist,
  ClosingCta,
  CopySections,
  CtaButtons,
  FaqList,
  PageHeader,
  RelatedLinks,
  Screenshot,
} from '../render/parts.tsx';
import { faqPage, softwareApplication } from '../seo.ts';
import { bullets, faqMarkdown, heading, linkList, sectionsMarkdown, twin } from '../twin.ts';
import type { Comparison, Feature, Solution } from '../../content/types.ts';
import type { BuildContext } from '../context.ts';
import type { Crumb, PageDraft } from '../model.ts';

// The product pages: the features index and one page per feature area, the
// solutions index and one page per audience, and the comparisons. Each page
// opens with its one-sentence lead, carries its FAQ as FAQPage data, and
// links sideways to the related features, the solutions, and the help
// articles that hold the steps.

const BRAND = ' | Cablefolio';
/** How many feature pages a comparison links to in its aside. */
const FEATURES_ON_COMPARE = 4;
const FEATURES_CRUMB: Crumb = { name: 'Features', path: '/features/' };
const SOLUTIONS_CRUMB: Crumb = { name: 'Solutions', path: '/solutions/' };
const COMPARE_CRUMB: Crumb = { name: 'Compare', path: '/compare/' };

function featureBySlug(slug: string): Feature {
  const feature = FEATURES.find((each) => each.slug === slug);
  if (feature === undefined) {
    throw new Error(`No feature page "${slug}"`);
  }
  return feature;
}

function articleTitle(context: BuildContext, slug: string): string {
  const article = context.articles.find((each) => each.slug === slug);
  if (article === undefined) {
    throw new Error(`No help article "${slug}"`);
  }
  return article.title;
}

export function featuresIndex(context: BuildContext): PageDraft {
  const cards = FEATURES.map((feature) => ({
    title: feature.name,
    text: feature.summary,
    href: `/features/${feature.slug}/`,
    icon: feature.icon,
  }));
  return {
    path: '/features/',
    title: `Features: racks, ports, cable runs, floor plans, labels, and more${BRAND}`,
    name: 'Features',
    description:
      'Every feature of Cablefolio’s network documentation software: rack elevations, patch panels and cable runs, floor plans and topology, QR and NFC labels, the offline field app, the client portal, handover reports, audit walks, the API, and the credential vault.',
    group: 'Product',
    kicker: 'Features',
    crumbs: [],
    sources: ['site/content/features.ts'],
    indexable: true,
    jsonLd: [
      softwareApplication(
        DEFINITION,
        FEATURES.map((feature) => feature.name),
        `/${primaryScreenFile('dashboard')}`,
      ),
    ],
    body: () => (
      <>
        <PageHeader
          kicker="Features"
          title="Everything a network install needs, in one record"
          lead={DEFINITION}
        >
          <CtaButtons cta={context.cta} />
        </PageHeader>
        <div className="container section">
          <CardGrid cards={cards} label="Feature areas" />
        </div>
        <div className="container section">
          <Screenshot name="dashboard" screens={context.screens} />
        </div>
        <ClosingCta cta={context.cta} title="See it on your own sites." />
      </>
    ),
    markdown: () =>
      twin([
        heading(1, 'Cablefolio features'),
        `> ${DEFINITION}`,
        linkList(
          FEATURES.map((feature) => ({
            label: feature.name,
            href: `/features/${feature.slug}/`,
            text: feature.lead,
          })),
        ),
      ]),
  };
}

function featurePage(context: BuildContext, feature: Feature): PageDraft {
  const path = `/features/${feature.slug}/`;
  const related = feature.related.map((slug) => featureBySlug(slug));
  const solutions = SOLUTIONS.filter((solution) => solution.features.includes(feature.slug));
  const articles = feature.articles.map((slug) => ({
    href: articlePath(slug),
    label: articleTitle(context, slug),
  }));
  return {
    path,
    title: `${feature.title}${BRAND}`,
    name: feature.name,
    description: feature.description,
    group: 'Product',
    kicker: 'Feature',
    crumbs: [FEATURES_CRUMB],
    sources: ['site/content/features.ts'],
    indexable: true,
    jsonLd: [faqPage(path, feature.faq)],
    body: (resolve) => (
      <>
        <PageHeader kicker="Feature" title={feature.name} lead={feature.lead}>
          <Checklist items={feature.highlights} label={`${feature.name}: highlights`} />
          <CtaButtons cta={context.cta} />
        </PageHeader>
        <div className="container section">
          <Screenshot name={feature.screen} screens={context.screens} priority />
        </div>
        <div className="container prose-layout">
          <article className="prose">
            <CopySections sections={feature.sections} resolve={resolve} />
            <FaqList faqs={feature.faq} resolve={resolve} />
          </article>
          <aside className="aside">
            <RelatedLinks title="How-to guides" links={articles} />
            <RelatedLinks
              title="Related features"
              links={related.map((each) => ({ href: `/features/${each.slug}/`, label: each.name }))}
            />
            {solutions.length === 0 ? null : (
              <RelatedLinks
                title="Who it is for"
                links={solutions.map((each) => ({
                  href: `/solutions/${each.slug}/`,
                  label: each.name,
                }))}
              />
            )}
          </aside>
        </div>
        <ClosingCta
          cta={context.cta}
          title={`See ${feature.name.toLowerCase()} on your own sites.`}
        />
      </>
    ),
    markdown: (resolve) =>
      twin([
        heading(1, feature.name),
        `> ${feature.lead}`,
        bullets(feature.highlights),
        sectionsMarkdown(feature.sections, resolve),
        faqMarkdown(feature.faq, resolve),
        heading(2, 'How-to guides'),
        linkList(articles),
        heading(2, 'Related features'),
        linkList(
          related.map((each) => ({
            label: each.name,
            href: `/features/${each.slug}/`,
            text: each.summary,
          })),
        ),
      ]),
  };
}

export function featurePages(context: BuildContext): PageDraft[] {
  return [featuresIndex(context), ...FEATURES.map((feature) => featurePage(context, feature))];
}

function solutionPage(context: BuildContext, solution: Solution): PageDraft {
  const path = `/solutions/${solution.slug}/`;
  const features = solution.features.map((slug) => featureBySlug(slug));
  return {
    path,
    title: `${solution.title}${BRAND}`,
    name: solution.name,
    description: solution.description,
    group: 'Solutions',
    kicker: 'Solution',
    crumbs: [SOLUTIONS_CRUMB],
    sources: ['site/content/solutions.ts'],
    indexable: true,
    jsonLd: [faqPage(path, solution.faq)],
    body: (resolve) => (
      <>
        <PageHeader
          kicker={`For ${solution.name.toLowerCase()}`}
          title={solution.title}
          lead={solution.lead}
        >
          <CtaButtons cta={context.cta} />
        </PageHeader>
        <div className="container section">
          <Screenshot name={solution.screen} screens={context.screens} priority />
        </div>
        <div className="container prose-layout">
          <article className="prose">
            <section className="copy-section" aria-labelledby="problems">
              <h2 id="problems">Sound familiar?</h2>
              <ul>
                {solution.problems.map((problem) => (
                  <li key={problem}>{problem}</li>
                ))}
              </ul>
            </section>
            <CopySections sections={solution.sections} resolve={resolve} />
            <FaqList faqs={solution.faq} resolve={resolve} />
          </article>
          <aside className="aside">
            <RelatedLinks
              title="Features that matter most"
              links={features.map((each) => ({
                href: `/features/${each.slug}/`,
                label: each.name,
              }))}
            />
            <RelatedLinks
              title="Compare"
              links={COMPARISONS.map((each) => ({
                href: `/compare/${each.slug}/`,
                label: `vs ${each.other}`,
              }))}
            />
          </aside>
        </div>
        <ClosingCta cta={context.cta} title="Bring your next site into Cablefolio." />
      </>
    ),
    markdown: (resolve) =>
      twin([
        heading(1, solution.title),
        `> ${solution.lead}`,
        heading(2, 'Sound familiar?'),
        bullets(solution.problems),
        sectionsMarkdown(solution.sections, resolve),
        faqMarkdown(solution.faq, resolve),
        heading(2, 'Features that matter most'),
        linkList(
          features.map((each) => ({
            label: each.name,
            href: `/features/${each.slug}/`,
            text: each.summary,
          })),
        ),
      ]),
  };
}

export function solutionPages(context: BuildContext): PageDraft[] {
  const index: PageDraft = {
    path: '/solutions/',
    title: `Solutions for MSPs, cabling contractors, IT teams, and AV integrators${BRAND}`,
    name: 'Solutions',
    description:
      'What Cablefolio does for managed service providers, structured-cabling and low-voltage contractors, in-house IT teams, and AV and security integrators who document the networks they install.',
    group: 'Solutions',
    kicker: 'Solutions',
    crumbs: [],
    sources: ['site/content/solutions.ts'],
    indexable: true,
    jsonLd: [],
    body: () => (
      <>
        <PageHeader
          kicker="Solutions"
          title="Built for the people who install and look after networks"
          lead="Cablefolio is built for MSPs, cabling and low-voltage contractors, in-house IT teams, and AV and security integrators: anyone who has to know which port goes where."
        />
        <div className="container section">
          <CardGrid
            cards={SOLUTIONS.map((solution) => ({
              title: solution.name,
              text: solution.lead,
              href: `/solutions/${solution.slug}/`,
              icon: solution.icon,
            }))}
            label="Solutions"
          />
        </div>
        <ClosingCta cta={context.cta} title="Find out what it does for your team." />
      </>
    ),
    markdown: () =>
      twin([
        heading(1, 'Cablefolio solutions'),
        linkList(
          SOLUTIONS.map((solution) => ({
            label: solution.name,
            href: `/solutions/${solution.slug}/`,
            text: solution.lead,
          })),
        ),
      ]),
  };
  return [index, ...SOLUTIONS.map((solution) => solutionPage(context, solution))];
}

function comparisonTable(comparison: Comparison) {
  return (
    <div className="table-scroll">
      <table className="compare-table">
        <caption>Cablefolio and {comparison.other}, side by side</caption>
        <thead>
          <tr>
            <th scope="col">Topic</th>
            <th scope="col">Cablefolio</th>
            <th scope="col">{comparison.other.replace(/^./u, (first) => first.toUpperCase())}</th>
          </tr>
        </thead>
        <tbody>
          {comparison.rows.map((row) => (
            <tr key={row.topic}>
              <th scope="row">{row.topic}</th>
              <td>{row.cablefolio}</td>
              <td>{row.other}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function comparisonPage(context: BuildContext, comparison: Comparison): PageDraft {
  const path = `/compare/${comparison.slug}/`;
  const name = `Cablefolio vs ${comparison.other}`;
  return {
    path,
    title: `${comparison.title}${BRAND}`,
    name,
    description: comparison.description,
    group: 'Compare',
    kicker: 'Compare',
    crumbs: [COMPARE_CRUMB],
    sources: ['site/content/comparisons.ts'],
    indexable: true,
    jsonLd: [faqPage(path, comparison.faq)],
    body: (resolve) => (
      <>
        <PageHeader kicker="Compare" title={name} lead={comparison.lead} />
        <div className="container section">{comparisonTable(comparison)}</div>
        <div className="container prose-layout">
          <article className="prose">
            <CopySections sections={comparison.sections} resolve={resolve} />
            <FaqList faqs={comparison.faq} resolve={resolve} />
            {comparison.facts.length === 0 ? null : (
              <section className="copy-section facts" aria-labelledby="facts">
                <h2 id="facts">What {comparison.other}’s public pages say</h2>
                <ul>
                  {comparison.facts.map((fact) => (
                    <li key={fact.text}>
                      {fact.text}{' '}
                      <span className="fact-source">
                        Source:{' '}
                        <a href={fact.source.url} rel="noopener">
                          {fact.source.name}
                        </a>
                        , read <time dateTime={fact.read}>{fact.read}</time>.
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            <section className="copy-section sources" aria-labelledby="sources">
              <h2 id="sources">Sources</h2>
              <p>
                These are the public pages behind what this page says about {comparison.other}, read
                on <time dateTime={COMPARED_ON}>{COMPARED_ON}</time>. Product names are their
                owners’ trademarks. If something here is out of date, tell us at the{' '}
                <a href="/support/">support page</a> and we will correct it.
              </p>
              <ul>
                {comparison.sources.map((source) => (
                  <li key={source.url}>
                    <a href={source.url} rel="noopener">
                      {source.name}
                    </a>
                  </li>
                ))}
              </ul>
            </section>
          </article>
          <aside className="aside">
            <RelatedLinks
              title="Other comparisons"
              links={COMPARISONS.filter((each) => each.slug !== comparison.slug).map((each) => ({
                href: `/compare/${each.slug}/`,
                label: `vs ${each.other}`,
              }))}
            />
            <RelatedLinks
              title="Explore the features"
              links={FEATURES.slice(0, FEATURES_ON_COMPARE).map((each) => ({
                href: `/features/${each.slug}/`,
                label: each.name,
              }))}
            />
          </aside>
        </div>
        <ClosingCta cta={context.cta} title="See how Cablefolio fits your team." />
      </>
    ),
    markdown: (resolve) =>
      twin([
        heading(1, name),
        `> ${comparison.lead}`,
        tableMarkdown(
          ['Topic', 'Cablefolio', comparison.other],
          comparison.rows.map((row) => [row.topic, row.cablefolio, row.other]),
        ),
        sectionsMarkdown(comparison.sections, resolve),
        faqMarkdown(comparison.faq, resolve),
        comparison.facts.length === 0
          ? null
          : [
              heading(2, `What ${comparison.other}’s public pages say`),
              comparison.facts
                .map(
                  (fact) =>
                    `- ${fact.text} Source: [${fact.source.name}](${fact.source.url}), read ${fact.read}.`,
                )
                .join('\n'),
            ].join('\n\n'),
        heading(2, 'Sources'),
        linkList(comparison.sources.map((source) => ({ label: source.name, href: source.url }))),
      ]),
  };
}

export function comparePages(context: BuildContext): PageDraft[] {
  const index: PageDraft = {
    path: '/compare/',
    title: `Compare Cablefolio with spreadsheets, Visio, NetBox, IT Glue, and Hudu${BRAND}`,
    name: 'Compare',
    description:
      'How Cablefolio compares with spreadsheets and Visio, NetBox, and IT Glue and Hudu for network and cabling documentation: what each is built for, and where Cablefolio fits beside it.',
    group: 'Compare',
    kicker: 'Compare',
    crumbs: [],
    sources: ['site/content/comparisons.ts'],
    indexable: true,
    jsonLd: [],
    body: () => (
      <>
        <PageHeader
          kicker="Compare"
          title="How Cablefolio compares"
          lead="Each of these tools was built for something. These pages say what that is, with links you can check, and where Cablefolio fits beside it."
        />
        <div className="container section">
          <ul className="cards" aria-label="Comparisons">
            {COMPARISONS.map((comparison) => (
              <li key={comparison.slug} className="card">
                <h2 className="card-title">
                  <a href={`/compare/${comparison.slug}/`}>Cablefolio vs {comparison.other}</a>
                </h2>
                <p>{comparison.summary}</p>
              </li>
            ))}
          </ul>
        </div>
        <ClosingCta cta={context.cta} title="Try it on a real site." />
      </>
    ),
    markdown: () =>
      twin([
        heading(1, 'Compare Cablefolio'),
        linkList(
          COMPARISONS.map((comparison) => ({
            label: `Cablefolio vs ${comparison.other}`,
            href: `/compare/${comparison.slug}/`,
            text: comparison.lead,
          })),
        ),
      ]),
  };
  return [index, ...COMPARISONS.map((comparison) => comparisonPage(context, comparison))];
}
