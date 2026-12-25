// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link } from 'wouter';
import { formatDay } from '../../shared/date-format.ts';
import { midSentence } from '../../shared/mid-sentence.ts';
import { formatFigure, formatMoney } from '../../shared/number-format.ts';
import {
  policySentences,
  staffSeatSentence,
  storageSentence,
  supportSentence,
} from '../../shared/plan-matrix.ts';
import {
  BILLING_INTERVAL_LABELS,
  type BillingCheckout,
  describeFieldSeats,
  describeSeats,
  type FieldPrice,
  INCLUDED_FEATURE_LABELS,
  type Organization,
  PAID_PLAN_TIERS,
  type PlanCatalog,
  type PlanChange,
  type PlanPrice,
  PLAN_TIER_LABELS,
  type PlanStanding,
  type PublicPlan,
} from '../../shared/schemas/organization.ts';
import { describeApiFailure } from '../api/http.ts';
import {
  identityKeys,
  useChangePlan,
  useExtendTrial,
  useOpenBillingPortal,
  useOrganization,
  usePlanCatalog,
  usePlanChangePreview,
  usePlanPrices,
  useStartCheckout,
} from '../api/identity.ts';
import { APP_NAME } from '../app-name.ts';
import { ConfirmSheet } from '../components/ConfirmSheet.tsx';
import { PageHeader } from '../components/PageHeader.tsx';
import { Section } from '../components/Section.tsx';
import { StatusMessage } from '../components/StatusMessage.tsx';
import { useDocumentTitle } from '../hooks/use-document-title.ts';
import { t } from '../i18n/index.ts';
import { BILLING_HREF } from '../settings/sections.ts';
import buttons from '../styles/buttons.module.css';
import surfaces from '../styles/surfaces.module.css';
import styles from './BillingPage.module.css';
import { QueryState } from './query-state.tsx';

// Billing, an owner's or admin's section of Settings: the organization's tier
// and where it stands, its staff and field seats in use and paid for, when its
// trial or paid period ends (and the trial's one extension), its support
// target, the two ways to Stripe — Checkout to subscribe, under what renewing
// and canceling mean, and the Billing Portal to manage the card and the
// invoices, or opened straight at canceling — moving to another plan once
// subscribed, which the app does itself after showing what it costs (Stripe's
// portal cannot move a subscription that has field seats too), every plan
// compared, and the policies the service publishes (price lock, money-back,
// migration help), the last two from the Worker's one configuration
// (PLAN_TIERS, PLAN_POLICY). Each asks the Worker for a session with `fetch`
// and sends the browser there; Stripe brings it back to /billing/success or
// /billing/cancel. Each plan's price per seat is read from its Stripe Price and
// shown beside its buttons (none is shown when Stripe cannot be read, and the
// buttons still work); taxes and what is due today are shown on Stripe's own
// page before anything is paid. Where billing is not set up (no Stripe keys, as
// on a self-hosted install) the section says so and offers nothing; the
// installation's own organization is never billed.

/** Where the organization stands, in words for the Status line. */
const STANDING_LABELS: Readonly<Record<PlanStanding, string>> = {
  unbilled: 'Not billed',
  free: 'Free — nothing to pay',
  trial: 'On trial',
  active: 'Active',
  grace: 'Payment overdue — everything still works',
  trial_ended: 'Trial ended — read-only until it subscribes or fits the Free plan',
  overdue: 'Unpaid — read-only until the bill is paid',
  cancelled: 'Canceled — read-only',
};

/** The statuses of a subscription that has ended: the organization may subscribe again. */
const ENDED_STATUSES: ReadonlySet<string> = new Set(['canceled', 'incomplete_expired']);

/** No subscription, or one that has ended or never began: the organization may subscribe. */
function canSubscribe(organization: Organization): boolean {
  const { status } = organization.billing;
  return status === null || ENDED_STATUSES.has(status);
}

/**
 * The dates that matter now: the trial's end (the subscription's own while it
 * is on Stripe's trial, which is then its period's end too), the period's, the
 * grace period's, and how long a canceled organization's data is kept.
 */
