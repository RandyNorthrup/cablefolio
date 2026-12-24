// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { API_ERROR, HTTP_STATUS } from '../../shared/constants.ts';
import { OPENAPI_DOCUMENT_PATH } from '../api/openapi.ts';
import { createQueryClient } from '../App.tsx';
import { fakeApi } from '../test-utils/fake-api.ts';
import { ApiReferencePage } from './ApiReferencePage.tsx';
import type { OpenApiDocument } from '../../shared/schemas/openapi.ts';

// The API reference page: the Worker's OpenAPI document read out as groups of
// operations, folded until one is opened or the filter box finds something in
// it, each operation opening to its parameters, body, and replies with their
// fields said in words.

afterEach(() => {
  vi.unstubAllGlobals();
});

const ERROR_REF = { $ref: '#/components/responses/Error' };

const reference: OpenApiDocument = {
  openapi: '3.1.0',
  info: { title: 'Northwind Docs API', version: '9.8.7', description: 'The API.' },
  tags: [
    { name: 'Clients', description: 'The companies you document.' },
    { name: 'Devices', description: 'Every piece of equipment.' },
  ],
  paths: {
    '/api/clients': {
      get: {
        tags: ['Clients'],
        summary: 'List clients',
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ClientList' } },
            },
          },
          default: ERROR_REF,
        },
      },
    },
    '/api/{kind}/{id}/notes': {
      post: {
        tags: ['Clients'],
        summary: 'Add a note to a client or property',
        description: 'Recorded in the history.',
        parameters: [
          {
            name: 'kind',
            in: 'path',
            required: true,
            schema: { type: 'string', enum: ['clients', 'properties'] },
          },
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
          {
            name: 'archived',
            in: 'query',
            required: false,
            description: 'Show archived notes too',
            schema: { const: '1' },
          },
        ],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  body: { type: 'string', description: 'What the note says' },
                  pinned: { type: 'boolean' },
                },
                required: ['body'],
              },
            },
          },
        },
        responses: {
          '201': { description: 'Created' },
          default: ERROR_REF,
        },
      },
    },
    '/api/items/{id}': {
      delete: {
        tags: ['Devices'],
        summary: 'Delete a device',
        responses: { '204': { description: 'Done; no body' }, default: ERROR_REF },
      },
    },
  },
  components: {
    schemas: {
      ClientList: {
        type: 'object',
        properties: {
          clients: { type: 'array', items: { $ref: '#/components/schemas/ClientListEntry' } },
        },
        required: ['clients'],
      },
      ClientListEntry: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'The client’s name' },
          kind: { type: 'string', enum: ['office', 'home'] },
          archivedAt: { anyOf: [{ type: 'string' }, { type: 'null' }] },
        },
        required: ['name', 'kind'],
      },
      Error: {
        type: 'object',
        properties: { error: { type: 'string' }, message: { type: 'string' } },
        required: ['error', 'message'],
      },
    },
    responses: {
      Error: {
        description: 'A refusal',
        content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } },
      },
    },
  },
};

function renderPage(status: number = HTTP_STATUS.OK, body: unknown = reference) {
  const api = fakeApi({ [`GET ${OPENAPI_DOCUMENT_PATH}`]: { status, body } });
  render(
    <QueryClientProvider client={createQueryClient()}>
      <ApiReferencePage />
    </QueryClientProvider>,
  );
  return api;
}

/** The operation row whose summary line carries `summary`. */
function operation(summary: string): HTMLElement {
  const row = screen.getByText(summary).closest('details');
  if (row === null) {
    throw new Error(`no operation "${summary}"`);
  }
  return row;
}

/** Presses the line a fold opens from. */
function press(fold: HTMLElement): HTMLElement {
  const toggle = fold.querySelector('summary');
  if (toggle === null) {
    throw new Error('nothing to press on this fold');
  }
  fireEvent.click(toggle);
  return fold;
}

function open(summary: string): HTMLElement {
  return press(operation(summary));
}

