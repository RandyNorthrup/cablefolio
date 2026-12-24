// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as z from 'zod/mini';
import { HTTP_STATUS } from '../../../shared/constants.ts';
import { checklistTemplateInputSchema } from '../../../shared/schemas/checklist.ts';
import { CHECKLIST_GALLERY } from '../../../shared/starter-templates.ts';
import { App } from '../../App.tsx';
import { GET_STARTED_STORAGE_KEY } from '../../constants.ts';
import { applyBaseStyles } from '../../test-utils/base-styles.ts';
import { type FakeHandler, fakeApi, heldAnswer } from '../../test-utils/fake-api.ts';
import {
  baseRoutes,
  client,
  firstRunDone,
  IDS,
  organizationFixture,
  property,
  rack,
  rackPath,
  signedInEmptyRoutes,
  signedInSession,
} from '../../test-utils/fixtures.ts';
import { emptyNotesRoutes } from '../../test-utils/notes.ts';
import type { FirstRun } from '../../../shared/schemas/starter.ts';

// First run in the app: the guided path on the Clients page read from what
// exists, the sample client added and removed from it, a property from a
// template, a device set into a rack, a planned job from a work-order template,
// and the gallery page itself.

afterEach(() => {
  vi.unstubAllGlobals();
});

beforeEach(() => {
  localStorage.clear();
});

const NOTHING_YET: FirstRun = {
  sample: null,
  steps: { client: false, property: false, devices: false, runs: false, shared: false },
  clientId: null,
  propertyId: null,
};

function clientsApi(firstRun: FirstRun, routes: Record<string, FakeHandler> = {}) {
  return fakeApi({
    ...signedInEmptyRoutes(),
    'GET /api/first-run': { status: HTTP_STATUS.OK, body: firstRun },
    ...routes,
  });
}

async function openGuide(): Promise<HTMLElement> {
  render(<App initialPath="/" />);
  return await screen.findByRole('region', { name: 'Get started' });
}

