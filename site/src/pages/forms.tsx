// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Icon } from '../../../src/components/Icon.tsx';
import { SITE } from '../../config.ts';
import {
  COMPANY_MAX_LENGTH,
  EMAIL_MAX_LENGTH,
  HONEYPOT_FIELD,
  MESSAGE_MAX_LENGTH,
  MESSAGE_MIN_LENGTH,
  NAME_MAX_LENGTH,
  ROLE_MAX_LENGTH,
  SUPPORT_PATH,
  TURNSTILE_ACTION,
  WAITLIST_PATH,
} from '../../constants.ts';
import { FREE_PLAN, PLANS, PRICE_KEPT_ORGANISATIONS } from '../../content/plans.ts';
import { CONTACT_TOPICS, type ContactTopic } from '../../worker/schemas.ts';
import { Checklist, PageHeader, RelatedLinks } from '../render/parts.tsx';
import { bullets, heading, linkList, twin } from '../twin.ts';
import type { BuildContext } from '../context.ts';
import type { PageDraft } from '../model.ts';
import type { ReactNode } from 'react';

// The two pages with a form: early access (the waitlist, built only while
// sign-up is not open) and contact support. Each form is plain HTML that
// names every field, with the limits the Worker's schemas enforce
// (site/worker/schemas.ts) as attributes; site/client/forms.ts sends it as
// JSON, shows each field's error beside it, and announces the result. The
// spam check needs a script, which the page says in words when scripts are
// off, offering the support address instead.

const BRAND = ' | Cablefolio';

const TOPIC_LABELS: Readonly<Record<ContactTopic, string>> = {
  support: 'Help with Cablefolio',
  sales: 'Plans and buying',
  security: 'Security (including vulnerability reports)',
  privacy: 'Privacy and your data',
  other: 'Something else',
};

interface FieldProps {
  readonly form: string;
  readonly name: string;
  readonly label: string;
  readonly required?: boolean;
  readonly hint?: string;
  readonly children: (props: { id: string; describedBy: string }) => ReactNode;
}

/** A labeled field with its hint and the place its error is written. */
function Field({ form, name, label, required = false, hint, children }: FieldProps) {
  const id = `${form}-${name}`;
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  return (
    <div className="field">
      <label htmlFor={id}>
        {label}{' '}
        {required ? (
          <span className="required">(required)</span>
        ) : (
          <span className="optional">(optional)</span>
        )}
      </label>
      {hint === undefined ? null : (
        <p className="field-hint" id={hintId}>
          {hint}
        </p>
      )}
      {children({ id, describedBy: hint === undefined ? errorId : `${hintId} ${errorId}` })}
      <p className="field-error" id={errorId} data-error-for={name} hidden />
    </div>
  );
}

/** The parts every form shares: status, error summary, honeypot, spam check, and the no-script note. */
function FormFrame({
  form,
  action,
  turnstileAction,
  submit,
  children,
}: {
  readonly form: string;
  readonly action: string;
  readonly turnstileAction: string;
  readonly submit: string;
  readonly children: ReactNode;
}) {
  return (
    <form className="site-form" data-form={form} action={action} method="post" noValidate>
      <div className="error-summary" data-error-summary tabIndex={-1} hidden>
        <h2 id={`${form}-errors`}>There is a problem</h2>
        <ul aria-labelledby={`${form}-errors`} />
      </div>
      {children}
      <div className="honeypot" aria-hidden="true">
        <label htmlFor={`${form}-${HONEYPOT_FIELD}`}>Leave this field empty</label>
        <input
          id={`${form}-${HONEYPOT_FIELD}`}
          name={HONEYPOT_FIELD}
          type="text"
          tabIndex={-1}
          autoComplete="off"
        />
      </div>
      <div className="turnstile" data-turnstile data-action={turnstileAction} />
      <p className="form-note" data-forms-unavailable hidden>
        The spam check is not available right now, so this form cannot be sent. Email{' '}
        <a href={`mailto:${SITE.supportEmail}`}>{SITE.supportEmail}</a> instead.
      </p>
      <noscript>
        <p className="form-note">
          This form needs JavaScript for its spam check. Email{' '}
          <a href={`mailto:${SITE.supportEmail}`}>{SITE.supportEmail}</a> instead.
        </p>
      </noscript>
      <button type="submit" className="button button-primary">
        {submit}
      </button>
      <p className="form-status" role="status" data-form-status />
      <p className="form-privacy">
        We use what you send only to answer you, as the <a href="/privacy/">privacy policy</a> says.
      </p>
    </form>
  );
}