/** The fold of the group called `name`, once the document is in. */
async function group(name: string): Promise<HTMLElement> {
  const groups = await screen.findByRole('list', { name: 'Groups' });
  const fold = within(groups).getByText(name).closest('details');
  if (fold === null) {
    throw new Error(`no group "${name}"`);
  }
  return fold;
}

/** The operations of the group called `name`, its fold opened. */
async function openGroup(name: string): Promise<HTMLElement> {
  const fold = press(await group(name));
  return await within(fold).findByRole('list', { name: `${name} operations` });
}

describe('ApiReferencePage', () => {
  it('lists the operations under their groups, with how to authenticate and the download', async () => {
    renderPage();
    expect(screen.getByRole('heading', { level: 1, name: 'API reference' })).toBeVisible();
    const clients = await openGroup('Clients');
    expect(within(clients).getAllByRole('listitem')).toHaveLength(2);
    expect(within(clients).getByText('/api/clients')).toBeInTheDocument();
    expect(within(clients).getByText('GET')).toBeInTheDocument();
    expect(within(clients).queryByText('Delete a device')).not.toBeInTheDocument();
    const devices = await openGroup('Devices');
    expect(within(devices).getByText('DELETE')).toBeInTheDocument();
    expect(screen.getByText('The companies you document.')).toBeInTheDocument();
    expect(screen.getByText('3 operations')).toBeInTheDocument();

    expect(screen.getByText('Authorization: Bearer pm_…')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'API tokens page' })).toHaveAttribute(
      'href',
      '/api-tokens',
    );
    const download = screen.getByRole('link', { name: 'Download openapi.json' });
    expect(download).toHaveAttribute('href', '/api/openapi.json');
    expect(download).toHaveAttribute('download', 'openapi.json');
    expect(screen.getByText('Northwind Docs API 9.8.7 · OpenAPI 3.1.0')).toBeInTheDocument();
    // The MCP endpoint: where an AI client connects, and how to set one up.
    const mcp = screen.getByRole('region', { name: 'AI clients (MCP)' });
    expect(within(mcp).getByText('/api/mcp')).toBeInTheDocument();
    expect(within(mcp).getByRole('link', { name: 'Connect an AI client' })).toHaveAttribute(
      'href',
      '/api-tokens#connect-ai-client',
    );
  });

  it('folds each group under its name, what it covers, and how many operations it holds', async () => {
    renderPage();
    const groups = await screen.findByRole('list', { name: 'Groups' });
    const lines = within(groups).getAllByRole('listitem');
    expect(lines.map((line) => line.textContent)).toEqual([
      'ClientsThe companies you document.2',
      'DevicesEvery piece of equipment.1',
    ]);
    // Not one operation is drawn until its group is opened, and then its group's alone.
    const devices = await group('Devices');
    expect(devices).not.toHaveAttribute('open');
    expect(screen.queryByText('Delete a device')).not.toBeInTheDocument();
    await openGroup('Devices');
    expect(devices).toHaveAttribute('open');
    expect(screen.getByText('Delete a device')).toBeInTheDocument();
    expect(screen.queryByText('List clients')).not.toBeInTheDocument();
    // Pressed again, it folds.
    press(devices);
    await waitFor(() => {
      expect(screen.queryByText('Delete a device')).not.toBeInTheDocument();
    });
  });

  it('narrows to the operations the filter matches, and says when none do', async () => {
    renderPage();
    const filter = await screen.findByRole('searchbox', { name: 'Filter operations' });
    expect(screen.queryByText('List clients')).not.toBeInTheDocument();
    // What the filter finds is shown at once: its group needs no opening.
    fireEvent.change(filter, { target: { value: 'GET clients' } });
    expect(await group('Clients')).toHaveAttribute('open');
    expect(screen.getByText('List clients')).toBeInTheDocument();
    expect(screen.queryByText('Add a note to a client or property')).not.toBeInTheDocument();
    expect(screen.queryByText('Delete a device')).not.toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Devices operations' })).not.toBeInTheDocument();
    expect(screen.getByText('1 of 3 operations')).toBeInTheDocument();

    fireEvent.change(filter, { target: { value: 'devices' } });
    expect(screen.getByText('Delete a device')).toBeInTheDocument();
    expect(screen.queryByText('List clients')).not.toBeInTheDocument();

    fireEvent.change(filter, { target: { value: 'firmware' } });
    expect(
      screen.getByText(
        'No operations match “firmware” — try part of a path, a method, or a word from a summary.',
      ),
    ).toBeInTheDocument();

    // Cleared, every group is back, folded as it was.
    fireEvent.change(filter, { target: { value: '' } });
    expect(screen.getByText('3 operations')).toBeInTheDocument();
    expect(await group('Clients')).not.toHaveAttribute('open');
    expect(await group('Devices')).not.toHaveAttribute('open');
    expect(screen.queryByText('List clients')).not.toBeInTheDocument();
  });

  it('opens an operation to its reply’s fields, their types, required marks, and values', async () => {
    renderPage();
    await openGroup('Clients');
    // Nothing of an operation is drawn until it is opened.
    expect(screen.queryByText('Responses')).not.toBeInTheDocument();
    const row = open('List clients');
    expect(
      await within(row).findByRole('heading', { level: 3, name: 'Responses' }),
    ).toBeInTheDocument();
    expect(within(row).getByText('ClientList')).toBeInTheDocument();
    const clients = within(row).getByText('clients').closest('li');
    expect(clients).toHaveTextContent('clientsarray of ClientListEntryrequired');
    expect(within(row).queryByText('The client’s name')).not.toBeInTheDocument();

    fireEvent.click(within(row).getByText('Fields of ClientListEntry'));
    const nameField = await within(row).findByText('name');
    const name = nameField.closest('li');
    expect(name).toHaveTextContent('namestringrequiredThe client’s name');
    const kind = within(row).getByText('kind').closest('li');
    expect(kind).toHaveTextContent('One of: office, home');
    const archived = within(row).getByText('archivedAt').closest('li');
    expect(archived).toHaveTextContent('archivedAtstring or null');
    expect(archived).not.toHaveTextContent('required');

    expect(within(row).getByText('Otherwise')).toBeInTheDocument();
    expect(within(row).getByText('A refusal')).toBeInTheDocument();
  });

  it('lists an operation’s path and query parameters and its request body', async () => {
    renderPage();
    await openGroup('Clients');
    const row = open('Add a note to a client or property');
    expect(await within(row).findByText('Recorded in the history.')).toBeInTheDocument();
    expect(within(row).getByRole('heading', { level: 3, name: 'Parameters' })).toBeInTheDocument();
    const kind = within(row).getByText('kind').closest('li');
    expect(kind).toHaveTextContent('kindstringpathrequired');
    expect(kind).toHaveTextContent('One of: clients, properties');
    const archived = within(row).getByText('archived').closest('li');
    expect(archived).toHaveTextContent('archivedstringquery');
    expect(archived).toHaveTextContent('Show archived notes too');
    expect(archived).not.toHaveTextContent('required');

    expect(
      within(row).getByRole('heading', { level: 3, name: 'Request body' }),
    ).toBeInTheDocument();
    const body = within(row).getByText('body').closest('li');
    expect(body).toHaveTextContent('bodystringrequiredWhat the note says');
    const pinned = within(row).getByText('pinned').closest('li');
    expect(pinned).toHaveTextContent('pinnedboolean');
    expect(pinned).not.toHaveTextContent('required');
    expect(within(row).getByText('201')).toBeInTheDocument();
  });

  it('says why the reference could not load', async () => {
    renderPage(HTTP_STATUS.FORBIDDEN, { error: API_ERROR.FORBIDDEN, message: 'Not for you' });
    expect(
      await screen.findByText(/Could not load the API reference\. Not for you/u),
    ).toBeVisible();
    expect(screen.queryByRole('searchbox', { name: 'Filter operations' })).not.toBeInTheDocument();
  });
});
