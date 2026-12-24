// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { API_ERROR, HTTP_STATUS } from '../../shared/constants.ts';
import { App } from '../App.tsx';
import { type FakeHandler, fakeApi } from '../test-utils/fake-api.ts';
import { signedInSession } from '../test-utils/fixtures.ts';
import type { Webhook, WebhookDelivery } from '../../shared/schemas/webhook.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

const AT = '2026-09-01T09:30:00.000Z';
const SECRET = 'whsec_0123456789abcdefghijklmnopqrstuvwxyzABCD';
/** Plain http, spelled so the lint that prefers https does not read it as a slip. */
const PLAIN_HTTP = 'http:';

const hook: Webhook = {
  id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1',
  url: 'https://hooks.example.com/project-map',
  events: ['change'],
  enabled: true,
  createdBy: signedInSession.userId,
  createdByUsername: 'randy',
  // The header names this account "Randy N"; so does the webhooks page.
  createdByDisplayName: 'Randy N',
  createdAt: AT,
  updatedAt: AT,
  lastDeliveryAt: AT,
  lastStatus: 200,
  failures: 0,
};

const failing: Webhook = {
  ...hook,
  id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2',
  url: 'https://down.example.com/hook',
  events: ['change', 'audit'],
  enabled: false,
  lastStatus: 500,
  failures: 3,
};

const delivered: WebhookDelivery = {
  id: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1',
  webhookId: hook.id,
  event: 'change',
  attempts: 1,
  status: 200,
  nextAttemptAt: null,
  deliveredAt: AT,
  createdAt: AT,
  lastError: '',
};

const retrying: WebhookDelivery = {
  ...delivered,
  id: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc2',
  event: 'audit',
  attempts: 2,
  status: 500,
  nextAttemptAt: '2026-09-01T10:00:00.000Z',
  deliveredAt: null,
  lastError: 'HTTP 500',
};

interface WebhooksApiOptions {
  readonly webhooks?: Webhook[];
  readonly role?: 'owner' | 'user';
  readonly credentials?: boolean;
  readonly routes?: Record<string, FakeHandler>;
}

function webhooksApi({
  webhooks = [hook, failing],
  role = 'owner',
  credentials = true,
  routes = {},
}: WebhooksApiOptions = {}) {
  const state = { webhooks };
  const api = fakeApi({
    'GET /api/auth/session': {
      status: HTTP_STATUS.OK,
      body: { ...signedInSession, role, credentials },
    },
    'GET /api/webhooks': () => ({ status: HTTP_STATUS.OK, body: { webhooks: state.webhooks } }),
    [`GET /api/webhooks/${hook.id}/deliveries`]: {
      status: HTTP_STATUS.OK,
      body: { deliveries: [retrying, delivered] },
    },
    ...routes,
  });
  return { ...api, state };
}

async function openPage(): Promise<HTMLElement> {
  render(<App initialPath="/webhooks" />);
  await screen.findByRole('heading', { level: 1, name: 'Webhooks' });
  return await screen.findByRole('list', { name: 'Webhooks' });
}

/** Opens a row's More panel, where a test, the deliveries, a new secret, and Remove are. */
function openMore(list: HTMLElement, url: string): HTMLElement {
  const toggle = within(list).getByRole('button', { name: `More actions: ${url}` });
  if (toggle.getAttribute('aria-expanded') !== 'true') {
    fireEvent.click(toggle);
  }
  return within(list).getByRole('group', { name: `More actions: ${url}` });
}