function waitlistPage(context: BuildContext): PageDraft {
  const benefits = [
    'First access when the hosted service opens',
    `A chance to be among the first ${String(PRICE_KEPT_ORGANISATIONS)} organizations, who keep their price`,
    `A ${String(SITE.trialDays)}-day free trial of Pro, no card needed`,
  ];
  return {
    path: WAITLIST_PATH,
    title: `Join early access${BRAND}`,
    name: 'Join early access',
    description:
      'Join Cablefolio early access: hear first when the hosted service opens, with network and low-voltage documentation for MSPs, IT teams, and cabling contractors. Or run it yourself today.',
    group: 'Product',
    kicker: 'Early access',
    crumbs: [],
    sources: ['site/src/pages/forms.tsx'],
    indexable: true,
    form: true,
    jsonLd: [],
    body: () => (
      <>
        <PageHeader
          kicker="Early access"
          title="Join Cablefolio early access"
          lead="The hosted service is not open yet. Leave your email and you will hear first when it is. You do not have to wait: Cablefolio is open source, and you can run it yourself today."
        />
        <div className="container form-layout">
          <FormFrame
            form="waitlist"
            action="/api/waitlist"
            turnstileAction={TURNSTILE_ACTION.waitlist}
            submit={context.cta.label}
          >
            <Field form="waitlist" name="email" label="Work email" required>
              {({ id, describedBy }) => (
                <input
                  id={id}
                  name="email"
                  type="email"
                  autoComplete="email"
                  required
                  maxLength={EMAIL_MAX_LENGTH}
                  aria-describedby={describedBy}
                />
              )}
            </Field>
            <Field form="waitlist" name="company" label="Company">
              {({ id, describedBy }) => (
                <input
                  id={id}
                  name="company"
                  type="text"
                  autoComplete="organization"
                  maxLength={COMPANY_MAX_LENGTH}
                  aria-describedby={describedBy}
                />
              )}
            </Field>
            <Field
              form="waitlist"
              name="role"
              label="Your role"
              hint="For example: MSP owner, cabling project manager, IT manager."
            >
              {({ id, describedBy }) => (
                <input
                  id={id}
                  name="role"
                  type="text"
                  autoComplete="organization-title"
                  maxLength={ROLE_MAX_LENGTH}
                  aria-describedby={describedBy}
                />
              )}
            </Field>
          </FormFrame>
          <aside className="aside">
            <h2>What you get</h2>
            <Checklist items={benefits} label="Early access benefits" />
            <RelatedLinks
              title="While you wait"
              links={[
                { href: SITE.selfHostingUrl, label: 'Run it yourself' },
                { href: '/features/', label: 'Explore the features' },
                { href: '/pricing/', label: 'See the plans' },
                {
                  href: '/help/how-to-document-a-network/',
                  label: 'How to document a client network',
                },
              ]}
            />
          </aside>
        </div>
      </>
    ),
    markdown: () =>
      twin([
        heading(1, 'Join Cablefolio early access'),
        `The hosted service is not open yet. Join early access on this page to hear first when it is. You do not have to wait: Cablefolio is open source, and you can [run it yourself](${SITE.selfHostingUrl}) today.`,
        heading(2, 'What you get'),
        bullets(benefits),
        `Prefer email? Write to ${SITE.supportEmail}.`,
      ]),
  };
}

