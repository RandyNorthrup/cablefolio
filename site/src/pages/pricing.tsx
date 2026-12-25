// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Icon } from '../../../src/components/Icon.tsx';
import { SITE } from '../../config.ts';
import { FEATURES } from '../../content/features.ts';
import { DEFINITION, OPEN_SOURCE } from '../../content/pages.ts';
import {
  COST_EXAMPLE,
  COST_EXAMPLE_SEATS,
  dollars,
  FIELD_SEAT,
  FREE_PLAN,
  PLAN_FEATURES,
  PLAN_NAMES,
  PLANS,
  POLICIES,
  PRICING_FAQ,
  seatsLabel,
  storageLabel,
} from '../../content/plans.ts';
import { primaryScreenFile } from '../../content/screens.ts';
import { tableMarkdown } from '../markdown.ts';
import { Checklist, ClosingCta, CtaButtons, FaqList, PageHeader } from '../render/parts.tsx';
import { faqPage, softwareApplication } from '../seo.ts';
import { bullets, faqMarkdown, heading, linkList, twin } from '../twin.ts';
import type { DatedFact } from '../../content/types.ts';
import type { BuildContext } from '../context.ts';
import type { PageDraft } from '../model.ts';

// The pricing page, from site/content/plans.ts (which mirrors the hosted plan
// matrix and its prices): the free plan and the three paid tiers with a
// monthly/annual switch that needs no script (two radio buttons and a :has()
// rule; without it the monthly prices show), the field seat, how to run it
// yourself for nothing, what each plan includes, the policies, what a year
// costs a three-technician MSP against two incumbents' dated prices, and the
// FAQ.

const INCLUDED = 'Included';
const NOT_INCLUDED = 'Not included';

function Mark({ included }: { readonly included: boolean }) {
  return included ? (
    <span className="yes">
      <Icon name="check" size="1.1rem" />
      <span className="visually-hidden">{INCLUDED}</span>
    </span>
  ) : (
    <span className="no">
      <span aria-hidden="true">—</span>
      <span className="visually-hidden">{NOT_INCLUDED}</span>
    </span>
  );
}

function Sources({ facts }: { readonly facts: readonly DatedFact[] }) {
  return (
    <>
      {facts.map((fact) => (
        <span key={fact.text} className="fact-source">
          {' '}
          {fact.text} Source:{' '}
          <a href={fact.source.url} rel="noopener">
            {fact.source.name}
          </a>
          , read <time dateTime={fact.read}>{fact.read}</time>.
        </span>
      ))}
    </>
  );
}

function factsMarkdown(facts: readonly DatedFact[]): string {
  return facts
    .map(
      (fact) =>
        `${fact.text} Source: [${fact.source.name}](${fact.source.url}), read ${fact.read}.`,
    )
    .join(' ');
}