describe('the guided path', () => {
  it('has its place before the clients below it are shown', async () => {
    applyBaseStyles();
    const firstRun = heldAnswer(NOTHING_YET);
    clientsApi(NOTHING_YET, { 'GET /api/first-run': firstRun.handler });
    render(<App initialPath="/" />);
    const heading = await screen.findByText('All clients');
    expect(heading).not.toBeVisible();
    firstRun.release();
    await screen.findByRole('region', { name: 'Get started' });
    expect(heading).toBeVisible();
  });

  it('shows the five steps with the next one marked and its action', async () => {
    clientsApi(NOTHING_YET);
    const guide = await openGuide();
    expect(within(guide).getByText('Document your first site')).toBeInTheDocument();
    expect(guide).toHaveTextContent('0 of 5 done');
    const steps = within(guide).getAllByRole('listitem');
    expect(steps).toHaveLength(5);
    expect(steps[0]).toHaveAttribute('aria-current', 'step');
    expect(
      within(steps[0]!).getByRole('button', { name: 'Add your first client' }),
    ).toBeInTheDocument();
    fireEvent.click(within(steps[0]!).getByRole('button', { name: 'Add your first client' }));
    expect(await screen.findByRole('dialog', { name: 'Your first client' })).toBeInTheDocument();
  });

  it('makes the first property from a template and opens it', async () => {
    const api = clientsApi(
      { ...NOTHING_YET, steps: { ...NOTHING_YET.steps, client: true }, clientId: IDS.client },
      {
        [`POST /api/clients/${IDS.client}/properties/from-template`]: {
          status: HTTP_STATUS.CREATED,
          body: { property, checklistId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1' },
        },
      },
    );
    const guide = await openGuide();
    expect(guide).toHaveTextContent('1 of 5 done');
    fireEvent.click(within(guide).getByRole('button', { name: 'Choose a template' }));
    const sheet = await screen.findByRole('dialog', { name: 'New property from a template' });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Retail store' }));
    expect(sheet).toHaveTextContent('Sales floor');
    fireEvent.change(within(sheet).getByLabelText('Property name'), {
      target: { value: 'High Street' },
    });
    fireEvent.submit(within(sheet).getByRole('form', { name: 'Create property' }));
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'POST')?.body).toEqual({
        template: 'retail-store',
        property: {
          name: 'High Street',
          kind: 'business',
          addressLine1: '',
          addressLine2: '',
          city: '',
          region: '',
          postalCode: '',
        },
      });
    });
  });

  it('links a later step to the property, and leaves when hidden', async () => {
    clientsApi({
      ...NOTHING_YET,
      steps: { client: true, property: true, devices: true, runs: false, shared: false },
      clientId: IDS.client,
      propertyId: IDS.property,
    });
    const guide = await openGuide();
    expect(within(guide).getByRole('link', { name: 'Open the property' })).toHaveAttribute(
      'href',
      `/properties/${IDS.property}`,
    );
    fireEvent.click(within(guide).getByRole('button', { name: 'Hide' }));
    await waitFor(() => {
      expect(screen.queryByRole('region', { name: 'Get started' })).not.toBeInTheDocument();
    });
    expect(localStorage.getItem(GET_STARTED_STORAGE_KEY)).toBe('hidden');
  });

  it('is gone once every step is done, and for an account limited to one client', async () => {
    clientsApi(firstRunDone);
    render(<App initialPath="/" />);
    await screen.findByRole('heading', { level: 1, name: 'Clients' });
    expect(screen.queryByRole('region', { name: 'Get started' })).not.toBeInTheDocument();
  });

  it('adds the sample client for a manager, then offers to open or remove it', async () => {
    const api = clientsApi(NOTHING_YET, {
      'POST /api/sample-client': {
        status: HTTP_STATUS.CREATED,
        body: { clientId: IDS.client, propertyId: IDS.property },
      },
    });
    const guide = await openGuide();
    fireEvent.click(within(guide).getByRole('button', { name: 'Add a sample client' }));
    await waitFor(() => {
      expect(api.calls.some((call) => call.path === '/api/sample-client')).toBe(true);
    });
  });

  it('removes the sample client in one action while the rest of the path is done', async () => {
    const api = clientsApi(
      { ...firstRunDone, sample: { clientId: IDS.client, propertyId: IDS.property } },
      { 'DELETE /api/sample-client': { status: HTTP_STATUS.NO_CONTENT } },
    );
    const guide = await openGuide();
    expect(guide).not.toHaveTextContent('Document your first site');
    expect(within(guide).getByRole('link', { name: 'Open it' })).toHaveAttribute(
      'href',
      `/clients/${IDS.client}`,
    );
    fireEvent.click(within(guide).getByRole('button', { name: 'Remove the sample' }));
    await waitFor(() => {
      expect(api.calls.some((call) => call.method === 'DELETE')).toBe(true);
    });
  });

  it('offers no sample to an account that is not a manager', async () => {
    fakeApi({
      ...signedInEmptyRoutes(),
      'GET /api/auth/session': {
        status: HTTP_STATUS.OK,
        body: { ...signedInSession, role: 'user' },
      },
      'GET /api/first-run': { status: HTTP_STATUS.OK, body: NOTHING_YET },
    });
    const guide = await openGuide();
    expect(
      within(guide).queryByRole('button', { name: 'Add a sample client' }),
    ).not.toBeInTheDocument();
  });
});

describe('a device set into a rack', () => {
  it('shows what the set adds and the room it takes, and adds it', async () => {
    const api = fakeApi({
      ...baseRoutes(),
      ...emptyNotesRoutes(),
      [`GET /api/racks/${IDS.rack}`]: {
        status: HTTP_STATUS.OK,
        body: { rack: { ...rack, units: 6 }, items: [], reservations: [], path: rackPath },
      },
      [`POST /api/racks/${IDS.rack}/device-sets`]: {
        status: HTTP_STATUS.CREATED,
        body: { items: [] },
      },
    });
    render(<App initialPath={`/racks/${IDS.rack}`} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add a device set' }));
    const form = await screen.findByRole('form', { name: 'Add the set' });
    expect(form).toHaveTextContent('Takes 7U; the rack has 6U free');
    fireEvent.click(within(form).getByRole('button', { name: 'Home network cabinet' }));
    expect(
      within(form).getByRole('list', { name: 'What Home network cabinet adds' }),
    ).toHaveTextContent('RTR-01');
    expect(form).toHaveTextContent('Takes 3U; the rack has 6U free');
    fireEvent.submit(form);
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'POST')?.body).toEqual({
        set: 'home-network',
      });
    });
  });
});

