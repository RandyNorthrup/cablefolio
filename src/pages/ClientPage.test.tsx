// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { App } from '../App.tsx';
import * as saveFile from '../save-file.ts';
import { emptyContactsRoutes } from '../test-utils/contacts.ts';
import { type FakeHandler, fakeApi } from '../test-utils/fake-api.ts';
import { expectNotOffered, expectOffered, fieldSession } from '../test-utils/field-seat.tsx';
import {
  baseRoutes,
  client,
  clientPath,
  emptyCounts,
  IDS,
  locationCardsRoute,
  organizationFixture,
  property,
  signedInSession,
} from '../test-utils/fixtures.ts';
import { openMoreActions } from '../test-utils/more-actions.ts';
import { emptyAttachmentRoutes, emptyNotesRoutes, emptyPhotoRoutes } from '../test-utils/notes.ts';
import { openPart, openSettled, sectionNames } from '../test-utils/record-parts.ts';
import type { Circuit } from '../../shared/schemas/circuit.ts';
import type { Property } from '../../shared/schemas/property.ts';
import type { RecordSection } from '../navigation.ts';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const PAGE = `/api/clients/${IDS.client}`;

/** The client page with its routes (plus any overrides), at `part`, once its heading shows. */
async function openClient(
  extra: Record<string, FakeHandler> = {},
  part: '' | `/${RecordSection<'client'>}` = '',
  properties: readonly Property[] = [property],
) {
  const api = fakeApi({
    ...baseRoutes(),
    ...emptyNotesRoutes(),
    ...emptyContactsRoutes(),
    ...emptyAttachmentRoutes(),
    ...emptyPhotoRoutes(),
    ...extra,
    [`GET /api/clients/${IDS.client}`]: {
      status: HTTP_STATUS.OK,
      body: { client, properties, path: clientPath },
    },
  });
  render(<App initialPath={`/clients/${IDS.client}${part}`} />);
  expect(await screen.findByRole('heading', { level: 1, name: 'Acme Dental' })).toBeInTheDocument();
  return api;
}

/** The lists behind the parts of the page that `baseRoutes` does not answer, with nothing in them. */
const emptyLists: Record<string, FakeHandler> = Object.fromEntries(
  [
    ['circuits', 'circuits'],
    ['articles', 'articles'],
    ['records', 'records'],
    ['vault', 'entries'],
    ['credential-requests', 'requests'],
    ['secret-links', 'links'],
  ].map(([path, key]) => [
    `GET ${PAGE}/${path!}`,
    { status: HTTP_STATUS.OK, body: { [key!]: [] } },
  ]),
);

const circuit: Circuit = {
  id: IDS.connection,
  clientId: IDS.client,
  provider: 'Quantum',
  reference: 'QF-2201',
  bandwidthDownMbps: 1000,
  bandwidthUpMbps: 100,
  handoff: '',
  aEnd: '',
  zEnd: '',
  supportPhone: '',
  accountNumber: '',
  monthlyCostCents: 19_900,
  contractStart: '',
  contractEnd: '',
  notes: '',
  sortOrder: 0,
  createdAt: client.createdAt,
  updatedAt: client.updatedAt,
};

/** A Free organization holding `used` of its three properties. */
function onPlan(used: number) {
  return {
    'GET /api/organization': {
      status: HTTP_STATUS.OK,
      body: {
        organization: organizationFixture({
          tier: 'free',
          limits: {
            ...organizationFixture().limits,
            properties: { used, cap: 3 },
          },
        }),
      },
    },
  };
}

describe('the plan’s cap on properties', () => {
  it('draws Add property locked at the Free plan’s three, saying why', async () => {
    await openClient(onPlan(3));
    const sentence = 'The Free plan holds 3 properties, and every one is in use.';
    expect(
      await screen.findByText(`${sentence} Archived properties count, since they are kept.`),
    ).toBeInTheDocument();
    const locked = screen.getByRole('button', { name: 'Add property' });
    expect(locked).toBeDisabled();
    expect(locked).toHaveAttribute('data-tooltip', sentence);
  });

  it('leaves Add property open below the cap', async () => {
    await openClient(onPlan(2));
    expect(await screen.findByRole('button', { name: 'Add property' })).toBeEnabled();
    expect(screen.queryByText(/every one is in use/u)).not.toBeInTheDocument();
  });
});