export function pricingPage(context: BuildContext): PageDraft {
  const trialLine = context.waitlist
    ? `When sign-up opens, every new team will start with a ${String(SITE.trialDays)}-day free trial of Pro. No card needed.`
    : `Every new team starts with a ${String(SITE.trialDays)}-day free trial of Pro. No card needed.`;
  const fieldSeat = `Field seats: ${dollars(FIELD_SEAT.monthly)} a month or ${dollars(FIELD_SEAT.annual)} a year, on Pro and Business, for the people who capture on site — ${FIELD_SEAT.capture}.`;
  const opening = context.waitlist
    ? 'These are the prices of the hosted service, which is not open yet. '
    : '';
  const lead = `${opening}You pay for the staff seats you use, monthly or annually. Client portal sign-ins never take a seat. ${trialLine} Or run Cablefolio yourself: it is open source, and free with every feature on.`;
  return {
    path: '/pricing/',
    title: 'Pricing: Free, Starter, Pro, and Business plans | Cablefolio',
    name: 'Pricing',
    description: `Cablefolio pricing: run it yourself for free, with every feature on, or use the hosted service: a free plan, then Starter, Pro, and Business from ${dollars(PLANS[0]?.monthly ?? 0)} per seat a month, with no long-term contract and no minimum.`,
    group: 'Product',
    kicker: 'Pricing',
    crumbs: [],
    sources: ['site/content/plans.ts'],
    indexable: true,
    jsonLd: [
      softwareApplication(
        DEFINITION,
        FEATURES.map((feature) => feature.name),
        `/${primaryScreenFile('dashboard')}`,
      ),
      faqPage('/pricing/', PRICING_FAQ),
    ],
    body: (resolve) => (
      <>
        <PageHeader
          kicker="Pricing"
          title="Simple per-seat pricing, no long-term contract"
          lead={lead}
        >
          <CtaButtons cta={context.cta} />
        </PageHeader>
        <section className="container section pricing" aria-labelledby="plans-title">
          <h2 id="plans-title" className="visually-hidden">
            Plans
          </h2>
          <fieldset className="billing">
            <legend>Billing</legend>
            <input
              className="billing-input"
              type="radio"
              name="billing"
              id="billing-monthly"
              value="monthly"
              defaultChecked
            />
            <label className="billing-option" htmlFor="billing-monthly">
              Monthly
            </label>
            <input
              className="billing-input"
              type="radio"
              name="billing"
              id="billing-annual"
              value="annual"
            />
            <label className="billing-option" htmlFor="billing-annual">
              Annual — 2 months free
            </label>
          </fieldset>
          <ul className="plans" aria-label="Plans">
            <li className="plan">
              <div className="plan-name">
                <h3>{FREE_PLAN.name}</h3>
              </div>
              <p className="plan-for">{FREE_PLAN.forWhom}</p>
              <p className="plan-price">
                <span className="price-amount">$0</span>
              </p>
              <Checklist items={FREE_PLAN.limits} label="Free plan limits" />
              <p className="plan-support">Support: {FREE_PLAN.support}</p>
              <a className="button button-secondary" href={context.cta.href}>
                {context.cta.label}
              </a>
            </li>
            {PLANS.map((plan) => (
              <li key={plan.name} className={`plan${plan.trial ? ' plan-featured' : ''}`}>
                <div className="plan-name">
                  <h3>{plan.name}</h3>
                  {plan.trial ? <p className="plan-badge">Free trial plan</p> : null}
                </div>
                <p className="plan-for">{plan.forWhom}</p>
                <p className="plan-price">
                  <span className="price-monthly">
                    <span className="price-amount">{dollars(plan.monthly)}</span> per seat a month
                  </span>
                  <span className="price-annual">
                    <span className="price-amount">{dollars(plan.annual)}</span> per seat a year
                  </span>
                </p>
                <dl className="plan-facts">
                  <div>
                    <dt>Staff seats</dt>
                    <dd>{seatsLabel(plan)}</dd>
                  </div>
                  <div>
                    <dt>Storage</dt>
                    <dd>{storageLabel(plan)}</dd>
                  </div>
                  <div>
                    <dt>Client portal</dt>
                    <dd>{plan.name === 'Starter' ? NOT_INCLUDED : 'Unlimited, free'}</dd>
                  </div>
                </dl>
                <p className="plan-support">Support: {plan.support}</p>
                <a
                  className={`button ${plan.trial ? 'button-primary' : 'button-secondary'}`}
                  href={context.cta.href}
                >
                  {context.cta.label}
                </a>
              </li>
            ))}
          </ul>
          <p className="field-seat">
            <Icon name="phone" size="1.1rem" /> {fieldSeat}
          </p>
        </section>
        <section className="band terms" aria-labelledby="open-source-title">
          <div className="container terms-inner">
            <h2 id="open-source-title">{OPEN_SOURCE.heading}</h2>
            <p>{OPEN_SOURCE.lead}</p>
            <Checklist items={OPEN_SOURCE.points} label="Running Cablefolio yourself" />
            {OPEN_SOURCE.links.map((link) => (
              <p key={link.href}>
                <a className="more" href={link.href} rel="noopener">
                  {link.label}
                </a>
              </p>
            ))}
          </div>
        </section>
        <section className="container section" aria-labelledby="matrix-title">
          <h2 id="matrix-title">What each plan includes</h2>
          <div className="table-scroll">
            <table className="plan-table">
              <caption>Features, seats, storage, and support by paid plan</caption>
              <thead>
                <tr>
                  <th scope="col">Features</th>
                  {PLAN_NAMES.map((name) => (
                    <th key={name} scope="col">
                      {name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {PLAN_FEATURES.map((row) => (
                  <tr key={row.features}>
                    <th scope="row">{row.features}</th>
                    {PLAN_NAMES.map((name) => (
                      <td key={name}>
                        <Mark included={row.included[name]} />
                      </td>
                    ))}
                  </tr>
                ))}
                <tr>
                  <th scope="row">Storage per staff seat, pooled</th>
                  {PLANS.map((plan) => (
                    <td key={plan.name}>{`${String(plan.storageGbPerSeat)} GB`}</td>
                  ))}
                </tr>
                <tr>
                  <th scope="row">Staff seats</th>
                  {PLANS.map((plan) => (
                    <td key={plan.name}>{seatsLabel(plan)}</td>
                  ))}
                </tr>
                <tr>
                  <th scope="row">Support, with our target for a first reply</th>
                  {PLANS.map((plan) => (
                    <td key={plan.name}>{plan.support}</td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
          <p className="table-note">Client portal sign-ins never take a seat. {trialLine}</p>
        </section>
        <section className="container section" aria-labelledby="policies-title">
          <div className="prose">
            <h2 id="policies-title">Our pricing promises</h2>
            <Checklist items={POLICIES} label="Pricing policies" />
          </div>
        </section>
        <section className="container section" aria-labelledby="cost-title">
          <h2 id="cost-title">What a year costs a team of {COST_EXAMPLE_SEATS}</h2>
          <div className="table-scroll">
            <table className="cost-table">
              <caption>
                A {COST_EXAMPLE_SEATS}-technician MSP for one year, at the published prices each
                line names
              </caption>
              <thead>
                <tr>
                  <th scope="col">Product</th>
                  <th scope="col">How it adds up</th>
                  <th scope="col">A year</th>
                </tr>
              </thead>
              <tbody>
                {COST_EXAMPLE.map((line) => (
                  <tr key={line.product}>
                    <th scope="row">{line.product}</th>
                    <td>
                      {line.reckoning}.
                      <Sources facts={line.facts} />
                    </td>
                    <td>{dollars(line.yearly)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="table-note">
            Other products’ prices are as the page named beside each one showed them on the day
            noted. They may have changed since.
          </p>
        </section>
        <div className="container section">
          <div className="prose">
            <FaqList faqs={PRICING_FAQ} resolve={resolve} title="Pricing questions" />
          </div>
        </div>
        <ClosingCta cta={context.cta} title="Find the plan that fits your team." />
      </>
    ),
    markdown: (resolve) =>
      twin([
        heading(1, 'Cablefolio pricing'),
        `> ${lead}`,
        [heading(2, FREE_PLAN.name), `${FREE_PLAN.forWhom} $0.`, bullets(FREE_PLAN.limits)].join(
          '\n\n',
        ),
        ...PLANS.map((plan) =>
          [
            heading(2, plan.name),
            plan.forWhom,
            [
              `- ${dollars(plan.monthly)} per seat a month, or ${dollars(plan.annual)} per seat a year`,
              `- Staff seats: ${seatsLabel(plan)}`,
              `- Storage: ${storageLabel(plan)}`,
              `- Support: ${plan.support}`,
              ...(plan.trial ? ['- The free trial runs on this plan'] : []),
            ].join('\n'),
          ].join('\n\n'),
        ),
        fieldSeat,
        heading(2, OPEN_SOURCE.heading),
        OPEN_SOURCE.lead,
        bullets(OPEN_SOURCE.points),
        linkList(OPEN_SOURCE.links),
        heading(2, 'What each plan includes'),
        tableMarkdown(
          ['Features', ...PLAN_NAMES],
          [
            ...PLAN_FEATURES.map((row) => [
              row.features,
              ...PLAN_NAMES.map((name) => (row.included[name] ? '✓' : '—')),
            ]),
            [
              'Storage per staff seat, pooled',
              ...PLANS.map((plan) => `${String(plan.storageGbPerSeat)} GB`),
            ],
            ['Staff seats', ...PLANS.map((plan) => seatsLabel(plan))],
            ['Support, with our target for a first reply', ...PLANS.map((plan) => plan.support)],
          ],
        ),
        heading(2, 'Our pricing promises'),
        bullets(POLICIES),
        heading(2, `What a year costs a team of ${String(COST_EXAMPLE_SEATS)}`),
        tableMarkdown(
          ['Product', 'How it adds up', 'A year'],
          COST_EXAMPLE.map((line) => [
            line.product,
            `${line.reckoning}. ${factsMarkdown(line.facts)}`.trim(),
            dollars(line.yearly),
          ]),
        ),
        faqMarkdown(PRICING_FAQ, resolve, 'Pricing questions'),
      ]),
  };
}
