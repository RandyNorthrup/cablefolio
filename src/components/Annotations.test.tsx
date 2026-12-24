// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { App } from '../App.tsx';
import { fakeApi, type FakeHandler } from '../test-utils/fake-api.ts';
import * as fixtures from '../test-utils/fixtures.ts';
import { AnnotationFacts } from './AnnotationFilter.tsx';
import type { RelationshipView } from '../../shared/schemas/relationship.ts';
import type { ResponsiblePerson } from '../../shared/schemas/responsibility.ts';
import type { Tag } from '../../shared/schemas/tag.ts';

const AT = '2026-09-08T12:00:00.000Z';
const TAG: Tag = {
  id: fixtures.IDS.switchItem,
  name: 'Critical',
  color: 'red',
  createdAt: AT,
  updatedAt: AT,
};
const PERSON: ResponsiblePerson = { kind: 'contact', id: fixtures.IDS.room, name: 'Ana Contact' };
const PATH = `/api/annotations/client/${fixtures.IDS.client}`;

afterEach(() => {
  vi.unstubAllGlobals();
});

function routes(): Record<string, FakeHandler> {
  return {
    ...fixtures.baseRoutes(),
    [`GET /api/clients/${fixtures.IDS.client}`]: {
      status: HTTP_STATUS.OK,
      body: { client: fixtures.client, properties: [fixtures.property], path: fixtures.clientPath },
    },
    [`GET ${PATH}/tags`]: { status: HTTP_STATUS.OK, body: { tags: [] } },
    [`GET ${PATH}/responsible`]: { status: HTTP_STATUS.OK, body: { responsible: null } },
    [`GET ${PATH}/relationships`]: { status: HTTP_STATUS.OK, body: { relationships: [] } },
    'GET /api/annotations': { status: HTTP_STATUS.OK, body: { nodes: [] } },
  };
}

/** The property page with the core switch tagged Critical and Ana responsible for it; its Rooms region. */
async function openAnnotatedProperty(): Promise<HTMLElement> {
  fakeApi({
    ...routes(),
    [`GET /api/properties/${fixtures.IDS.property}`]: {
      status: HTTP_STATUS.OK,
      body: { property: fixtures.property, rooms: [fixtures.room], path: fixtures.propertyPath },
    },
    [`GET /api/properties/${fixtures.IDS.property}/inventory`]: {
      status: HTTP_STATUS.OK,
      body: { items: [fixtures.switchItem, fixtures.panel] },
    },
    'GET /api/annotations': {
      status: HTTP_STATUS.OK,
      body: {
        nodes: [{ type: 'item', id: fixtures.IDS.switchItem, tags: [TAG], responsible: PERSON }],
      },
    },
  });
  render(<App initialPath={`/properties/${fixtures.IDS.property}/devices`} />);
  // The part is drawn again once the map has loaded, so the button comes first.
  fireEvent.click(await screen.findByRole('button', { name: 'By room' }));
  return screen.getByRole('region', { name: /^Devices/u });
}