describe('ClientPage', () => {
  it('shows the breadcrumb, facts, and property links', async () => {
    await openClient();
    expect(screen.getByRole('navigation', { name: 'Breadcrumb' })).toHaveTextContent('Clients');
    const link = within(screen.getByRole('main')).getByRole('link', { name: /Clinic/u });
    expect(link).toHaveAttribute('href', `/properties/${IDS.property}`);
    expect(link).toHaveTextContent('1 Main St, Springfield, OR');
    // The client carries its own photos and files, the photos above its archive
    // of everything beneath, on the part of its page for documents.
    openPart('Documents');
    expect(await screen.findByText('No photos yet.')).toBeInTheDocument();
    expect(await screen.findByText('No files yet.')).toBeInTheDocument();
    const photos = screen.getByRole('region', { name: 'Photos' });
    expect(screen.getByRole('region', { name: 'Files' })).toBeInTheDocument();
    expect(
      within(photos).getByText('Archived photos from every property', { selector: 'summary' }),
    ).toBeInTheDocument();
  });

  it.each(['List', 'Cards'])(
    'keeps Show archived in reach when every property is archived, seen as %s',
    async (view) => {
      await openClient(locationCardsRoute('property', [property]), '', [
        { ...property, archivedAt: '2026-09-01T00:00:00.000Z' },
      ]);
      const list = within(await screen.findByRole('region', { name: /^Properties/u }));
      fireEvent.click(list.getByRole('button', { name: view }));
      expect(list.queryByRole('link', { name: /Clinic/u })).toBeNull();
      expect(await list.findByText(/^Every property is archived/u)).toBeInTheDocument();
      fireEvent.click(list.getByRole('button', { name: 'Show archived' }));
      expect(await list.findByRole('link', { name: /Clinic/u })).toBeInTheDocument();
    },
  );

  it('says the short ID once, in the header, not again under the breadcrumb', async () => {
    fakeApi({
      ...baseRoutes(),
      ...emptyNotesRoutes(),
      ...emptyContactsRoutes(),
      ...emptyAttachmentRoutes(),
      ...emptyPhotoRoutes(),
      [`GET /api/clients/${IDS.client}`]: {
        status: HTTP_STATUS.OK,
        body: {
          client: { ...client, identifier: 'CL329' },
          properties: [property],
          path: [{ ...clientPath[0]!, identifier: 'CL329' }],
        },
      },
    });
    render(<App initialPath={`/clients/${IDS.client}`} />);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Acme Dental' }),
    ).toBeInTheDocument();
    // One place on the page carries it: the path line under the name.
    expect(screen.queryAllByLabelText('Short ID path')).toHaveLength(1);
    expect(screen.getByLabelText('Short ID path')).toHaveTextContent('CL329');
    expect(screen.getByLabelText('Short ID')).toHaveTextContent('CL329');
    // The breadcrumb names the trail, not the ID.
    expect(screen.getByRole('navigation', { name: 'Breadcrumb' })).not.toHaveTextContent('CL329');
  });

  it('puts the Contacts and Articles add buttons in the heading row like every other section', async () => {
    await openClient({
      [`GET /api/clients/${IDS.client}/articles`]: {
        status: HTTP_STATUS.OK,
        body: { articles: [] },
      },
    });
    for (const [part, title, label] of [
      ['Overview', 'Contacts', 'Add contact'],
      ['Documents', 'Articles', 'New article'],
    ] as const) {
      openPart(part);
      const section = screen.getByRole('region', { name: title });
      const heading = within(section).getByRole('heading', { name: title });
      const add = await within(section).findByRole('button', { name: label });
      // The heading row holds the add control; the empty box below holds the hint.
      expect(heading.parentElement).toContainElement(add);
      expect(add.compareDocumentPosition(await within(section).findByText(/yet/u))).toBe(
        Node.DOCUMENT_POSITION_FOLLOWING,
      );
    }
  });

  it('gives Photos, Files, and Notes the same grammar as every other section', async () => {
    await openClient();
    for (const [part, title, label, hint] of [
      ['Documents', 'Photos', 'Add photo', 'Help: photos'],
      ['Documents', 'Files', 'Add file', 'Help: files'],
      ['Overview', 'Notes', 'Write a note', 'Help: notes'],
    ] as const) {
      openPart(part);
      const section = screen.getByRole('region', { name: title });
      const heading = within(section).getByRole('heading', { name: title });
      const add = await within(section).findByRole('button', { name: label });
      const help = within(section).getByRole('button', { name: hint });
      // The action and the hint behind its help icon are in the heading row…
      expect(heading.parentElement).toContainElement(add);
      expect(heading.parentElement).toContainElement(help);
      // …the help beside the title it explains, as on every section, and not
      // among the actions across the row from it.
      expect(heading.nextElementSibling).toContainElement(help);
      expect(add.parentElement).not.toContainElement(help);
      // …and the box below says its one line and nothing else.
      const empty = await within(section).findByText(`No ${title.toLowerCase()} yet.`);
      expect(empty.parentElement?.textContent).toBe(`No ${title.toLowerCase()} yet.`);
    }
  });

  it('edits the client and sends a PATCH', async () => {
    const api = fakeApi({
      ...baseRoutes(),
      ...emptyNotesRoutes(),
      ...emptyContactsRoutes(),
      [`GET /api/clients/${IDS.client}`]: {
        status: HTTP_STATUS.OK,
        body: { client, properties: [], path: clientPath },
      },
      [`PATCH /api/clients/${IDS.client}`]: { status: HTTP_STATUS.OK, body: { client } },
    });
    render(<App initialPath={`/clients/${IDS.client}`} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit client' }));
    const name = screen.getByLabelText('Client name');
    expect(name).toHaveValue('Acme Dental');
    fireEvent.change(name, { target: { value: 'Acme Dental Group' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save client' }));
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'PATCH')?.body).toEqual({
        name: 'Acme Dental Group',
        identifier: '',
      });
    });
  });

  it('shows cascade counts before deleting, then deletes and returns to the list', async () => {
    const api = fakeApi({
      ...baseRoutes(),
      ...emptyNotesRoutes(),
      ...emptyContactsRoutes(),
      'GET /api/clients': { status: HTTP_STATUS.OK, body: { clients: [] } },
      [`GET /api/clients/${IDS.client}`]: {
        status: HTTP_STATUS.OK,
        body: { client, properties: [property], path: clientPath },
      },
      [`GET /api/clients/${IDS.client}/counts`]: {
        status: HTTP_STATUS.OK,
        body: { ...emptyCounts, properties: 1, rooms: 2, items: 3 },
      },
      [`DELETE /api/clients/${IDS.client}`]: { status: HTTP_STATUS.NO_CONTENT },
    });
    render(<App initialPath={`/clients/${IDS.client}`} />);
    await openMoreActions();
    fireEvent.click(await screen.findByRole('button', { name: 'Delete Acme Dental' }));
    expect(await screen.findByText(/1 property, 2 rooms, 3 devices/u)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Clients' })).toBeInTheDocument();
    expect(api.calls.some((call) => call.method === 'DELETE')).toBe(true);
  });

  it('explains a vanished client', async () => {
    fakeApi({ ...baseRoutes() });
    render(<App initialPath={`/clients/${IDS.client}`} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('no longer exists');
  });

  it('shows no delete button to a user, who may not delete a client', async () => {
    await openClient({
      'GET /api/auth/session': {
        status: HTTP_STATUS.OK,
        body: { ...signedInSession, role: 'user' },
      },
    });
    // The other actions of the panel are drawn, so it is the delete that is missing.
    await openMoreActions();
    expect(screen.queryByRole('button', { name: 'Delete Acme Dental' })).not.toBeInTheDocument();
  });
});

describe('ClientPage, part by part', () => {
  it.each([
    [
      'Overview',
      '',
      'Acme Dental',
      [
        'At a glance',
        'Properties',
        'Contacts',
        'About',
        'Responsible person',
        'Tags',
        'Relationships',
        'Notes',
      ],
    ],
    ['Network', '/network', 'Network · Acme Dental', ['VLANs and subnets', 'WLANs', 'Circuits']],
    [
      'Credentials',
      '/credentials',
      'Credentials · Acme Dental',
      ['Vault', 'Credential requests', 'One-time links'],
    ],
    ['Documents', '/files', 'Documents · Acme Dental', ['Articles', 'Records', 'Photos', 'Files']],
    ['Requests', '/requests', 'Requests · Acme Dental', ['Service requests']],
    ['Reports', '/reports', 'Reports · Acme Dental', ['Report', 'Spreadsheets']],
    ['History', '/history', 'History · Acme Dental', ['History']],
  ] as const)(
    'shows on %s its own sections and no other’s',
    async (part, address, title, sections) => {
      await openClient(
        {
          ...emptyLists,
          'GET /api/auth/session': {
            status: HTTP_STATUS.OK,
            body: { ...signedInSession, credentials: true },
          },
        },
        address,
      );
      await waitFor(() => {
        expect(sectionNames()).toEqual(sections);
      });
      const parts = screen.getByRole('navigation', { name: 'Parts of this page' });
      expect(within(parts).getByRole('link', { current: 'page' })).toHaveTextContent(part);
      expect(document.title.startsWith(title)).toBe(true);
    },
  );

  it('puts the telecom audit beside the circuits’ heading, once there is a circuit to audit', async () => {
    const saved: string[] = [];
    vi.spyOn(saveFile, 'saveBlob').mockImplementation((_blob, name) => {
      saved.push(name);
    });
    await openClient(
      {
        ...emptyLists,
        [`GET ${PAGE}/circuits`]: { status: HTTP_STATUS.OK, body: { circuits: [circuit] } },
      },
      '/network',
    );
    const audit = await screen.findByRole('button', { name: 'Audit CSV' });
    const section = screen.getByRole('region', { name: 'Circuits' });
    const heading = within(section).getByRole('heading', { name: 'Circuits' });
    // In the heading row, before the add that ends it, and not over the table.
    expect(heading.parentElement).toContainElement(audit);
    expect(audit.nextElementSibling).toBe(
      within(section).getByRole('button', { name: 'Add circuit' }),
    );
    fireEvent.click(audit);
    expect(saved).toEqual(['acme-dental-telecom-audit.csv']);
  });

  it('offers no telecom audit of a client with no circuits', async () => {
    await openClient(emptyLists, '/network');
    expect(await screen.findByText(/^No circuits yet/u)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add circuit' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Audit CSV' })).toBeNull();
  });
});