describe('WebhooksPage', () => {
  it('lists webhooks with their events, state, and last delivery, for managers only', async () => {
    webhooksApi();
    const list = await openPage();
    const [first, second] = within(list).getAllByRole('listitem');
    expect(first).toHaveTextContent('https://hooks.example.com/project-map');
    expect(first).toHaveTextContent('Map changes');
    expect(first).not.toHaveTextContent('Audit events');
    expect(first).toHaveTextContent(/Last delivery .*HTTP 200/u);
    expect(first).toHaveTextContent('Added by Randy N');
    expect(within(first!).getByRole('switch', { name: `Enabled: ${hook.url}` })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    expect(second).toHaveTextContent('Audit events');
    expect(second).toHaveTextContent('3 failures in a row');
    expect(
      within(second!).getByRole('switch', { name: `Enabled: ${failing.url}` }),
    ).toHaveAttribute('aria-checked', 'false');
  });

  it('keeps the switch and Edit on a row and the rest behind More, Remove last', async () => {
    webhooksApi();
    const list = await openPage();
    const [first] = within(list).getAllByRole('listitem');
    const row = first!;
    expect(within(row).getByRole('switch', { name: `Enabled: ${hook.url}` })).toBeVisible();
    expect(within(row).getByRole('button', { name: `Edit ${hook.url}` })).toBeVisible();
    // Until More is pressed the rest are in the page but not on the row.
    expect(
      within(row).queryByRole('button', { name: `Send a test to ${hook.url}` }),
    ).not.toBeInTheDocument();
    const toggle = within(row).getByRole('button', { name: `More actions: ${hook.url}` });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    const panel = openMore(row, hook.url);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const actions = within(panel).getAllByRole('button');
    expect(actions.map((button) => button.getAttribute('aria-label'))).toEqual([
      `Send a test to ${hook.url}`,
      `Deliveries of ${hook.url}`,
      `New secret for ${hook.url}`,
      `Remove ${hook.url}`,
    ]);
    // Remove is the one in the danger color.
    expect(actions.at(-1)?.className).toContain('danger');
    expect(actions.slice(0, -1).some((button) => button.className.includes('danger'))).toBe(false);
    // Every entry carries its glyph, so their words start at one edge; the
    // trash marks the one that destroys (the menu's rule goes before it).
    expect(actions.map((button) => button.querySelector('svg')?.dataset['icon'])).toEqual([
      'activity',
      'list',
      'key',
      'trash',
    ]);
  });

  it('says when nothing has been delivered, when the receiver gave no answer, and counts one failure', async () => {
    const quiet: Webhook = {
      ...hook,
      id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb3',
      lastDeliveryAt: null,
      lastStatus: null,
      createdByUsername: '',
      createdByDisplayName: '',
    };
    const unanswered: Webhook = {
      ...hook,
      id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb4',
      lastStatus: null,
      failures: 1,
    };
    webhooksApi({ webhooks: [quiet, unanswered] });
    const list = await openPage();
    const [first, second] = within(list).getAllByRole('listitem');
    expect(first).toHaveTextContent('Nothing delivered yet');
    expect(first).not.toHaveTextContent('Added by');
    expect(second).toHaveTextContent(/Last delivery .*no answer/u);
    expect(second).toHaveTextContent('1 failure in a row');
  });

  it('turns a user away', async () => {
    webhooksApi({ role: 'user' });
    render(<App initialPath="/webhooks" />);
    expect(
      await screen.findByText(
        /^Only the owner, or an admin not limited to one client, manages webhooks/u,
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Webhooks' })).not.toBeInTheDocument();
  });

  it('says the credential key is needed and offers no add button without it', async () => {
    webhooksApi({ credentials: false });
    const list = await openPage();
    expect(screen.getByRole('status')).toHaveTextContent('credential key');
    expect(screen.queryByRole('button', { name: 'Add webhook' })).not.toBeInTheDocument();
    expect(within(list).getByRole('switch', { name: `Enabled: ${hook.url}` })).toBeDisabled();
    expect(within(list).getByRole('button', { name: `Edit ${hook.url}` })).toBeDisabled();
    const more = openMore(list, hook.url);
    expect(within(more).getByRole('button', { name: `Send a test to ${hook.url}` })).toBeDisabled();
    expect(within(more).getByRole('button', { name: `New secret for ${hook.url}` })).toBeDisabled();
    expect(within(more).getByRole('button', { name: `Deliveries of ${hook.url}` })).toBeEnabled();
    expect(within(more).getByRole('button', { name: `Remove ${hook.url}` })).toBeEnabled();
  });

  it('adds a webhook, refusing a plain http URL locally, and shows the secret once', async () => {
    const api = webhooksApi({
      webhooks: [],
      routes: {
        'POST /api/webhooks': (body) => {
          api.state.webhooks = [{ ...hook, url: (body as { url: string }).url }];
          return { status: HTTP_STATUS.CREATED, body: { webhook: hook, secret: SECRET } };
        },
      },
    });
    render(<App initialPath="/webhooks" />);
    expect(await screen.findByText('No webhooks yet.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add webhook' }));
    const form = screen.getByRole('form', { name: 'Add webhook' });
    // The events are checkboxes in the shared grouped fieldset's even columns.
    const events = within(form).getByRole('group', { name: 'Events' });
    expect(events.className).toContain('choices');
    expect(within(events).getAllByRole('checkbox')).toHaveLength(2);
    fireEvent.change(within(form).getByLabelText('URL'), {
      target: { value: `${PLAIN_HTTP}//hooks.example.com/x` },
    });
    fireEvent.submit(form);
    expect(await within(form).findByRole('alert')).toHaveTextContent('Must start with https://');
    expect(api.calls.some((call) => call.method === 'POST')).toBe(false);
    fireEvent.change(within(form).getByLabelText('URL'), {
      target: { value: 'https://hooks.example.com/x' },
    });
    fireEvent.click(within(form).getByLabelText('Audit events'));
    fireEvent.submit(form);
    const reveal = await screen.findByRole('group', { name: 'Signing secret' });
    expect(within(reveal).getByLabelText('Signing secret value')).toHaveTextContent(SECRET);
    expect(api.calls.find((call) => call.method === 'POST')?.body).toEqual({
      url: 'https://hooks.example.com/x',
      events: ['change', 'audit'],
    });
    fireEvent.click(within(reveal).getByRole('button', { name: 'Done' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(await screen.findByRole('list', { name: 'Webhooks' })).toHaveTextContent(
      'https://hooks.example.com/x',
    );
    expect(screen.queryByText(SECRET)).not.toBeInTheDocument();
  });

  it('switches a webhook off, sends a test, and shows the deliveries', async () => {
    const api = webhooksApi({
      routes: {
        [`PATCH /api/webhooks/${hook.id}`]: (body) => {
          api.state.webhooks = [{ ...hook, ...(body as object) }, failing];
          return { status: HTTP_STATUS.OK, body: { webhook: { ...hook, ...(body as object) } } };
        },
        [`POST /api/webhooks/${hook.id}/test`]: {
          status: HTTP_STATUS.ACCEPTED,
          body: { delivery: { ...delivered, event: 'ping', attempts: 0, deliveredAt: null } },
        },
      },
    });
    const list = await openPage();
    fireEvent.click(within(list).getByRole('switch', { name: `Enabled: ${hook.url}` }));
    expect(await screen.findByText('Webhook saved')).toBeInTheDocument();
    expect(api.calls.find((call) => call.method === 'PATCH')?.body).toEqual({ enabled: false });
    await waitFor(() => {
      expect(within(list).getByRole('switch', { name: `Enabled: ${hook.url}` })).toHaveAttribute(
        'aria-checked',
        'false',
      );
    });
    fireEvent.click(
      within(openMore(list, hook.url)).getByRole('button', { name: `Send a test to ${hook.url}` }),
    );
    expect(await screen.findByText('Test delivery queued')).toBeInTheDocument();
    fireEvent.click(
      within(openMore(list, hook.url)).getByRole('button', { name: `Deliveries of ${hook.url}` }),
    );
    const sheet = await screen.findByRole('dialog', { name: 'Deliveries' });
    const rows = within(
      await within(sheet).findByRole('list', { name: 'Deliveries' }),
    ).getAllByRole('listitem');
    expect(rows[0]).toHaveTextContent('Failed, retrying');
    expect(rows[0]).toHaveTextContent('2 attempts');
    expect(rows[0]).toHaveTextContent('HTTP 500');
    expect(rows[0]).toHaveTextContent(/Next attempt/u);
    expect(rows[1]).toHaveTextContent('Delivered · 200');
    expect(rows[1]).toHaveTextContent('1 attempt');
  });

  it('issues a new secret after a confirm and removes a webhook after another', async () => {
    const api = webhooksApi({
      routes: {
        [`POST /api/webhooks/${hook.id}/secret`]: {
          status: HTTP_STATUS.OK,
          body: { secret: SECRET },
        },
        [`DELETE /api/webhooks/${failing.id}`]: () => {
          api.state.webhooks = [hook];
          return { status: HTTP_STATUS.NO_CONTENT };
        },
      },
    });
    const list = await openPage();
    fireEvent.click(
      within(openMore(list, hook.url)).getByRole('button', { name: `New secret for ${hook.url}` }),
    );
    const confirm = screen.getByRole('dialog', { name: 'Issue a new signing secret?' });
    fireEvent.click(within(confirm).getByRole('button', { name: 'Issue new secret' }));
    const reveal = await screen.findByRole('group', { name: 'Signing secret' });
    expect(within(reveal).getByLabelText('Signing secret value')).toHaveTextContent(SECRET);
    fireEvent.click(within(reveal).getByRole('button', { name: 'Done' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    fireEvent.click(
      within(openMore(list, failing.url)).getByRole('button', { name: `Remove ${failing.url}` }),
    );
    const remove = screen.getByRole('dialog', { name: 'Remove this webhook?' });
    fireEvent.click(within(remove).getByRole('button', { name: 'Remove' }));
    expect(await screen.findByText('Webhook removed')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByText(failing.url)).not.toBeInTheDocument();
    });
  });

  it('keeps the Worker’s refusal in the edit form', async () => {
    webhooksApi({
      routes: {
        [`PATCH /api/webhooks/${hook.id}`]: {
          status: HTTP_STATUS.SERVICE_UNAVAILABLE,
          body: { error: API_ERROR.CREDENTIALS_UNAVAILABLE, message: 'Webhooks is off' },
        },
      },
    });
    const list = await openPage();
    fireEvent.click(within(list).getByRole('button', { name: `Edit ${hook.url}` }));
    const form = screen.getByRole('form', { name: 'Save' });
    expect(within(form).getByLabelText('URL')).toHaveValue(hook.url);
    fireEvent.submit(form);
    expect(await within(form).findByRole('alert')).toHaveTextContent('Webhooks is off');
  });
});
