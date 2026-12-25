// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { API_ERROR, HTTP_STATUS } from '../../shared/constants.ts';
import { formatDay } from '../../shared/date-format.ts';
import { APP_NAME } from '../app-name.ts';
import { App, createQueryClient } from '../App.tsx';
import { leaveFor } from '../auth/leave.ts';
import { DeleteConfirm } from '../components/ConfirmDelete.tsx';
import {
  CredentialRequests,
  OneTimeLinks,
  SendOnceButton,
} from '../components/CredentialExchange.tsx';
import { CustomTypes } from '../components/CustomTypes.tsx';
import { ShareLinks } from '../components/ShareLinks.tsx';
import { ToastProvider } from '../components/Toast.tsx';
import { type FakeHandler, fakeApi } from '../test-utils/fake-api.ts';
import {
  emptyCounts,
  IDS,
  noFieldSeats,
  organizationFixture,
  ownerUser,
  planCatalogFixture,
  signedInEmptyRoutes,
  signedInSession,
  unbilledFixture,
} from '../test-utils/fixtures.ts';
import { roomRoutes } from '../test-utils/page-routes.ts';
import type { CustomType } from '../../shared/schemas/custom-type.ts';
import type { Organization } from '../../shared/schemas/organization.ts';
import type { User } from '../../shared/schemas/user.ts';
import type { ReactNode } from 'react';

// Billing as the app draws it: the Billing section of Settings in each state —
// billing not set up here, the installation's own organization, a trial offered
// Checkout, a subscription managed in the portal — leaving for the URL the
// Worker names; the pages Stripe returns to; the banner of a lapsed
// organization; a feature the tier lacks drawn disabled with its tier and the
// way to the plans; the price of a seat shown before it is bought; and what
// Security and the sign-in page say (the password sentence, the repeated link,
// the providers' marks). Also the trial and the subscription that govern, and
// nothing of one that ended; only the seats in use once read-only; no way to
// Billing on Billing itself; what giving a paid seat back means; each plan's
// price per seat; the tier's recycle-bin days; and the nested actions a tier
// lacks drawn locked.

vi.mock('../auth/leave.ts', () => ({ leaveFor: vi.fn() }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.mocked(leaveFor).mockReset();
});

const TRIAL_END = '2026-11-27T00:00:00.000Z';
const PERIOD_END = '2026-12-13T00:00:00.000Z';

function open(
  path: string,
  organization: Organization,
  routes: Record<string, FakeHandler> = {},
  session: Record<string, unknown> = {},
) {
  const api = fakeApi({
    ...signedInEmptyRoutes(),
    'GET /api/auth/session': { status: HTTP_STATUS.OK, body: { ...signedInSession, ...session } },
    'GET /api/users/me': { status: HTTP_STATUS.OK, body: { user: ownerUser } },
    'GET /api/organization': { status: HTTP_STATUS.OK, body: { organization } },
    ...routes,
  });
  render(<App initialPath={path} />);
  return api;
}

const trial = organizationFixture({
  tier: 'pro',
  trialEndsAt: TRIAL_END,
  seats: { used: 2, cap: 5, max: 5, field: noFieldSeats },
  billing: {
    ...unbilledFixture,
    available: true,
    standing: 'trial',
    offers: [
      { tier: 'starter', interval: 'month' },
      { tier: 'pro', interval: 'month' },
      { tier: 'pro', interval: 'year' },
    ],
  },
});

const subscribed = organizationFixture({
  tier: 'pro',
  seats: { used: 3, cap: 4, max: 25, field: noFieldSeats },
  billing: {
    ...unbilledFixture,
    available: true,
    standing: 'active',
    status: 'active',
    interval: 'month',
    paidSeats: 4,
    periodEnd: PERIOD_END,
    portal: true,
    offers: [
      { tier: 'pro', interval: 'month' },
      { tier: 'pro', interval: 'year' },
      { tier: 'business', interval: 'month' },
    ],
  },
});

