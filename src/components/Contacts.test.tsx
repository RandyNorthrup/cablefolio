// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { App } from '../App.tsx';
import { type FakeHandler, fakeApi } from '../test-utils/fake-api.ts';
import {
  baseRoutes,
  client,
  clientPath,
  IDS,
  property,
  propertyPath,
} from '../test-utils/fixtures.ts';
import { emptyAttachmentRoutes, emptyNotesRoutes, emptyPhotoRoutes } from '../test-utils/notes.ts';
import type { Contact } from '../../shared/schemas/contact.ts';

// The contacts section on a client or property page: who to call with a
// call link and a mail link, the preferred one starred and first, add and
// edit through the sheet form, and remove after a confirm.

const AT = '2026-09-06T08:00:00.000Z';
const CONTACT_IDS = {
  ana: 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1',
  desk: 'b2b2b2b2-b2b2-4b2b-8b2b-b2b2b2b2b2b2',
} as const;

const ana: Contact = {
  id: CONTACT_IDS.ana,
  nodeType: 'property',
  nodeId: IDS.property,
  name: 'Ana Ruiz',
  role: 'Office manager',
  phone: '555 0100',
  email: 'ana@example.test',
  preferred: true,
  sortOrder: 1,
  createdAt: AT,
  updatedAt: AT,
};

const desk: Contact = {
  ...ana,
  id: CONTACT_IDS.desk,
  name: 'Front desk',
  role: '',
  phone: '555-0199',
  email: '',
  preferred: false,
  sortOrder: 0,
};

afterEach(() => {
  vi.unstubAllGlobals();
});

function propertyRoutes(contacts: readonly Contact[]): Record<string, FakeHandler> {
  return {
    ...baseRoutes(),
    ...emptyNotesRoutes(),
    [`GET /api/properties/${IDS.property}`]: {
      status: HTTP_STATUS.OK,
      body: { property, rooms: [], path: propertyPath },
    },
    [`GET /api/properties/${IDS.property}/contacts`]: {
      status: HTTP_STATUS.OK,
      body: { contacts },
    },
  };
}