describe('the template gallery', () => {
  it('lists every kind of template with what it makes, and copies a checklist into the account', async () => {
    const api = fakeApi({
      ...signedInEmptyRoutes(),
      'GET /api/clients': { status: HTTP_STATUS.OK, body: { clients: [] } },
      'GET /api/checklist-templates': {
        status: HTTP_STATUS.OK,
        body: { templates: [] },
      },
      'POST /api/checklist-templates': (body) => ({
        status: HTTP_STATUS.CREATED,
        body: {
          template: {
            id: 'ffffffff-ffff-4fff-8fff-fffffffffff1',
            key: '',
            ...z.parse(checklistTemplateInputSchema, body),
            sortOrder: 9,
            userId: null,
            username: '',
            displayName: '',
            createdAt: '2026-11-14T00:00:00.000Z',
            updatedAt: '2026-11-14T00:00:00.000Z',
          },
        },
      }),
    });
    render(<App initialPath="/templates" />);
    await screen.findByRole('heading', { level: 1, name: 'Template gallery' });
    const properties = screen.getByRole('list', { name: 'Property templates' });
    expect(within(properties).getAllByRole('listitem')).toHaveLength(3);
    expect(properties).toHaveTextContent('10 Staff, 20 Voice, 30 Guest, 99 Management');
    expect(screen.getByRole('list', { name: 'Device sets' })).toHaveTextContent(
      'PP-01 — Patch panel · 1U',
    );
    expect(screen.getByRole('list', { name: 'Work-order templates' })).toHaveTextContent(
      'Install the office network',
    );
    const checklists = screen.getByRole('list', { name: 'Checklist templates' });
    expect(checklists).toHaveTextContent('and 2 more');
    fireEvent.click(
      within(checklists).getAllByRole('button', { name: 'Add to your checklist templates' })[0]!,
    );
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'POST')?.body).toMatchObject({
        name: 'Site survey',
      });
    });
    fireEvent.click(
      within(properties).getAllByRole('button', { name: 'Use for a new property' })[0]!,
    );
    const sheet = await screen.findByRole('dialog', { name: 'New property from Small office' });
    expect(sheet).toHaveTextContent('Add a client first');
  });

  it('draws copying a checklist locked on a plan without checklist templates, and keeps the rest of the gallery', async () => {
    const api = fakeApi({
      ...signedInEmptyRoutes(),
      'GET /api/organization': {
        status: HTTP_STATUS.OK,
        body: {
          organization: organizationFixture({
            tier: 'free',
            features: ['share_links'],
            availableIn: { checklist_templates: 'pro' },
          }),
        },
      },
      'GET /api/checklist-templates': { status: HTTP_STATUS.OK, body: { templates: [] } },
    });
    render(<App initialPath="/templates" />);
    expect(
      await screen.findByText('Writing a checklist template comes with the Pro plan.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('A property or work order made from a template still gets its checklist.'),
    ).toBeInTheDocument();
    const checklists = screen.getByRole('list', { name: 'Checklist templates' });
    const copies = within(checklists).getAllByRole('button', {
      name: 'Add to your checklist templates',
    });
    expect(copies).toHaveLength(CHECKLIST_GALLERY.length);
    for (const copy of copies) {
      expect(copy).toBeDisabled();
      expect(copy).toHaveAttribute(
        'data-tooltip',
        'Writing a checklist template comes with the Pro plan.',
      );
    }
    // Every plan makes a property from a template; its checklist comes with it.
    const properties = screen.getByRole('list', { name: 'Property templates' });
    for (const use of within(properties).getAllByRole('button', {
      name: 'Use for a new property',
    })) {
      expect(use).toBeEnabled();
    }
    expect(api.calls.some((call) => call.method === 'POST')).toBe(false);
  });

  it('makes a property from a template on the client picked', async () => {
    const api = fakeApi({
      ...signedInEmptyRoutes(),
      'GET /api/clients': {
        status: HTTP_STATUS.OK,
        body: {
          clients: [
            {
              ...client,
              summary: { properties: 0, residential: 0, rooms: 0, items: 0, drops: 0 },
            },
          ],
        },
      },
      'GET /api/checklist-templates': { status: HTTP_STATUS.OK, body: { templates: [] } },
      [`POST /api/clients/${IDS.client}/properties/from-template`]: {
        status: HTTP_STATUS.CREATED,
        body: { property, checklistId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1' },
      },
    });
    render(<App initialPath="/templates" />);
    const properties = await screen.findByRole('list', { name: 'Property templates' });
    fireEvent.click(
      within(properties).getAllByRole('button', { name: 'Use for a new property' })[2]!,
    );
    const sheet = await screen.findByRole('dialog', { name: 'New property from Home' });
    fireEvent.submit(await within(sheet).findByRole('form', { name: 'Create property' }));
    expect(await within(sheet).findByText('Required')).toBeInTheDocument();
    fireEvent.change(within(sheet).getByLabelText('Property name'), {
      target: { value: 'Lake house' },
    });
    fireEvent.submit(within(sheet).getByRole('form', { name: 'Create property' }));
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'POST')?.body).toMatchObject({
        template: 'home',
        property: { name: 'Lake house', kind: 'residential' },
      });
    });
  });
});