/**
 * What changes a client, by the part of its page it is on. `settled` is what
 * the part's lists say once each has answered: a control missing by then is
 * one that is not offered, rather than one not drawn yet.
 */
const CHANGES = [
  {
    part: 'Overview',
    settled: [/^No contacts yet/u, /^No notes yet/u, /^No tags yet/u, /^No relationships yet/u],
    names: [
      'Edit client',
      'Add property',
      'New from template',
      'Add contact',
      'Write a note',
      'Add tag',
      'Assign responsibility',
      'Add relationship',
    ],
  },
  {
    part: 'Network',
    settled: [/^No VLANs yet/u, /^No WLANs yet/u, /^No circuits yet/u],
    names: ['Add VLAN', 'Add WLAN', 'Add circuit'],
  },
  { part: 'Requests', settled: [/^No service requests yet/u], names: ['Add request'] },
  {
    part: 'Documents',
    settled: [/^No articles yet/u, /^No records yet/u, /^No files yet/u, /^No photos yet/u],
    names: ['New article', 'Add record', 'Add file'],
  },
] as const;

describe('ClientPage for a field seat', () => {
  it('offers a field seat its photo capture and nothing that changes the client', async () => {
    await openClient({
      ...emptyLists,
      'GET /api/auth/session': { status: HTTP_STATUS.OK, body: fieldSession },
    });
    expectOffered(['Topology map']);
    for (const { part, settled, names } of CHANGES) {
      await openSettled(part, settled);
      expectNotOffered(names);
    }
    // The part left open is the one with the photos.
    expect(screen.getByRole('button', { name: 'Add photo' })).toBeInTheDocument();
    await openMoreActions();
    expectNotOffered(['Archive client', 'Delete Acme Dental']);
  });

  it('still offers an owner every one of them', async () => {
    await openClient(emptyLists);
    for (const { part, settled, names } of CHANGES) {
      await openSettled(part, settled);
      expectOffered(names);
    }
    expect(screen.getByRole('button', { name: 'Add photo' })).toBeInTheDocument();
    await openMoreActions();
    expectOffered(['Archive client', 'Delete Acme Dental']);
  });
});