describe('Contacts', () => {
  it('lists each contact with a call link, a mail link, and a star on the preferred one', async () => {
    fakeApi(propertyRoutes([ana, desk]));
    render(<App initialPath={`/properties/${IDS.property}`} />);
    const list = await screen.findByRole('list', { name: 'Contacts' });
    const [firstRow, secondRow, ...more] = within(list).getAllByRole('listitem');
    if (firstRow === undefined || secondRow === undefined) {
      throw new Error('two contacts are listed');
    }
    expect(more).toEqual([]);
    const first = within(firstRow);
    expect(first.getByText('Ana Ruiz')).toBeInTheDocument();
    // Said to a screen reader, by the one shared rule, not a copy of its own.
    expect(first.getByText('(preferred)').className).toContain('visually-hidden');
    expect(first.getByText('Office manager')).toBeInTheDocument();
    // Spaces are dropped from the number the phone dials, not from what is shown.
    expect(first.getByRole('link', { name: '555 0100' })).toHaveAttribute('href', 'tel:5550100');
    expect(first.getByRole('link', { name: 'ana@example.test' })).toHaveAttribute(
      'href',
      'mailto:ana@example.test',
    );
    const second = within(secondRow);
    expect(second.getByText('Front desk')).toBeInTheDocument();
    expect(second.queryByText('(preferred)')).not.toBeInTheDocument();
    expect(second.getByRole('link', { name: '555-0199' })).toHaveAttribute('href', 'tel:555-0199');
    expect(second.queryByRole('link', { name: /@/u })).not.toBeInTheDocument();
    // The row's actions are the app's row glyphs at its end: Edit, then Remove,
    // each named for the row it acts on and drawn alike.
    const actions = first.getAllByRole('button');
    expect(actions.map((button) => button.getAttribute('aria-label'))).toEqual([
      'Edit Ana Ruiz',
      'Remove Ana Ruiz',
    ]);
    expect(actions[0]?.className).toBe(actions[1]?.className);
  });

  it('says so when there are none, and adds one through the form', async () => {
    const api = fakeApi({
      ...propertyRoutes([]),
      [`POST /api/properties/${IDS.property}/contacts`]: {
        status: HTTP_STATUS.CREATED,
        body: { contact: desk },
      },
    });
    render(<App initialPath={`/properties/${IDS.property}`} />);
    expect(await screen.findByText(/No contacts yet/u)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add contact' }));
    const form = screen.getByRole('form', { name: 'Add contact' });
    // A blank name is refused before anything is sent.
    fireEvent.submit(form);
    expect(await within(form).findByText('Required')).toBeInTheDocument();
    fireEvent.change(within(form).getByLabelText('Name'), { target: { value: 'Front desk' } });
    fireEvent.change(within(form).getByLabelText('Phone'), { target: { value: '555-0199' } });
    fireEvent.change(within(form).getByLabelText('Email'), { target: { value: 'nope' } });
    fireEvent.submit(form);
    expect(await within(form).findByText('Not an email address')).toBeInTheDocument();
    fireEvent.change(within(form).getByLabelText('Email'), { target: { value: '' } });
    fireEvent.click(within(form).getByLabelText(/Preferred contact/u));
    fireEvent.submit(form);
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'POST')?.body).toEqual({
        id: expect.any(String),
        name: 'Front desk',
        role: '',
        phone: '555-0199',
        email: '',
        preferred: true,
      });
    });
    expect(api.calls.find((call) => call.method === 'POST')?.path).toBe(
      `/api/properties/${IDS.property}/contacts`,
    );
  });

  it('edits a contact from its stored values and removes one after a confirm', async () => {
    const api = fakeApi({
      ...propertyRoutes([ana]),
      [`PATCH /api/contacts/${CONTACT_IDS.ana}`]: {
        status: HTTP_STATUS.OK,
        body: { contact: { ...ana, phone: '555 0111' } },
      },
      [`DELETE /api/contacts/${CONTACT_IDS.ana}`]: { status: HTTP_STATUS.NO_CONTENT },
    });
    render(<App initialPath={`/properties/${IDS.property}`} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Ana Ruiz' }));
    const form = screen.getByRole('form', { name: 'Save contact' });
    expect(within(form).getByLabelText('Name')).toHaveValue('Ana Ruiz');
    expect(within(form).getByLabelText('Role')).toHaveValue('Office manager');
    expect(within(form).getByLabelText(/Preferred contact/u)).toBeChecked();
    fireEvent.change(within(form).getByLabelText('Phone'), { target: { value: '555 0111' } });
    fireEvent.submit(form);
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'PATCH')?.body).toEqual({
        name: 'Ana Ruiz',
        role: 'Office manager',
        phone: '555 0111',
        email: 'ana@example.test',
        preferred: true,
      });
    });

    fireEvent.click(await screen.findByRole('button', { name: 'Remove Ana Ruiz' }));
    const confirm = screen.getByRole('group', { name: 'Confirm: Remove contact?' });
    expect(confirm).toHaveTextContent('Ana Ruiz');
    fireEvent.click(within(confirm).getByRole('button', { name: 'Remove' }));
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'DELETE')?.path).toBe(
        `/api/contacts/${CONTACT_IDS.ana}`,
      );
    });
  });

  it('sits on the client page too, asking the client’s own contacts', async () => {
    fakeApi({
      ...baseRoutes(),
      ...emptyNotesRoutes(),
      ...emptyAttachmentRoutes(),
      ...emptyPhotoRoutes(),
      [`GET /api/clients/${IDS.client}`]: {
        status: HTTP_STATUS.OK,
        body: { client, properties: [property], path: clientPath },
      },
      [`GET /api/clients/${IDS.client}/contacts`]: {
        status: HTTP_STATUS.OK,
        body: { contacts: [{ ...ana, nodeType: 'client', nodeId: IDS.client }] },
      },
    });
    render(<App initialPath={`/clients/${IDS.client}`} />);
    const section = await screen.findByRole('region', { name: 'Contacts' });
    expect(await within(section).findByText('Ana Ruiz')).toBeInTheDocument();
  });
});