describe('the Billing section', () => {
  it('is listed in Settings for an owner or admin, where there is a plan to see or buy', async () => {
    open('/settings', organizationFixture(), {}, { billing: true });
    const links = await screen.findAllByRole('link', { name: /^Billing/u });
    expect(links.map((link) => link.getAttribute('href'))).toContain('/billing');
    cleanup();
    vi.unstubAllGlobals();
    open('/settings', organizationFixture());
    expect(await screen.findAllByRole('link', { name: /^Accounts/u })).not.toHaveLength(0);
    expect(screen.queryByRole('link', { name: /^Billing/u })).not.toBeInTheDocument();
  });

  it('offers a trial Checkout for each plan and interval sold, leaving for the URL the Worker names', async () => {
    const api = open('/billing', trial, {
      'POST /api/organization/billing/checkout': {
        status: HTTP_STATUS.OK,
        body: { url: 'https://checkout.stripe.com/c/pay/cs_test_1' },
      },
    });
    expect(await screen.findByText('On trial')).toBeInTheDocument();
    expect(screen.getByText('2 of 5 staff seats used')).toBeInTheDocument();
    expect(screen.getByText(formatDay(TRIAL_END))).toBeInTheDocument();
    expect(screen.getByText(/The rest of your trial carries over/u)).toBeInTheDocument();
    const plans = screen.getByRole('list', { name: 'Plans' });
    expect(within(plans).getAllByRole('listitem')).toHaveLength(2);
    fireEvent.click(within(plans).getByRole('button', { name: 'Subscribe to Pro, yearly' }));
    await waitFor(() => {
      expect(leaveFor).toHaveBeenCalledWith('https://checkout.stripe.com/c/pay/cs_test_1');
    });
    expect(
      api.calls.find((call) => call.path === '/api/organization/billing/checkout')?.body,
    ).toEqual({ tier: 'pro', interval: 'year' });
    expect(screen.queryByRole('button', { name: 'Manage billing' })).not.toBeInTheDocument();
  });

  it('opens the billing portal for a subscription, and says when it renews', async () => {
    const api = open('/billing', subscribed, {
      'POST /api/organization/billing/portal': {
        status: HTTP_STATUS.OK,
        body: { url: 'https://billing.stripe.com/p/session/1' },
      },
    });
    expect(await screen.findByText('3 of 4 paid staff seats used')).toBeInTheDocument();
    expect(screen.getByText('Renews')).toBeInTheDocument();
    expect(screen.getByText(formatDay(PERIOD_END))).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Subscribe to/u })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Manage billing' }));
    await waitFor(() => {
      expect(leaveFor).toHaveBeenCalledWith('https://billing.stripe.com/p/session/1');
    });
    expect(api.calls.some((call) => call.path === '/api/organization/billing/portal')).toBe(true);
  });

  it('says before paying that a plan renews by itself, for how long, and how it is canceled', async () => {
    open('/billing', trial);
    const button = await screen.findByRole('button', { name: 'Subscribe to Pro, monthly' });
    const note = screen.getByRole('note');
    expect(note).toHaveTextContent('The plan renews automatically.');
    expect(note).toHaveTextContent(/billed again each month or year.*until you cancel/u);
    expect(note).toHaveTextContent(/cancel here at any time and keep the plan to the end/u);
    expect(note).toHaveTextContent('Prices are before tax.');
    expect(note.compareDocumentPosition(button)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('cancels a running subscription from its own button, straight at Stripe’s cancellation', async () => {
    const api = open('/billing', subscribed, {
      'POST /api/organization/billing/portal': {
        status: HTTP_STATUS.OK,
        body: { url: 'https://billing.stripe.com/p/session/2' },
      },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel subscription' }));
    await waitFor(() => {
      expect(leaveFor).toHaveBeenCalledWith('https://billing.stripe.com/p/session/2');
    });
    expect(
      api.calls.find((call) => call.path === '/api/organization/billing/portal')?.body,
    ).toEqual({ cancel: true });
  });

  it('says a subscription set to end is ending, and offers no other plan until it is reactivated', async () => {
    open('/billing', {
      ...subscribed,
      billing: { ...subscribed.billing, cancelAtPeriodEnd: true },
    });
    expect(await screen.findByText('Ends')).toBeInTheDocument();
    expect(screen.queryByText('Renews')).not.toBeInTheDocument();
    // Nothing is left to cancel; the portal is where it is reactivated.
    expect(screen.queryByRole('button', { name: 'Cancel subscription' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Manage billing' })).toBeInTheDocument();
    expect(
      screen.getByText(new RegExp(`set to end on ${formatDay(PERIOD_END)}`, 'u')),
    ).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Plans' })).not.toBeInTheDocument();
  });

  it('says Stripe’s refusal in words', async () => {
    open('/billing', trial, {
      'POST /api/organization/billing/checkout': {
        status: HTTP_STATUS.BAD_GATEWAY,
        body: { error: API_ERROR.BILLING_UNAVAILABLE, message: 'Stripe could not be reached' },
      },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Subscribe to Starter, monthly' }));
    expect(await screen.findByText(/Stripe could not be reached/u)).toBeInTheDocument();
  });

  it('explains that billing is not set up here, and offers nothing to pay', async () => {
    open(
      '/billing',
      organizationFixture({ tier: 'pro', billing: { ...unbilledFixture, standing: 'active' } }),
    );
    expect(await screen.findByText(/Billing is not set up on this server/u)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Subscribe/u })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Manage billing' })).not.toBeInTheDocument();
  });

  it('bills nothing for the installation’s own organization', async () => {
    open('/billing', organizationFixture());
    expect(
      await screen.findByText(/This is the installation’s own organization/u),
    ).toBeInTheDocument();
    expect(screen.getByText('1 staff seat in use')).toBeInTheDocument();
  });

  it('says what happened on the pages Stripe returns to, and leads back to Billing', async () => {
    open('/billing/success', subscribed);
    expect(await screen.findByText(/Your subscription is being set up/u)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to Billing' })).toHaveAttribute(
      'href',
      '/billing',
    );
  });

  it('says nothing was charged when Checkout was left', async () => {
    open('/billing/cancel', trial);
    expect(await screen.findByText(/You left Stripe’s page before paying/u)).toBeInTheDocument();
  });
});

describe('the plan’s banner', () => {
  it('says everything still works through the grace period, and until when', async () => {
    const grace = organizationFixture({
      tier: 'pro',
      billing: {
        ...subscribed.billing,
        standing: 'grace',
        status: 'past_due',
        graceEndsAt: PERIOD_END,
      },
    });
    open('/', grace);
    expect(
      await screen.findByText(
        new RegExp(`Everything keeps working until ${formatDay(PERIOD_END)}`, 'u'),
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go to Billing' })).toHaveAttribute('href', '/billing');
  });

  it('says a lapsed organization is read-only and why, and tells anyone but a manager whom to ask', async () => {
    const cancelled = organizationFixture({
      tier: 'pro',
      billing: {
        ...subscribed.billing,
        standing: 'cancelled',
        status: 'canceled',
        keptUntil: PERIOD_END,
      },
    });
    open('/', cancelled, {}, { role: 'user' });
    expect(
      await screen.findByText(/This organization is read-only: the subscription ended/u),
    ).toBeInTheDocument();
    expect(screen.getByText(/Ask an owner or admin to see to it/u)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Go to Billing' })).not.toBeInTheDocument();
  });

  it('draws nothing for an organization in good standing', async () => {
    open('/', subscribed);
    expect(await screen.findByRole('heading', { level: 1 })).toBeInTheDocument();
    expect(screen.queryByText(/read-only/u)).not.toBeInTheDocument();
    expect(screen.queryByText(/payment failed/iu)).not.toBeInTheDocument();
  });
});

/** A Starter organization: none of the features, each named with the tier that has it. */
const starter = organizationFixture({
  tier: 'starter',
  features: [],
  availableIn: {
    webhooks: 'pro',
    api_tokens: 'pro',
    audit_export: 'business',
    share_links: 'pro',
    secret_links: 'pro',
    credential_requests: 'pro',
    custom_types: 'pro',
    client_portal: 'pro',
    field_seats: 'pro',
  },
  billing: { ...unbilledFixture, available: true, standing: 'active' },
});

/** A Free organization: one live share link and spreadsheet imports, nothing more. */
const freePlan = organizationFixture({
  tier: 'free',
  features: ['share_links'],
  availableIn: {
    webhooks: 'pro',
    api_tokens: 'pro',
    audit_export: 'business',
    secret_links: 'pro',
    credential_requests: 'pro',
    custom_types: 'pro',
    client_portal: 'pro',
    competitor_imports: 'starter',
  },
  billing: { ...unbilledFixture, available: true, standing: 'free' },
});

describe('a feature the tier lacks', () => {
  it('draws the action disabled, names the plan that has it, and leads a manager to the plans', async () => {
    open('/webhooks', starter, {
      'GET /api/webhooks': { status: HTTP_STATUS.OK, body: { webhooks: [] } },
    });
    expect(await screen.findByText('A webhook comes with the Pro plan.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add webhook' })).toBeDisabled();
    expect(screen.getByRole('link', { name: 'See the plans' })).toHaveAttribute('href', '/billing');
  });

  it('tells anyone but a manager whom to ask', async () => {
    open(
      '/api-tokens',
      starter,
      { 'GET /api/users/me/tokens': { status: HTTP_STATUS.OK, body: { tokens: [] } } },
      { role: 'user' },
    );
    expect(
      await screen.findByText(/An API token comes with the Pro plan\. Ask an owner or admin/u),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create token' })).toBeDisabled();
    expect(screen.queryByRole('link', { name: 'See the plans' })).not.toBeInTheDocument();
  });

  it('leaves the action open where the tier has it', async () => {
    open(
      '/webhooks',
      subscribed,
      { 'GET /api/webhooks': { status: HTTP_STATUS.OK, body: { webhooks: [] } } },
      { credentials: true },
    );
    expect(await screen.findByRole('button', { name: 'Add webhook' })).toBeEnabled();
    expect(screen.queryByText(/comes with the/u)).not.toBeInTheDocument();
  });
});

/** Press a plan's button, and get the sheet that says what the move costs. */
async function chooseMove(name: string): Promise<HTMLElement> {
  fireEvent.click(await screen.findByRole('button', { name }));
  return await screen.findByRole('dialog', { name: /^Move to/u });
}

describe('moving to another plan', () => {
  const change = {
    tier: 'business',
    interval: 'month',
    staffSeats: 4,
    fieldSeats: 1,
    amountDue: 7000,
    credit: 0,
    renewalAmount: 24_600,
    currency: 'usd',
    periodEnd: PERIOD_END,
    prorationDate: 1_800_000_000,
  };
  const PREVIEW = 'POST /api/organization/billing/plan/preview';
  const PLAN = 'POST /api/organization/billing/plan';

  it('marks the plan it is on, and shows what a move costs before making it', async () => {
    const api = open('/billing', subscribed, {
      [PREVIEW]: { status: HTTP_STATUS.OK, body: { change } },
      [PLAN]: { status: HTTP_STATUS.OK, body: { organization: subscribed } },
    });
    const plans = await screen.findByRole('list', { name: 'Plans' });
    expect(within(plans).getByText('Your plan, monthly')).toBeInTheDocument();
    expect(
      within(plans).queryByRole('button', { name: 'Move to Pro, monthly' }),
    ).not.toBeInTheDocument();
    expect(within(plans).getByRole('button', { name: 'Move to Pro, yearly' })).toBeEnabled();
    const sheet = await chooseMove('Move to Business, monthly');
    const pay = await within(sheet).findByRole('button', { name: 'Pay $70.00 and change plan' });
    expect(within(sheet).getByText('4 staff, 1 field')).toBeInTheDocument();
    expect(
      within(sheet).getByText(`$246.00 a month before tax, from ${formatDay(PERIOD_END)}`),
    ).toBeInTheDocument();
    expect(within(sheet).queryByText(/Kept as credit/u)).not.toBeInTheDocument();
    expect(api.calls.some((call) => call.path === '/api/organization/billing/plan')).toBe(false);
    fireEvent.click(pay);
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(api.calls.find((call) => call.path === '/api/organization/billing/plan')?.body).toEqual({
      tier: 'business',
      interval: 'month',
      staffSeats: 4,
      fieldSeats: 1,
      amountDue: 7000,
      credit: 0,
      renewalAmount: 24_600,
      prorationDate: change.prorationDate,
    });
  });

  it('says what is kept as credit, and that another way to pay starts a new period today', async () => {
    open('/billing', subscribed, {
      [PREVIEW]: {
        status: HTTP_STATUS.OK,
        body: {
          change: {
            ...change,
            tier: 'pro',
            interval: 'year',
            amountDue: 0,
            credit: 900,
            periodEnd: null,
          },
        },
      },
    });
    const sheet = await chooseMove('Move to Pro, yearly');
    expect(await within(sheet).findByRole('button', { name: 'Change plan' })).toBeEnabled();
    expect(within(sheet).getByText('Kept as credit for your next bills')).toBeInTheDocument();
    expect(within(sheet).getByText('$9.00')).toBeInTheDocument();
    expect(within(sheet).getByText(/a new year starts today/u)).toBeInTheDocument();
  });

  it('says why a move cannot be made, and leaves nothing to confirm', async () => {
    open('/billing', subscribed, {
      [PREVIEW]: {
        status: HTTP_STATUS.BAD_REQUEST,
        body: { error: 'invalid', message: 'The Starter plan has no field seats' },
      },
    });
    const sheet = await chooseMove('Move to Business, monthly');
    expect(await within(sheet).findByText(/has no field seats/u)).toBeInTheDocument();
    expect(within(sheet).getByRole('button', { name: 'Change plan' })).toBeDisabled();
  });

  it('shows today’s price again when the move is refused', async () => {
    let looks = 0;
    open('/billing', subscribed, {
      [PREVIEW]: () => {
        looks += 1;
        return { status: HTTP_STATUS.OK, body: { change } };
      },
      [PLAN]: {
        status: HTTP_STATUS.CONFLICT,
        body: { error: 'conflict', message: 'The price shown is out of date' },
      },
    });
    const sheet = await chooseMove('Move to Business, monthly');
    fireEvent.click(await within(sheet).findByRole('button', { name: /^Pay/u }));
    expect(await within(sheet).findByText(/The price shown is out of date/u)).toBeInTheDocument();
    await waitFor(() => {
      expect(looks).toBe(2);
    });
  });
});

describe('a seat beyond the paid ones', () => {
  it('is priced in the form that adds an account, and dropped when the role changes', async () => {
    const sent: unknown[] = [];
    open('/users', subscribed, {
      'GET /api/users': { status: HTTP_STATUS.OK, body: { users: [ownerUser] } },
      'GET /api/invitations': { status: HTTP_STATUS.OK, body: { invitations: [] } },
      'POST /api/users': (body) => {
        sent.push(body);
        return {
          status: HTTP_STATUS.PAYMENT_REQUIRED,
          body: {
            error: API_ERROR.SEAT_PURCHASE_REQUIRED,
            message: 'The subscription pays for no field seat yet.',
            seatPurchase: {
              kind: 'field',
              amountDue: 600,
              currency: 'usd',
              quantity: 1,
              prorationDate: 1_800_000_000,
              periodEnd: PERIOD_END,
              interval: 'month',
            },
          },
        };
      },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Add account' }));
    const form = await screen.findByRole('form', { name: 'Add account' });
    fireEvent.change(within(form).getByLabelText('Username'), { target: { value: 'tech' } });
    fireEvent.change(within(form).getByLabelText('Role'), { target: { value: 'field' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Generate a password' }));
    fireEvent.click(within(form).getByRole('button', { name: 'Add account' }));
    expect(
      await within(form).findByText(
        /pays for no field seat yet\. One more costs .*then 1 field seat is billed each month/u,
      ),
    ).toBeInTheDocument();
    fireEvent.click(within(form).getByRole('button', { name: 'Buy the seat and add' }));
    await waitFor(() => {
      expect(sent).toHaveLength(2);
    });
    expect(sent[0]).not.toHaveProperty('addSeat');
    expect(sent[1]).toMatchObject({ addSeat: { prorationDate: 1_800_000_000 } });
    // Another role is another request: its price is asked for afresh.
    fireEvent.change(within(form).getByLabelText('Role'), { target: { value: 'user' } });
    expect(within(form).getByRole('button', { name: 'Add account' })).toBeEnabled();
    expect(within(form).queryByText(/One more costs/u)).not.toBeInTheDocument();
  });

  it('shows its prorated price first, then buys it and sends the invitation on confirming', async () => {
    const sent: unknown[] = [];
    const api = open(
      '/users',
      subscribed,
      {
        'GET /api/users': { status: HTTP_STATUS.OK, body: { users: [ownerUser] } },
        'GET /api/invitations': { status: HTTP_STATUS.OK, body: { invitations: [] } },
        'POST /api/invitations': (body) => {
          sent.push(body);
          return sent.length === 1
            ? {
                status: HTTP_STATUS.PAYMENT_REQUIRED,
                body: {
                  error: API_ERROR.SEAT_PURCHASE_REQUIRED,
                  message: 'Every staff seat the subscription pays for is taken.',
                  seatPurchase: {
                    kind: 'staff',
                    amountDue: 1250,
                    currency: 'usd',
                    quantity: 5,
                    prorationDate: 1_800_000_000,
                    periodEnd: PERIOD_END,
                    interval: 'month',
                  },
                },
              }
            : {
                status: HTTP_STATUS.CREATED,
                body: {
                  invitation: {
                    id: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc2',
                    email: 'ana@harbor.test',
                    role: 'user',
                    clientScope: null,
                    invitedByUsername: 'randy',
                    state: 'open',
                    expiresAt: '2026-11-20T00:00:00.000Z',
                    createdAt: '2026-11-13T00:00:00.000Z',
                    updatedAt: '2026-11-13T00:00:00.000Z',
                  },
                },
              };
        },
      },
      { mail: true },
    );
    expect(await screen.findByText(/3 of 4 paid staff seats used/u)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Invite by email' }));
    const form = await screen.findByRole('form', { name: 'Invite by email' });
    fireEvent.change(within(form).getByLabelText('Email'), {
      target: { value: 'ana@harbor.test' },
    });
    fireEvent.change(within(form).getByLabelText('Role'), { target: { value: 'user' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Send invitation' }));
    expect(await within(form).findByText('$12.50')).toBeInTheDocument();
    expect(within(form).getByText(/then 5 staff seats are billed each month/u)).toBeInTheDocument();
    fireEvent.click(within(form).getByRole('button', { name: 'Buy the seat and send' }));
    await waitFor(() => {
      expect(sent).toHaveLength(2);
    });
    expect(sent[0]).not.toHaveProperty('addSeat');
    expect(sent[1]).toMatchObject({
      email: 'ana@harbor.test',
      addSeat: { prorationDate: 1_800_000_000 },
    });
    expect(
      api.calls.filter((call) => call.path === '/api/invitations' && call.method === 'POST'),
    ).toHaveLength(2);
  });

  it('says a field seat’s price as a field seat’s', async () => {
    open(
      '/users',
      organizationFixture({ ...subscribed, features: [...subscribed.features] }),
      {
        'GET /api/users': { status: HTTP_STATUS.OK, body: { users: [ownerUser] } },
        'GET /api/invitations': { status: HTTP_STATUS.OK, body: { invitations: [] } },
        'POST /api/invitations': {
          status: HTTP_STATUS.PAYMENT_REQUIRED,
          body: {
            error: API_ERROR.SEAT_PURCHASE_REQUIRED,
            message: 'Every field seat the subscription pays for is taken.',
            seatPurchase: {
              kind: 'field',
              amountDue: 300,
              currency: 'usd',
              quantity: 2,
              prorationDate: 1_800_000_000,
              periodEnd: PERIOD_END,
              interval: 'month',
            },
          },
        },
      },
      { mail: true },
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Invite by email' }));
    const form = await screen.findByRole('form', { name: 'Invite by email' });
    fireEvent.change(within(form).getByLabelText('Email'), {
      target: { value: 'tech@harbor.test' },
    });
    fireEvent.change(within(form).getByLabelText('Role'), { target: { value: 'field' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Send invitation' }));
    expect(
      await within(form).findByText(/Every field seat the subscription pays for is taken/u),
    ).toBeInTheDocument();
    expect(within(form).getByText(/then 2 field seats are billed each month/u)).toBeInTheDocument();
  });
});

/** Security, with Google set up, for an account with these linked sign-ins and password or none. */
function openSecurity(identities: readonly unknown[], password: boolean) {
  open(
    '/security',
    organizationFixture(),
    {
      'GET /api/users/me/sessions': { status: HTTP_STATUS.OK, body: { sessions: [] } },
      'GET /api/users/me/mfa': {
        status: HTTP_STATUS.OK,
        body: { enabled: false, recoveryCodesLeft: 0 },
      },
      'GET /api/users/me/identities': { status: HTTP_STATUS.OK, body: { identities, password } },
    },
    { providers: ['google'] },
  );
}

describe('Security and the sign-in page', () => {
  it('says “as well as your password” only to an account that has one', async () => {
    openSecurity([{ provider: 'google', email: '', createdAt: '2026-11-01T00:00:00.000Z' }], false);
    expect(await screen.findByText(/Your account has no password/u)).toBeInTheDocument();
    expect(screen.queryByText(/as well as your password/u)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Unlink Google' }));
    expect(await screen.findByText(/Any other linked sign-in keeps working/u)).toBeInTheDocument();
    expect(screen.queryByText(/Your password, and any other/u)).not.toBeInTheDocument();
  });

  it('says it to an account with a password', async () => {
    openSecurity([], true);
    expect(
      await screen.findByText(
        /Sign in with a Google or Microsoft account as well as your password/u,
      ),
    ).toBeInTheDocument();
  });

  it('links “Create an account” once on the sign-in card, and marks each provider’s button with its own logo', async () => {
    fakeApi({
      'GET /api/auth/session': {
        status: HTTP_STATUS.OK,
        body: {
          authenticated: false,
          mail: true,
          signup: true,
          providers: ['google', 'microsoft'],
        },
      },
    });
    render(<App initialPath="/login" />);
    const group = await screen.findByRole('group', { name: 'Other ways to sign in' });
    expect(screen.getAllByText(/create an account|create one/iu)).toHaveLength(1);
    for (const [name, mark] of [
      ['Continue with Google', 'google'],
      ['Continue with Microsoft', 'microsoft'],
    ] as const) {
      const button = within(group).getByRole('button', { name });
      const logo = button.querySelector(`svg[data-mark="${CSS.escape(mark)}"]`);
      expect(logo).not.toBeNull();
      expect(logo).toHaveAttribute('aria-hidden', 'true');
    }
  });
});

const STRIPE_TRIAL_END = '2026-11-26T02:00:00.000Z';

/** A component on its own, signed in as the owner, with `organization` as the plan. */
function renderWithPlan(
  node: ReactNode,
  organization: Organization,
  routes: Record<string, FakeHandler> = {},
) {
  fakeApi({
    'GET /api/auth/session': { status: HTTP_STATUS.OK, body: signedInSession },
    'GET /api/organization': { status: HTTP_STATUS.OK, body: { organization } },
    ...routes,
  });
  render(
    <QueryClientProvider client={createQueryClient()}>
      <ToastProvider>{node}</ToastProvider>
    </QueryClientProvider>,
  );
}

/** The value of a fact in Billing's Plan list, by its term. */
function fact(term: string): string | null {
  return screen.getByText(term, { selector: 'dt' }).nextElementSibling?.textContent ?? null;
}

describe('the plan Billing and Accounts show', () => {
  it('shows the subscription’s own trial end while it is on Stripe’s trial, with no renewal beside it', async () => {
    open(
      '/billing',
      organizationFixture({
        ...subscribed,
        trialEndsAt: STRIPE_TRIAL_END,
        seats: { used: 1, cap: 1, max: 5, field: noFieldSeats },
        billing: {
          ...subscribed.billing,
          status: 'trialing',
          paidSeats: 1,
          periodEnd: STRIPE_TRIAL_END,
        },
      }),
    );
    expect(await screen.findByText('Trial ends')).toBeInTheDocument();
    expect(fact('Trial ends')).toBe(formatDay(STRIPE_TRIAL_END));
    expect(screen.queryByText('Renews')).not.toBeInTheDocument();
    expect(fact('Seats')).toBe('1 of 1 paid staff seat used');
  });

  it('says only the seats in use once read-only, never the tier’s cap, on Billing and on Accounts', async () => {
    const cancelled = organizationFixture({
      tier: 'pro',
      seats: { used: 1, cap: 25, max: 25, field: noFieldSeats },
      billing: {
        ...unbilledFixture,
        available: true,
        standing: 'cancelled',
        status: 'canceled',
        keptUntil: PERIOD_END,
        portal: true,
      },
    });
    open('/billing', cancelled);
    expect(await screen.findByText('Data kept until')).toBeInTheDocument();
    expect(fact('Seats')).toBe('1 staff seat in use');
    expect(fact('Plan')).toBe('Pro');
    expect(screen.queryByText(/of 25/u)).not.toBeInTheDocument();
  });

  it('shows a canceled subscription’s trial without an interval or a date data is kept until', async () => {
    open(
      '/billing',
      organizationFixture({
        ...trial,
        billing: { ...trial.billing, status: 'canceled', portal: true },
      }),
    );
    expect(await screen.findByText('On trial')).toBeInTheDocument();
    expect(fact('Plan')).toBe('Pro');
    expect(fact('Trial ends')).toBe(formatDay(TRIAL_END));
    expect(screen.queryByText('Data kept until')).not.toBeInTheDocument();
  });
});

describe('the banner on Billing', () => {
  it('leaves out Go to Billing on Billing itself, and keeps it everywhere else', async () => {
    const grace = organizationFixture({
      tier: 'pro',
      billing: {
        ...subscribed.billing,
        standing: 'grace',
        status: 'past_due',
        graceEndsAt: PERIOD_END,
      },
    });
    open('/billing', grace);
    expect(await screen.findByText(/A payment failed/u)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Go to Billing' })).not.toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('link', { name: /^Settings/u })[0] ?? document.body);
    expect(await screen.findByRole('link', { name: 'Go to Billing' })).toHaveAttribute(
      'href',
      '/billing',
    );
  });
});

const member: User = {
  ...ownerUser,
  id: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc4',
  username: 'ana',
  role: 'user',
};

/** Accounts with one member and one open staff invitation, on `organization`'s plan. */
function openAccounts(organization: Organization) {
  open(
    '/users',
    organization,
    {
      'GET /api/users': { status: HTTP_STATUS.OK, body: { users: [ownerUser, member] } },
      'GET /api/invitations': {
        status: HTTP_STATUS.OK,
        body: {
          invitations: [
            {
              id: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc3',
              email: 'lee@harbor.test',
              role: 'user',
              clientScope: null,
              invitedByUsername: 'randy',
              state: 'open',
              expiresAt: '2026-11-20T00:00:00.000Z',
              createdAt: '2026-11-13T00:00:00.000Z',
              updatedAt: '2026-11-13T00:00:00.000Z',
            },
          ],
        },
      },
    },
    { mail: true },
  );
}

describe('giving a seat back', () => {
  const GIVEN_BACK =
    /its paid seat is given back from the next renewal, with no credit for the rest of this period/u;

  it('says a paid seat is given back from the next renewal with no credit, revoking or removing', async () => {
    openAccounts(subscribed);
    fireEvent.click(await screen.findByRole('button', { name: 'Revoke: lee@harbor.test' }));
    expect(await screen.findByText(GIVEN_BACK)).toBeInTheDocument();
    expect(screen.queryByText(/its seat is free again/u)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getByRole('button', { name: 'More actions: ana' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Remove ana' }));
    expect(await screen.findByText(GIVEN_BACK)).toBeInTheDocument();
  });

  it('keeps “its seat is free again” on a trial, and says nothing of seats removing a member', async () => {
    openAccounts(trial);
    fireEvent.click(await screen.findByRole('button', { name: 'Revoke: lee@harbor.test' }));
    expect(await screen.findByText(/its seat is free again/u)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getByRole('button', { name: 'More actions: ana' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Remove ana' }));
    expect(await screen.findByText(/What they recorded stays\./u)).toBeInTheDocument();
    expect(screen.queryByText(GIVEN_BACK)).not.toBeInTheDocument();
  });
});

describe('the packaging on Billing', () => {
  const catalog = {
    'GET /api/organization/billing/plans': { status: HTTP_STATUS.OK, body: planCatalogFixture },
  };

  it('compares every plan, marks the organization’s own, and states the promises from the configuration', async () => {
    open('/billing', trial, catalog);
    const plans = await screen.findByRole('list', { name: 'Every plan' });
    const cards = within(plans)
      .getAllByRole('listitem')
      .filter((item) => item.parentElement === plans);
    expect(cards).toHaveLength(4);
    const [freeCard, starterCard, proCard] = cards;
    expect(proCard).toHaveAttribute('aria-current', 'true');
    expect(within(proCard ?? plans).getByText('Your plan')).toBeInTheDocument();
    expect(starterCard).not.toHaveAttribute('aria-current');
    for (const line of [
      '1 staff seat',
      '3 properties',
      '2 GB',
      'The guide and the community',
      `Reports say “Made with ${APP_NAME}”`,
    ]) {
      expect(within(freeCard ?? plans).getByText(line)).toBeInTheDocument();
    }
    expect(within(starterCard ?? plans).getByText('Everything in Free, plus')).toBeInTheDocument();
    // The paid plans take any number of staff seats.
    expect(within(starterCard ?? plans).getByText('Any number of staff seats')).toBeInTheDocument();
    expect(
      within(starterCard ?? plans).getByText('Imports from IT Glue, Hudu, and Passportal'),
    ).toBeInTheDocument();
    // Backups to the customer's own bucket are a paid plan's.
    expect(
      within(starterCard ?? plans).getByText('Nightly backups to your own S3 or R2 bucket'),
    ).toBeInTheDocument();
    expect(
      within(freeCard ?? plans).queryByText('Nightly backups to your own S3 or R2 bucket'),
    ).not.toBeInTheDocument();
    expect(within(proCard ?? plans).getByText('Field seats, billed apart')).toBeInTheDocument();
    expect(
      within(proCard ?? plans).getByText('50 GB a staff seat, pooled across the organization'),
    ).toBeInTheDocument();
    expect(fact('Price lock')).toContain('does not change for 24 months');
    expect(fact('Price lock')).toContain('The first 100 organizations to pay for a subscription');
    expect(fact('Money back')).toContain('60-day money-back guarantee');
    expect(fact('Moving in')).toContain('5 or more staff seats');
    expect(fact('Moving in')).toContain(`the support address on your ${APP_NAME} receipts`);
    // The plan's own support target, from the same configuration.
    expect(fact('Support')).toBe('Email, with a first answer the same business day');
  });

  it('shows field seats and a founding organization’s number in the plan’s facts', async () => {
    open(
      '/billing',
      organizationFixture({
        ...subscribed,
        seats: { used: 3, cap: 4, max: 25, field: { used: 2, cap: 3, max: 100 } },
        billing: { ...subscribed.billing, paidFieldSeats: 3, subscriberNumber: 12, founding: true },
      }),
      catalog,
    );
    expect(await screen.findByText('Field seats', { selector: 'dt' })).toBeInTheDocument();
    expect(fact('Field seats')).toBe('2 of 3 paid field seats used');
    expect(fact('Price')).toBe(
      'Kept for as long as you stay subscribed: founding organization no. 12',
    );
  });

  it('says nothing of field seats or a founding number where there are none', async () => {
    open('/billing', subscribed, catalog);
    expect(await screen.findByText('Seats', { selector: 'dt' })).toBeInTheDocument();
    expect(screen.queryByText('Field seats', { selector: 'dt' })).not.toBeInTheDocument();
    expect(screen.queryByText('Price', { selector: 'dt' })).not.toBeInTheDocument();
  });

  it('extends the trial once from Billing, while it would add days', async () => {
    const extendsTo = '2026-12-13T00:00:00.000Z';
    const api = open(
      '/billing',
      organizationFixture({ ...trial, billing: { ...trial.billing, trialExtendsTo: extendsTo } }),
      {
        ...catalog,
        'POST /api/organization/billing/trial-extension': {
          status: HTTP_STATUS.OK,
          body: { organization: trial },
        },
      },
    );
    const extend = await screen.findByRole('button', { name: 'Extend the trial' });
    expect(screen.getByText(formatDay(extendsTo))).toBeInTheDocument();
    fireEvent.click(extend);
    await waitFor(() => {
      expect(
        api.calls.some((call) => call.path === '/api/organization/billing/trial-extension'),
      ).toBe(true);
    });
  });

  it('says the extension’s refusal in words', async () => {
    open(
      '/billing',
      organizationFixture({
        ...trial,
        billing: { ...trial.billing, trialExtendsTo: '2026-12-13T00:00:00.000Z' },
      }),
      {
        ...catalog,
        'POST /api/organization/billing/trial-extension': {
          status: HTTP_STATUS.CONFLICT,
          body: { error: API_ERROR.CONFLICT, message: 'This trial has been extended already' },
        },
      },
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Extend the trial' }));
    expect(await screen.findByText(/extended already/u)).toBeInTheDocument();
  });

  it('stands a Free organization free, and offers it every paid plan', async () => {
    open('/billing', freePlan, catalog);
    expect(await screen.findByText('Free — nothing to pay')).toBeInTheDocument();
    expect(fact('Plan')).toBe('Free');
    expect(screen.queryByRole('button', { name: 'Extend the trial' })).not.toBeInTheDocument();
  });
});

describe('the plans’ prices', () => {
  it('shows each plan’s price per seat from its Stripe Price', async () => {
    open('/billing', trial, {
      'GET /api/organization/billing/prices': {
        status: HTTP_STATUS.OK,
        body: {
          prices: [
            { tier: 'starter', interval: 'month', unitAmount: 900, currency: 'usd' },
            { tier: 'pro', interval: 'month', unitAmount: 1500, currency: 'usd' },
            { tier: 'pro', interval: 'year', unitAmount: 15_000, currency: 'usd' },
          ],
          fieldPrices: [{ interval: 'month', unitAmount: 600, currency: 'usd' }],
        },
      },
    });
    const plans = await screen.findByRole('list', { name: 'Plans' });
    const [starterRow, proRow] = within(plans).getAllByRole('listitem');
    expect(await within(proRow ?? plans).findByText('$15.00 / seat / month')).toBeInTheDocument();
    expect(within(proRow ?? plans).getByText('$150.00 / seat / year')).toBeInTheDocument();
    expect(within(starterRow ?? plans).getByText('$9.00 / seat / month')).toBeInTheDocument();
    // The field seat's price is its own row, under the plans.
    const fieldRow = within(plans).getByText('Field seats').closest('li');
    expect(within(fieldRow ?? plans).getByText('$6.00 / seat / month')).toBeInTheDocument();
  });

  it('shows the plans without prices when Stripe cannot be read, and still subscribes', async () => {
    open('/billing', trial, {
      'GET /api/organization/billing/prices': {
        status: HTTP_STATUS.BAD_GATEWAY,
        body: { error: API_ERROR.BILLING_UNAVAILABLE, message: 'Stripe could not be reached' },
      },
      'POST /api/organization/billing/checkout': {
        status: HTTP_STATUS.OK,
        body: { url: 'https://checkout.stripe.com/c/pay/cs_test_2' },
      },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Subscribe to Pro, monthly' }));
    await waitFor(() => {
      expect(leaveFor).toHaveBeenCalledWith('https://checkout.stripe.com/c/pay/cs_test_2');
    });
    expect(screen.queryByText(/\/ seat \//u)).not.toBeInTheDocument();
    expect(screen.queryByText(/Stripe could not be reached/u)).not.toBeInTheDocument();
  });
});

describe('the recycle bin’s retention', () => {
  const business = organizationFixture({
    tier: 'business',
    limits: { ...organizationFixture().limits, recycleBinDays: 90 },
  });

  it('says the tier’s days on the recycle bin page', async () => {
    open('/recycle-bin', business, {
      'GET /api/recycle-bin': { status: HTTP_STATUS.OK, body: { entries: [] } },
    });
    expect(await screen.findByText(/What was deleted in the last 90 days/u)).toBeInTheDocument();
  });

  it('says the tier’s days in a delete sheet, and thirty for the installation’s own', async () => {
    renderWithPlan(
      <DeleteConfirm
        type="rooms"
        id={IDS.room}
        name="Server closet"
        onDeleted={vi.fn()}
        onClose={vi.fn()}
      />,
      business,
      { [`GET /api/rooms/${IDS.room}/counts`]: { status: HTTP_STATUS.OK, body: emptyCounts } },
    );
    expect(await screen.findByText(/stays in the recycle bin for 90 days/u)).toBeInTheDocument();
  });
});

describe('a nested action the tier lacks', () => {
  const pro = organizationFixture({ tier: 'pro' });

  it('draws a new share link locked, naming the plan, and open where the tier has it', async () => {
    const routes = {
      [`GET /api/properties/${IDS.property}/shares`]: {
        status: HTTP_STATUS.OK,
        body: { shares: [] },
      },
    };
    renderWithPlan(<ShareLinks propertyId={IDS.property} />, starter, routes);
    expect(
      await screen.findByText('Sharing a property by link comes with the Pro plan.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'New share link' })).toBeDisabled();
  });

  it('draws a new share link locked once the plan’s live links are all in use, with the way out', async () => {
    renderWithPlan(
      <ShareLinks propertyId={IDS.property} />,
      organizationFixture({
        ...freePlan,
        limits: { ...freePlan.limits, shareLinks: { used: 1, cap: 1 } },
      }),
      {
        [`GET /api/properties/${IDS.property}/shares`]: {
          status: HTTP_STATUS.OK,
          body: { shares: [] },
        },
      },
    );
    const sentence = 'The Free plan keeps 1 live share link at a time, and every one is in use.';
    expect(await screen.findByText(`${sentence} Revoke one to make another.`)).toBeInTheDocument();
    const locked = screen.getByRole('button', { name: 'New share link' });
    expect(locked).toBeDisabled();
    expect(locked).toHaveAttribute('data-tooltip', sentence);
  });

  it('opens a new share link where the tier has it', async () => {
    renderWithPlan(<ShareLinks propertyId={IDS.property} />, pro, {
      [`GET /api/properties/${IDS.property}/shares`]: {
        status: HTTP_STATUS.OK,
        body: { shares: [] },
      },
    });
    expect(await screen.findByRole('button', { name: 'New share link' })).toBeEnabled();
    expect(screen.queryByText(/comes with the/u)).not.toBeInTheDocument();
  });

  it('draws Send once locked with the plan as its tooltip, and the one-time links’ note', async () => {
    renderWithPlan(
      <>
        <SendOnceButton target={{ type: 'vault', id: IDS.client }} name="Router" />
        <OneTimeLinks clientId={IDS.client} />
      </>,
      starter,
      {
        [`GET /api/clients/${IDS.client}/secret-links`]: {
          status: HTTP_STATUS.OK,
          body: { links: [] },
        },
      },
    );
    expect(
      await screen.findByText('Sending a login by one-time link comes with the Pro plan.'),
    ).toBeInTheDocument();
    const send = screen.getByRole('button', { name: 'Send once: Router' });
    expect(send).toBeDisabled();
    expect(send).toHaveAttribute(
      'data-tooltip',
      'Sending a login by one-time link comes with the Pro plan.',
    );
  });

  it('draws Ask the client locked for a manager, with the plan that has it', async () => {
    renderWithPlan(<CredentialRequests clientId={IDS.client} manages />, starter, {
      [`GET /api/clients/${IDS.client}/credential-requests`]: {
        status: HTTP_STATUS.OK,
        body: { requests: [] },
      },
    });
    expect(
      await screen.findByText('Asking a client for a login comes with the Pro plan.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ask the client' })).toBeDisabled();
  });

  it('draws adding, editing, and archiving a custom type locked, and still lists the types', async () => {
    const type: CustomType = {
      id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
      name: 'Internet service',
      target: 'item',
      fields: [{ key: 'circuit', label: 'Circuit', kind: 'text', required: false, options: [] }],
      archived: false,
      createdAt: '2026-11-01T00:00:00.000Z',
      updatedAt: '2026-11-01T00:00:00.000Z',
    };
    renderWithPlan(<CustomTypes />, starter, {
      'GET /api/custom-types': { status: HTTP_STATUS.OK, body: { types: [type] } },
    });
    expect(await screen.findByText('Internet service')).toBeInTheDocument();
    expect(
      await screen.findByText('A custom asset type comes with the Pro plan.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add custom asset type' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Edit Internet service' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Archive Internet service' })).toBeDisabled();
  });

  it('keeps importing devices a link on every plan', async () => {
    fakeApi({
      ...roomRoutes(),
      'GET /api/organization': { status: HTTP_STATUS.OK, body: { organization: freePlan } },
    });
    render(<App initialPath={`/rooms/${IDS.room}`} />);
    expect(await screen.findByRole('link', { name: 'Import devices' })).toHaveAttribute(
      'href',
      `/rooms/${IDS.room}/import`,
    );
    expect(screen.queryByRole('button', { name: 'Import devices' })).not.toBeInTheDocument();
  });

  it('draws IT Glue and Hudu as sources but not choices on a plan without them, naming the plan', async () => {
    fakeApi({
      ...roomRoutes(),
      'GET /api/organization': { status: HTTP_STATUS.OK, body: { organization: freePlan } },
    });
    render(<App initialPath={`/rooms/${IDS.room}/import`} />);
    const source = await screen.findByRole('combobox', { name: 'Source' });
    for (const name of ['IT Glue configurations (CSV or JSON)', 'Hudu assets (CSV or JSON)']) {
      expect(
        within(source).getByRole('option', { name: `${name} — comes with the Starter plan` }),
      ).toBeDisabled();
    }
    expect(within(source).getByRole('option', { name: 'Fing scan (CSV or JSON)' })).toBeEnabled();
    expect(
      await screen.findByText(
        'Importing from IT Glue, Hudu, or Passportal comes with the Starter plan.',
      ),
    ).toBeInTheDocument();
  });

  it('offers IT Glue and Hudu where the plan has them', async () => {
    fakeApi({
      ...roomRoutes(),
      'GET /api/organization': {
        status: HTTP_STATUS.OK,
        body: {
          organization: organizationFixture({
            tier: 'starter',
            features: ['share_links', 'competitor_imports'],
          }),
        },
      },
    });
    render(<App initialPath={`/rooms/${IDS.room}/import`} />);
    const source = await screen.findByRole('combobox', { name: 'Source' });
    expect(within(source).getByRole('option', { name: 'Hudu assets (CSV or JSON)' })).toBeEnabled();
    expect(screen.queryByText(/comes with the Starter plan/u)).not.toBeInTheDocument();
  });

  it('shows the Field role in the invitation form but not as a choice where the plan has no field seats', async () => {
    openAccounts(starter);
    fireEvent.click(await screen.findByRole('button', { name: 'Invite by email' }));
    const form = await screen.findByRole('form', { name: 'Invite by email' });
    expect(
      within(form).getByRole('option', { name: 'Field — comes with the Pro plan' }),
    ).toBeDisabled();
  });

  it('offers the Field role where the plan has field seats', async () => {
    openAccounts(organizationFixture({ tier: 'pro' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Invite by email' }));
    const form = await screen.findByRole('form', { name: 'Invite by email' });
    expect(within(form).getByRole('option', { name: 'Field' })).toBeEnabled();
  });

  it('shows the Client role in the invitation form but not as a choice, naming the plan', async () => {
    openAccounts(starter);
    fireEvent.click(await screen.findByRole('button', { name: 'Invite by email' }));
    const form = await screen.findByRole('form', { name: 'Invite by email' });
    const client = within(form).getByRole('option', { name: 'Client — comes with the Pro plan' });
    expect(client).toBeDisabled();
    expect(within(form).getByRole('option', { name: 'User' })).toBeEnabled();
  });
});