function supportPage(): PageDraft {
  const selfHelp = [
    {
      href: '/help/',
      label: 'Help center',
      text: 'the complete guide, the same one the app carries',
    },
    {
      href: `${SITE.sourceUrl}/discussions`,
      label: 'Discussions on GitHub',
      text: 'questions about using Cablefolio, or running it yourself',
    },
    { href: '/help/faq/', label: 'Frequently asked questions' },
    { href: '/help/troubleshooting/', label: 'Troubleshooting' },
    { href: '/help/getting-started/', label: 'Getting started' },
  ];
  return {
    path: SUPPORT_PATH,
    title: `Contact support${BRAND}`,
    name: 'Contact support',
    description: `Get help with Cablefolio: search the help center first, then write to us here or at ${SITE.supportEmail}. The target for a first reply is one business day on every paid plan.`,
    group: 'Company',
    kicker: 'Support',
    crumbs: [],
    sources: ['site/src/pages/forms.tsx'],
    indexable: true,
    form: true,
    jsonLd: [],
    body: () => (
      <>
        <PageHeader
          kicker="Support"
          title="Contact support"
          lead="Most answers are in the help center. For anything else, write to us: a person who works on Cablefolio reads every message and answers."
        />
        <div className="container form-layout">
          <FormFrame
            form="contact"
            action="/api/contact"
            turnstileAction={TURNSTILE_ACTION.contact}
            submit="Send message"
          >
            <Field form="contact" name="name" label="Your name" required>
              {({ id, describedBy }) => (
                <input
                  id={id}
                  name="name"
                  type="text"
                  autoComplete="name"
                  required
                  maxLength={NAME_MAX_LENGTH}
                  aria-describedby={describedBy}
                />
              )}
            </Field>
            <Field form="contact" name="email" label="Email" required>
              {({ id, describedBy }) => (
                <input
                  id={id}
                  name="email"
                  type="email"
                  autoComplete="email"
                  required
                  maxLength={EMAIL_MAX_LENGTH}
                  aria-describedby={describedBy}
                />
              )}
            </Field>
            <Field form="contact" name="topic" label="Topic" required>
              {({ id, describedBy }) => (
                <select
                  id={id}
                  name="topic"
                  required
                  defaultValue="support"
                  aria-describedby={describedBy}
                >
                  {CONTACT_TOPICS.map((topic) => (
                    <option key={topic} value={topic}>
                      {TOPIC_LABELS[topic]}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <Field
              form="contact"
              name="message"
              label="Message"
              required
              hint={`What you were doing, what you expected, and what happened. At least ${String(MESSAGE_MIN_LENGTH)} characters.`}
            >
              {({ id, describedBy }) => (
                <textarea
                  id={id}
                  name="message"
                  required
                  rows={7}
                  minLength={MESSAGE_MIN_LENGTH}
                  maxLength={MESSAGE_MAX_LENGTH}
                  aria-describedby={describedBy}
                />
              )}
            </Field>
          </FormFrame>
          <aside className="aside">
            <h2>Try these first</h2>
            <RelatedLinks title="Self-service" links={selfHelp} />
            <h2>Email</h2>
            <p>
              <Icon name="mail" size="1rem" />{' '}
              <a href={`mailto:${SITE.supportEmail}`}>{SITE.supportEmail}</a>
            </p>
            <h2>Response targets</h2>
            <ul className="targets">
              {PLANS.map((plan) => (
                <li key={plan.name}>
                  <strong>{plan.name}:</strong> {plan.support.replace(/^Email, /u, '')}
                </li>
              ))}
              <li>
                <strong>{FREE_PLAN.name}:</strong> {FREE_PLAN.support.toLowerCase()}
              </li>
            </ul>
            <h2>Security reports</h2>
            <p>
              Found a vulnerability? The{' '}
              <a href="/security/#report-a-vulnerability">security page</a> says how to report it
              privately.
            </p>
          </aside>
        </div>
      </>
    ),
    markdown: () =>
      twin([
        heading(1, 'Contact Cablefolio support'),
        'Most answers are in the help center. For anything else, use the form on this page or email the address below; a person who works on Cablefolio answers.',
        heading(2, 'Response targets'),
        bullets([
          ...PLANS.map((plan) => `${plan.name}: ${plan.support}`),
          `${FREE_PLAN.name}: ${FREE_PLAN.support}`,
        ]),
        heading(2, 'Try these first'),
        linkList(selfHelp),
        heading(2, 'Email'),
        SITE.supportEmail,
      ]),
  };
}

export function formPages(context: BuildContext): PageDraft[] {
  return [...(context.waitlist ? [waitlistPage(context)] : []), supportPage()];
}