function datesOf(organization: Organization): { readonly term: string; readonly day: string }[] {
  const { billing, trialEndsAt } = organization;
  const trialing = billing.status === 'trialing';
  const dates: { term: string; day: string }[] = [];
  if (trialEndsAt !== null) {
    dates.push({
      term: trialing && billing.cancelAtPeriodEnd ? 'Ends' : 'Trial ends',
      day: formatDay(trialEndsAt),
    });
  }
  if (billing.periodEnd !== null && !trialing && !canSubscribe(organization)) {
    dates.push({
      term: billing.cancelAtPeriodEnd ? 'Ends' : 'Renews',
      day: formatDay(billing.periodEnd),
    });
  }
  if (billing.standing === 'grace' && billing.graceEndsAt !== null) {
    dates.push({ term: 'Read-only from', day: formatDay(billing.graceEndsAt) });
  }
  if (billing.keptUntil !== null) {
    dates.push({ term: 'Data kept until', day: formatDay(billing.keptUntil) });
  }
  return dates;
}

/** A term and its value in the plan's facts, kept together in the grid. */
function Fact({ term, children }: { readonly term: string; readonly children: string }) {
  return (
    <div className={styles['pair']}>
      <dt>{term}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function PlanFacts({
  organization,
  catalog,
}: {
  readonly organization: Organization;
  readonly catalog: PlanCatalog | undefined;
}) {
  const { billing, tier } = organization;
  const interval =
    billing.interval === null ? '' : `, ${midSentence(BILLING_INTERVAL_LABELS[billing.interval])}`;
  const field = describeFieldSeats(organization);
  const support = catalog?.plans.find((plan) => plan.tier === tier)?.support;
  return (
    <dl className={styles['facts']}>
      <dt>{t('plan_view.plan')}</dt>
      <dd>{tier === null ? 'The installation’s own' : `${PLAN_TIER_LABELS[tier]}${interval}`}</dd>
      <dt>{t('connect_form.status')}</dt>
      <dd>{STANDING_LABELS[billing.standing]}</dd>
      <dt>{t('billing_page.seats')}</dt>
      <dd>{describeSeats(organization)}</dd>
      {field === null ? null : <Fact term="Field seats">{field}</Fact>}
      {datesOf(organization).map((date) => (
        <Fact key={date.term} term={date.term}>
          {date.day}
        </Fact>
      ))}
      {support === undefined ? null : <Fact term="Support">{supportSentence(support)}</Fact>}
      {billing.founding && billing.subscriberNumber !== null ? (
        <Fact term="Price">
          {`Kept for as long as you stay subscribed: founding organization no. ${String(billing.subscriberNumber)}`}
        </Fact>
      ) : null}
    </dl>
  );
}

/** The trial's one extension, offered before subscribing while it would add days. */
function TrialExtension({ until }: { readonly until: string }) {
  const extend = useExtendTrial();
  return (
    <div className={styles['extension']}>
      <p>
        {t('billing_page.need_longer_to_decide_extend')} <strong>{formatDay(until)}</strong>.
      </p>
      <button
        className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
        type="button"
        disabled={extend.isPending}
        onClick={() => {
          extend.mutate();
        }}
      >
        {extend.isPending ? 'Extending…' : 'Extend the trial'}
      </button>
      {extend.isError ? (
        <StatusMessage tone="error">{describeApiFailure(extend.error)}</StatusMessage>
      ) : null}
    </div>
  );
}

/** "$15.00 / seat / month": what a seat costs a period, where its Price is a flat amount. */
function priceText(price: PlanPrice | FieldPrice): string | null {
  return price.unitAmount === null
    ? null
    : `${formatMoney(price.unitAmount, price.currency)} / seat / ${price.interval}`;
}

/** A plan's prices per seat, one for each interval with a flat amount. */
function PlanPrices({ prices }: { readonly prices: readonly (PlanPrice | FieldPrice)[] }) {
  const shown = prices.flatMap((price) => {
    const text = priceText(price);
    return text === null ? [] : [{ interval: price.interval, text }];
  });
  return shown.length === 0 ? null : (
    <p className={`${surfaces['facts'] ?? ''} ${surfaces['dotted'] ?? ''}`}>
      {shown.map((price) => (
        <span key={price.interval}>{price.text}</span>
      ))}
    </p>
  );
}

/** "Pro, yearly": a plan and how it is paid. */
function planName({ tier, interval }: BillingCheckout): string {
  return `${PLAN_TIER_LABELS[tier]}, ${midSentence(BILLING_INTERVAL_LABELS[interval])}`;
}

interface PlanOffersProps {
  readonly organization: Organization;
  /** What a button does with the plan it names: "Subscribe to Pro, yearly". */
  readonly action: 'billing_page.move_to' | 'billing_page.subscribe_to';
  readonly disabled: boolean;
  readonly onChoose: (offer: BillingCheckout) => void;
}

/**
 * The plans sold here, a row each, with its price per seat and a button for each
 * way to pay; the one the organization pays for now is marked instead.
 */
function PlanOffers({ organization, action, disabled, onChoose }: PlanOffersProps) {
  // The prices are Stripe's; while they load, or when Stripe cannot be read,
  // the rows show none and the buttons still work.
  const listed = usePlanPrices().data;
  const prices = listed?.prices ?? [];
  const fieldPrices = listed?.fieldPrices ?? [];
  const { offers, interval } = organization.billing;
  const tiers = PAID_PLAN_TIERS.filter((tier) => offers.some((offer) => offer.tier === tier));
  const held = (offer: BillingCheckout) =>
    organization.tier === offer.tier && interval === offer.interval;
  return (
    <ul className={surfaces['rows']} aria-label={t('billing_page.plans')}>
      {tiers.map((tier) => (
        <li key={tier} className={surfaces['row']}>
          <div className={surfaces['row-lines']}>
            <p className={surfaces['row-name']}>
              {PLAN_TIER_LABELS[tier]}
              {interval !== null && held({ tier, interval }) ? (
                <span className={surfaces['chip']}>
                  {`${t('billing_page.your_plan')}, ${midSentence(BILLING_INTERVAL_LABELS[interval])}`}
                </span>
              ) : null}
            </p>
            <PlanPrices prices={prices.filter((price) => price.tier === tier)} />
          </div>
          <span className={surfaces['row-actions']}>
            {offers
              .filter((offer) => offer.tier === tier && !held(offer))
              .map((offer) => (
                <button
                  key={offer.interval}
                  className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
                  type="button"
                  disabled={disabled}
                  aria-label={t(action, { plan: planName(offer) })}
                  onClick={() => {
                    onChoose(offer);
                  }}
                >
                  {BILLING_INTERVAL_LABELS[offer.interval]}
                </button>
              ))}
          </span>
        </li>
      ))}
      {fieldPrices.length === 0 ? null : (
        <li className={surfaces['row']}>
          <div className={surfaces['row-lines']}>
            <p className={surfaces['row-name']}>{t('billing_page.field_seats')}</p>
            <PlanPrices prices={fieldPrices} />
            <p className={surfaces['facts']}>{t('billing_page.capture_only_on_the_plans')}</p>
          </div>
        </li>
      )}
    </ul>
  );
}

/**
 * Subscribe: each plan's buttons go to Stripe's Checkout. That a plan renews by
 * itself, for how much, and how it is canceled is said before them and set off
 * from the rest, where it cannot be missed on the way to paying.
 */
function Subscribe({ organization }: { readonly organization: Organization }) {
  const checkout = useStartCheckout();
  return (
    <Section title={t('billing_page.subscribe')}>
      <p className={surfaces['lead']}>
        {t('billing_page.choose_a_plan_and_how')}
        {organization.trialEndsAt === null
          ? null
          : ' The rest of your trial carries over, and no card is needed until it ends.'}
      </p>
      <p className={surfaces['page-note']} role="note">
        <strong>{t('billing_page.renews_automatically')}</strong> {t('billing_page.renewal_terms')}
      </p>
      <PlanOffers
        organization={organization}
        action="billing_page.subscribe_to"
        disabled={checkout.isPending}
        onChoose={(offer) => {
          checkout.mutate(offer);
        }}
      />
      {checkout.isError ? (
        <StatusMessage tone="error">{describeApiFailure(checkout.error)}</StatusMessage>
      ) : null}
    </Section>
  );
}

/** "$840.00 a year before tax, from Dec 25, 2027": what each renewal then takes, and from when. */
function renewalText(change: PlanChange): string {
  if (change.renewalAmount === null) {
    return t('billing_page.price_unknown');
  }
  const values = {
    amount: formatMoney(change.renewalAmount, change.currency),
    interval: change.interval,
  };
  return change.periodEnd === null
    ? t('billing_page.renewal_from_today', values)
    : t('billing_page.renewal_from', { ...values, day: formatDay(change.periodEnd) });
}

/** What a plan change comes to: due today (or kept as credit), the seats it carries, and each renewal. */
function ChangeCost({ change }: { readonly change: PlanChange }) {
  const seats = [
    ...(change.staffSeats === 0
      ? []
      : [t('billing_page.staff_seats_kept', { count: change.staffSeats })]),
    ...(change.fieldSeats === 0
      ? []
      : [t('billing_page.field_seats_kept', { count: change.fieldSeats })]),
  ].join(', ');
  return (
    <>
      <dl className={styles['facts']}>
        <Fact term={t('billing_page.due_today')}>
          {formatMoney(change.amountDue, change.currency)}
        </Fact>
        {change.credit === 0 ? null : (
          <Fact term={t('billing_page.credit_kept')}>
            {formatMoney(change.credit, change.currency)}
          </Fact>
        )}
        <Fact term={t('billing_page.seats')}>{seats}</Fact>
        <Fact term={t('billing_page.each_renewal')}>{renewalText(change)}</Fact>
      </dl>
      <p className={surfaces['lead']}>{t('billing_page.price_lock_restarts')}</p>
    </>
  );
}

/** The confirmation of a move: its price from Stripe, read as it opens, and the button that makes it. */
function ChangeSheet({
  offer,
  onClose,
}: {
  readonly offer: BillingCheckout;
  readonly onClose: () => void;
}) {
  const preview = usePlanChangePreview();
  const change = useChangePlan();
  const { mutate: price } = preview;
  useEffect(() => {
    price(offer);
  }, [offer, price]);
  const cost = preview.data?.change;
  const failure = change.error ?? preview.error;
  return (
    <ConfirmSheet
      title={t('billing_page.move_to', { plan: planName(offer) })}
      confirmLabel={
        cost !== undefined && cost.amountDue > 0
          ? t('billing_page.pay_and_change_plan', {
              amount: formatMoney(cost.amountDue, cost.currency),
            })
          : t('billing_page.change_plan')
      }
      confirmClassName={buttons['primary']}
      disabled={cost === undefined || change.isPending}
      error={failure === null ? undefined : describeApiFailure(failure)}
      onClose={onClose}
      onConfirm={() => {
        if (cost !== undefined) {
          const { staffSeats, fieldSeats, amountDue, credit, renewalAmount, prorationDate } = cost;
          change.mutate(
            {
              ...offer,
              staffSeats,
              fieldSeats,
              amountDue,
              credit,
              renewalAmount,
              prorationDate,
            },
            {
              onSuccess: onClose,
              onError: () => {
                // The price may be too old to charge, or have changed: show today's.
                price(offer);
              },
            },
          );
        }
      }}
    >
      {cost === undefined ? (
        preview.isError ? null : (
          <p className={surfaces['lead']} role="status">
            {t('billing_page.working_out_price')}
          </p>
        )
      ) : (
        <ChangeCost change={cost} />
      )}
    </ConfirmSheet>
  );
}

/** Once subscribed: move to another plan, or another way to pay, after seeing what it costs. */
function ChangePlan({ organization }: { readonly organization: Organization }) {
  const [chosen, setChosen] = useState<BillingCheckout | null>(null);
  return (
    <Section title={t('billing_page.change_plan')}>
      <p className={surfaces['lead']}>{t('billing_page.change_plan_lead')}</p>
      <PlanOffers
        organization={organization}
        action="billing_page.move_to"
        disabled={chosen !== null}
        onChoose={setChosen}
      />
      {chosen === null ? null : (
        <ChangeSheet
          offer={chosen}
          onClose={() => {
            setChosen(null);
          }}
        />
      )}
    </Section>
  );
}

/** A subscription that is paid up, or on Stripe's trial, and not set to end: its plan may be changed. */
function canChangePlan(organization: Organization): boolean {
  const { status, cancelAtPeriodEnd } = organization.billing;
  return (status === 'active' || status === 'trialing') && !cancelAtPeriodEnd;
}

/**
 * The Billing Portal, at its front page or straight at canceling. Canceling has
 * a button of its own while a subscription runs on (its interval says one
 * does): whoever subscribed in one click finds the way out as easily.
 */
function Manage({ billing }: { readonly billing: Organization['billing'] }) {
  const portal = useOpenBillingPortal();
  const canceling = portal.isPending && portal.variables.cancel === true;
  return (
    <Section title={t('billing_page.payment_and_invoices')}>
      <p className={surfaces['lead']}>
        {billing.cancelAtPeriodEnd && billing.periodEnd !== null
          ? t('billing_page.set_to_end', { day: formatDay(billing.periodEnd) })
          : t('billing_page.change_the_card_read_and')}
      </p>
      <div className={styles['actions']}>
        <button
          className={buttons['primary']}
          type="button"
          disabled={portal.isPending}
          onClick={() => {
            portal.mutate({});
          }}
        >
          {portal.isPending && !canceling
            ? t('billing_page.opening')
            : t('billing_page.manage_billing')}
        </button>
        {billing.interval === null || billing.cancelAtPeriodEnd ? null : (
          <button
            className={buttons['secondary']}
            type="button"
            disabled={portal.isPending}
            onClick={() => {
              portal.mutate({ cancel: true });
            }}
          >
            {canceling ? t('billing_page.opening') : t('billing_page.cancel_subscription')}
          </button>
        )}
      </div>
      {portal.isError ? (
        <StatusMessage tone="error">{describeApiFailure(portal.error)}</StatusMessage>
      ) : null}
    </Section>
  );
}

/** What a tier gives, a line each: seats, field seats, properties, storage, retention, support. */
function planLines(plan: PublicPlan): string[] {
  return [
    staffSeatSentence(plan.staffSeats),
    plan.fieldSeats === 0 ? 'No field seats' : `Up to ${formatFigure(plan.fieldSeats)} field seats`,
    plan.properties === null
      ? 'Any number of properties'
      : `${String(plan.properties)} ${plan.properties === 1 ? 'property' : 'properties'}`,
    storageSentence(plan.storage),
    `Deletions kept ${String(plan.recycleBinDays)} days`,
    supportSentence(plan.support),
    ...(plan.madeWithFooter ? [`Reports say “Made with ${APP_NAME}”`] : []),
  ];
}

/** The features a tier adds to the one below it (all of its own for the lowest). */
function featuresAdded(plan: PublicPlan, below: PublicPlan | undefined): string[] {
  return plan.features
    .filter((feature) => below?.features.includes(feature) !== true)
    .map((feature) => INCLUDED_FEATURE_LABELS[feature]);
}

/** Every plan, lowest first, each with what it adds to the one before. */
function PlanCatalogue({
  plans,
  current,
}: {
  readonly plans: readonly PublicPlan[];
  readonly current: Organization['tier'];
}) {
  return (
    <Section title={t('billing_page.compare_the_plans')}>
      <ul className={styles['catalogue']} aria-label={t('billing_page.every_plan')}>
        {plans.map((plan, index) => {
          const below = plans[index - 1];
          const added = featuresAdded(plan, below);
          const mine = plan.tier === current;
          return (
            <li
              key={plan.tier}
              className={`${surfaces['tile'] ?? ''} ${styles['plan'] ?? ''}`}
              aria-current={mine ? 'true' : undefined}
            >
              <p className={styles['plan-name']}>
                {PLAN_TIER_LABELS[plan.tier]}
                {mine ? (
                  <span className={surfaces['chip']}>{t('billing_page.your_plan')}</span>
                ) : null}
              </p>
              <ul className={styles['plan-lines']}>
                {planLines(plan).map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
              {added.length === 0 ? null : (
                <>
                  <p className={styles['plan-adds']}>
                    {below === undefined
                      ? 'With'
                      : `Everything in ${PLAN_TIER_LABELS[below.tier]}, plus`}
                  </p>
                  <ul className={styles['plan-lines']}>
                    {added.map((label) => (
                      <li key={label}>{label}</li>
                    ))}
                  </ul>
                </>
              )}
            </li>
          );
        })}
      </ul>
    </Section>
  );
}

/** The policies the service publishes, from PLAN_POLICY. */
function Promises({ catalog }: { readonly catalog: PlanCatalog }) {
  const sentences = policySentences(catalog.policy, APP_NAME);
  const promises: readonly { readonly term: string; readonly text: string }[] = [
    {
      term: 'Price lock',
      text: `${sentences.priceLock} ${sentences.founding} ${sentences.priceScope}`,
    },
    { term: 'Money back', text: sentences.moneyBack },
    { term: 'A longer trial', text: sentences.trialExtension },
    { term: 'Moving in', text: sentences.migrationHelp },
    {
      term: 'Your data',
      text: 'If a payment fails or a plan ends, everything can still be read and exported, and the client portal keeps working.',
    },
  ];
  return (
    <Section title={t('billing_page.what_we_promise')}>
      <dl className={styles['promises']}>
        {promises.map((promise) => (
          <Fact key={promise.term} term={promise.term}>
            {promise.text}
          </Fact>
        ))}
      </dl>
    </Section>
  );
}

function BillingBody({ organization }: { readonly organization: Organization }) {
  const { billing, tier } = organization;
  // The plans and policies are the Worker's configuration, with no Stripe
  // call behind them; until they are read the page shows the rest.
  const catalog = usePlanCatalog().data;
  return (
    <>
      <Section title={t('plan_view.plan')}>
        <PlanFacts organization={organization} catalog={catalog} />
        {billing.trialExtendsTo === null ? null : <TrialExtension until={billing.trialExtendsTo} />}
        {tier === null ? (
          <p className={surfaces['lead']}>{t('billing_page.this_is_the_installation_s')}</p>
        ) : null}
        {tier !== null && !billing.available ? (
          <p className={surfaces['lead']}>{t('billing_page.billing_is_not_set_up')}</p>
        ) : null}
      </Section>
      {tier !== null && billing.available && canSubscribe(organization) ? (
        <Subscribe organization={organization} />
      ) : null}
      {billing.available && billing.portal ? <Manage billing={billing} /> : null}
      {billing.available && canChangePlan(organization) ? (
        <ChangePlan organization={organization} />
      ) : null}
      {tier === null || catalog === undefined ? null : (
        <>
          <PlanCatalogue plans={catalog.plans} current={tier} />
          <Promises catalog={catalog} />
        </>
      )}
    </>
  );
}

export function BillingPage() {
  useDocumentTitle('Billing');
  const organization = useOrganization();
  return (
    <>
      <PageHeader
        title={t('billing_page.billing')}
        lead={t('billing_page.your_organisation_s_plan_its')}
      />
      <QueryState
        query={organization}
        what="plan"
        render={({ organization: current }) => <BillingBody organization={current} />}
      />
    </>
  );
}

/** Where Stripe brings the browser back: what happened, and the way back to Billing. */
export function BillingReturnPage({ outcome }: { readonly outcome: 'success' | 'cancel' }) {
  useDocumentTitle(outcome === 'success' ? 'Subscribed' : 'Nothing was charged');
  const client = useQueryClient();
  // Stripe tells the Worker of the subscription by its webhook, which may
  // land a moment after the browser does; reading the plan again shows it.
  useEffect(() => {
    void client.invalidateQueries({ queryKey: identityKeys.organization });
  }, [client]);
  return (
    <>
      <PageHeader title={outcome === 'success' ? 'Thank you' : 'Nothing was charged'} />
      <StatusMessage>
        {outcome === 'success'
          ? 'Your subscription is being set up. Stripe tells this app within a moment, and Billing shows the plan once it has.'
          : 'You left Stripe’s page before paying. Subscribe whenever you are ready.'}
      </StatusMessage>
      <Link className={buttons['secondary']} href={BILLING_HREF}>
        {t('billing_page.back_to_billing')}
      </Link>
    </>
  );
}