describe('node annotation UI', () => {
  it('adds a colored tag and requires confirmation before removing it', async () => {
    let tags: Tag[] = [];
    const api = fakeApi({
      ...routes(),
      [`GET ${PATH}/tags`]: () => ({ status: HTTP_STATUS.OK, body: { tags } }),
      [`POST ${PATH}/tags`]: (body) => {
        expect(body).toEqual({ name: 'Critical', color: 'red' });
        tags = [TAG];
        return { status: HTTP_STATUS.CREATED, body: { tag: TAG } };
      },
      [`PATCH ${PATH}/tags/${TAG.id}`]: (body) => {
        expect(body).toEqual({ color: 'green' });
        tags = [{ ...TAG, color: 'green' }];
        return { status: HTTP_STATUS.OK, body: { tags } };
      },
      [`DELETE ${PATH}/tags/${TAG.id}`]: () => {
        tags = [];
        return { status: HTTP_STATUS.NO_CONTENT };
      },
    });
    render(<App initialPath={`/clients/${fixtures.IDS.client}`} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add tag' }));
    const dialog = screen.getByRole('dialog', { name: 'Add tag' });
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Tag name' }), {
      target: { value: 'Critical' },
    });
    fireEvent.change(within(dialog).getByRole('combobox', { name: 'Color' }), {
      target: { value: 'red' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add tag' }));
    const list = await screen.findByRole('list', { name: 'Tags' });
    expect(await within(list).findByText('Critical')).toBeInTheDocument();
    fireEvent.click(within(list).getByRole('button', { name: 'Change color of Critical' }));
    const colourDialog = screen.getByRole('dialog', { name: 'Color for Critical' });
    expect(within(colourDialog).getByRole('combobox', { name: 'Color' })).toHaveValue('red');
    fireEvent.change(within(colourDialog).getByRole('combobox', { name: 'Color' }), {
      target: { value: 'green' },
    });
    fireEvent.click(within(colourDialog).getByRole('button', { name: 'Save color' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Color for Critical' })).not.toBeInTheDocument();
    });
    expect(api.calls.filter((call) => call.method === 'PATCH')).toEqual([
      { method: 'PATCH', path: `${PATH}/tags/${TAG.id}`, body: { color: 'green' } },
    ]);
    fireEvent.click(within(list).getByRole('button', { name: 'Remove tag Critical' }));
    expect(api.calls.filter((call) => call.method === 'DELETE')).toHaveLength(0);
    const confirm = screen.getByRole('dialog', { name: 'Remove tag?' });
    fireEvent.click(within(confirm).getByRole('button', { name: 'Remove' }));
    await waitFor(() => {
      expect(screen.queryByRole('list', { name: 'Tags' })).not.toBeInTheDocument();
    });
    expect(api.calls.filter((call) => call.method === 'DELETE')).toHaveLength(1);
  });

  it('assigns contact or account identities and keeps failed saves open', async () => {
    let responsible: ResponsiblePerson | null = null;
    const account: ResponsiblePerson = {
      kind: 'account',
      id: fixtures.IDS.owner,
      name: 'Jo Account',
    };
    let allowSave = false;
    const api = fakeApi({
      ...routes(),
      [`GET ${PATH}/people`]: { status: HTTP_STATUS.OK, body: { people: [PERSON, account] } },
      [`GET ${PATH}/responsible`]: () => ({ status: HTTP_STATUS.OK, body: { responsible } }),
      [`DELETE ${PATH}/responsible`]: () => {
        responsible = null;
        return { status: HTTP_STATUS.NO_CONTENT };
      },
      [`PUT ${PATH}/responsible`]: (body) => {
        expect(body).toEqual({ kind: 'account', id: account.id });
        if (!allowSave)
          return {
            status: HTTP_STATUS.NOT_FOUND,
            body: { error: 'not_found', message: 'Responsible person not found' },
          };
        responsible = account;
        return { status: HTTP_STATUS.OK, body: { responsible } };
      },
    });
    render(<App initialPath={`/clients/${fixtures.IDS.client}`} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Assign responsibility' }));
    const select = await screen.findByRole('combobox', { name: 'Responsible person' });
    expect(
      within(select).getByRole('option', { name: 'Ana Contact (contact)' }),
    ).toBeInTheDocument();
    fireEvent.change(select, { target: { value: `account:${account.id}` } });
    fireEvent.click(screen.getByRole('button', { name: 'Save responsible person' }));
    expect(await screen.findByText('Responsible person not found')).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    allowSave = true;
    fireEvent.click(screen.getByRole('button', { name: 'Save responsible person' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(await screen.findByText('Jo Account (account)')).toBeInTheDocument();
    expect(api.calls.filter((call) => call.method === 'PUT')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Clear responsibility' }));
    expect(api.calls.filter((call) => call.method === 'DELETE')).toHaveLength(0);
    const clearDialog = screen.getByRole('dialog', { name: 'Clear responsibility?' });
    fireEvent.click(within(clearDialog).getByRole('button', { name: 'Clear' }));
    const none = await screen.findByText('No responsible person assigned.');
    // The one empty state the other sections draw: its box and its icon.
    expect(none.parentElement?.className).toContain('empty');
    expect(none.parentElement?.querySelector('svg')).toHaveAttribute('data-icon', 'user');
    expect(api.calls.filter((call) => call.method === 'DELETE').map((call) => call.path)).toEqual([
      `${PATH}/responsible`,
    ]);
  });

  it('displays inverse relationship phrases and selects record metadata without revealing secrets', async () => {
    const relation: RelationshipView = {
      id: fixtures.IDS.rack,
      kind: 'documents',
      direction: 'in',
      other: {
        type: 'record',
        id: fixtures.IDS.switchItem,
        name: 'Domain contract',
        href: `/clients/${fixtures.IDS.client}`,
        path: fixtures.clientPath,
      },
      note: 'Renewal dependency',
      createdAt: AT,
    };
    let relationships: RelationshipView[] = [relation];
    const api = fakeApi({
      ...routes(),
      [`GET ${PATH}/relationships`]: () => ({ status: HTTP_STATUS.OK, body: { relationships } }),
      [`DELETE ${PATH}/relationships/${relation.id}`]: () => {
        relationships = [];
        return { status: HTTP_STATUS.NO_CONTENT };
      },
      [`GET ${PATH}/candidates?q=Domain`]: {
        status: HTTP_STATUS.OK,
        body: { endpoints: [relation.other], truncated: false },
      },
      [`POST ${PATH}/relationships`]: (body) => {
        expect(body).toEqual({
          kind: 'depends_on',
          toType: 'record',
          toId: fixtures.IDS.switchItem,
          note: '',
        });
        return {
          status: HTTP_STATUS.CREATED,
          body: { relationship: { ...relation, direction: 'out', kind: 'depends_on' } },
        };
      },
    });
    render(<App initialPath={`/clients/${fixtures.IDS.client}`} />);
    const list = await screen.findByRole('list', { name: 'Relationships' });
    expect(within(list).getByText(/documented by/u)).toBeInTheDocument();
    expect(within(list).queryByText(/depends on/u)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add relationship' }));
    const dialog = screen.getByRole('dialog', { name: 'Add relationship' });
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Find related record' }), {
      target: { value: 'Domain' },
    });
    const select = await within(dialog).findByRole('combobox', { name: 'Related record' });
    fireEvent.change(select, { target: { value: `record:${fixtures.IDS.switchItem}` } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add relationship' }));
    await waitFor(() => {
      expect(
        api.calls.filter((call) => call.method === 'POST' && call.path.endsWith('/relationships')),
      ).toHaveLength(1);
    });
    expect(api.calls.some((call) => call.path.includes('/reveal'))).toBe(false);
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    fireEvent.click(
      screen.getByRole('button', { name: 'Remove relationship with Domain contract' }),
    );
    expect(api.calls.filter((call) => call.method === 'DELETE')).toHaveLength(0);
    const removeDialog = screen.getByRole('dialog', { name: 'Remove relationship?' });
    fireEvent.click(within(removeDialog).getByRole('button', { name: 'Remove' }));
    await waitFor(() => {
      expect(screen.queryByRole('list', { name: 'Relationships' })).not.toBeInTheDocument();
    });
    expect(api.calls.filter((call) => call.method === 'DELETE').map((call) => call.path)).toEqual([
      `${PATH}/relationships/${relation.id}`,
    ]);
  });

  it('filters the property map while keeping ancestors of a matching device', async () => {
    const rooms = await openAnnotatedProperty();
    expect(await within(rooms).findByRole('link', { name: /Core switch/u })).toBeInTheDocument();
    fireEvent.change(
      within(rooms).getByRole('searchbox', { name: 'Filter by name, tag, or person' }),
      {
        target: { value: 'critical' },
      },
    );
    await waitFor(() => {
      expect(within(rooms).queryByRole('link', { name: /Panel A/u })).not.toBeInTheDocument();
    });
    expect(within(rooms).getByRole('link', { name: /Core switch/u })).toBeInTheDocument();
    expect(within(rooms).getByRole('link', { name: 'Server closet' })).toBeInTheDocument();
    fireEvent.change(
      within(rooms).getByRole('searchbox', { name: 'Filter by name, tag, or person' }),
      {
        target: { value: 'missing' },
      },
    );
    expect(within(rooms).queryByRole('link', { name: /Core switch/u })).not.toBeInTheDocument();
    expect(within(rooms).getByText('Nothing matches these filters.')).toBeInTheDocument();
  });

  it('finds a row by words from its name, its tags, and its person at once, in any order', async () => {
    const rooms = await openAnnotatedProperty();
    await within(rooms).findByText('Critical');
    const box = within(rooms).getByRole('searchbox', { name: 'Filter by name, tag, or person' });
    const found = () => within(rooms).queryByRole('link', { name: /Core switch/u }) !== null;
    for (const [words, expected] of [
      ['ana critical core', true],
      ['CORE  ana', true],
      ['core panel', false],
      ['', true],
    ] as const) {
      fireEvent.change(box, { target: { value: words } });
      expect({ words, found: found() }).toEqual({ words, found: expected });
    }
  });

  it('draws a node’s tags and responsible person as one element of their own, apart from the name it follows', () => {
    // Most rows (a property's lists, the inventory, the location cards) put
    // the facts straight after the name, with no wrapper of their own: the
    // facts' own element is all that keeps them off the name's line.
    render(
      <p>
        Core switch
        <AnnotationFacts
          node={{ type: 'item', id: fixtures.IDS.switchItem, tags: [TAG], responsible: PERSON }}
        />
      </p>,
    );
    const facts = screen.getByText('Responsible: Ana Contact').parentElement;
    expect(within(facts ?? document.body).getByText('Critical')).toBeInTheDocument();
    expect(facts).not.toHaveTextContent('Core switch');
  });

  it('gives a row’s tags and responsible person a line of their own under its name', async () => {
    const rooms = await openAnnotatedProperty();
    const person = await within(rooms).findByText('Responsible: Ana Contact');
    // The chip and the person share one element of their own, apart from the
    // name: they used to run on after it as bare inline text, the chip hard
    // against the name and the person hard against the chip.
    const facts = person.parentElement;
    expect(facts).not.toBeNull();
    expect(within(facts ?? document.body).getByText('Critical')).toBeInTheDocument();
    expect(facts).not.toHaveTextContent('Core switch');
    // A node with neither draws no line at all.
    const panel = within(rooms).getByRole('link', { name: /Panel A/u });
    expect(panel).not.toHaveTextContent('Responsible');
  });

  it('switches property list to responsive cards, filters tags and responsibility, and restores list mode', async () => {
    fakeApi({
      ...routes(),
      'GET /api/location-cards': {
        status: HTTP_STATUS.OK,
        body: {
          locations: [
            {
              type: 'property',
              id: fixtures.property.id,
              name: fixtures.property.name,
              address: '123 Main Street',
              floors: 2,
              rooms: 1,
              devices: 9,
              hasNotes: true,
            },
          ],
        },
      },
      'GET /api/annotations': {
        status: HTTP_STATUS.OK,
        body: {
          nodes: [{ type: 'property', id: fixtures.property.id, tags: [TAG], responsible: PERSON }],
        },
      },
    });
    render(<App initialPath={`/clients/${fixtures.IDS.client}`} />);
    expect(await screen.findByRole('list', { name: 'Properties' })).toBeInTheDocument();
    // The view picker is a segmented control on the list's toolbar.
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Property view' })).getByRole('button', {
        name: 'Cards',
      }),
    );
    const cards = await screen.findByRole('list', { name: 'Property cards' });
    expect(within(cards).getByText('123 Main Street')).toBeInTheDocument();
    expect(
      within(cards).getByText('2 floors · 1 room · 9 devices · has notes'),
    ).toBeInTheDocument();
    expect(await within(cards).findByText('Responsible: Ana Contact')).toBeInTheDocument();
    fireEvent.change(screen.getByRole('searchbox', { name: 'Filter by name, tag, or person' }), {
      target: { value: 'missing' },
    });
    expect(screen.queryByRole('list', { name: 'Property cards' })).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole('searchbox', { name: 'Filter by name, tag, or person' }), {
      target: { value: 'critical ana' },
    });
    expect(screen.getByRole('list', { name: 'Property cards' })).toBeInTheDocument();
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Property view' })).getByRole('button', {
        name: 'List',
      }),
    );
    expect(screen.getByRole('list', { name: 'Properties' })).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Property cards' })).not.toBeInTheDocument();
  });
  it('says once that tags and people could not be read, and claims nothing of them on a card', async () => {
    fakeApi({
      ...routes(),
      ...fixtures.locationCardsRoute('property', [fixtures.property]),
      'GET /api/annotations': {
        status: HTTP_STATUS.FORBIDDEN,
        body: { error: 'forbidden', message: 'Metadata unavailable' },
      },
    });
    render(<App initialPath={`/clients/${fixtures.IDS.client}`} />);
    fireEvent.click(
      within(await screen.findByRole('group', { name: 'Property view' })).getByRole('button', {
        name: 'Cards',
      }),
    );
    const cards = await screen.findByRole('list', { name: 'Property cards' });
    // Said once, over the cards it is true of, and nothing on a card that reads as "nobody".
    expect(
      await screen.findByText(/^Tags and responsible people .*Metadata unavailable$/u),
    ).toBeInTheDocument();
    expect(cards).not.toHaveTextContent(/responsib/iu);
    expect(within(cards).getByText('0 floors · 0 rooms · 0 devices')).toBeInTheDocument();
  });
});
