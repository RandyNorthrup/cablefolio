// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS } from '../../../shared/constants.ts';
import { createQueryClient } from '../../App.tsx';
import { fakeApi } from '../../test-utils/fake-api.ts';
import { AddressAutocomplete } from './AddressAutocomplete.tsx';
import type { AddressSuggestion } from '../../../shared/schemas/address.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

const SUGGESTIONS: AddressSuggestion[] = [
  {
    id: 'a',
    label: '123 Main Street, Springfield, IL 62701',
    addressLine1: '123 Main Street',
    city: 'Springfield',
    region: 'IL',
    postalCode: '62701',
  },
  {
    id: 'b',
    label: '123 Main Court, Boulder, CO 80301',
    addressLine1: '123 Main Court',
    city: 'Boulder',
    region: 'CO',
    postalCode: '80301',
  },
];

function Harness() {
  const [value, setValue] = useState('');
  const [picked, setPicked] = useState<AddressSuggestion | null>(null);
  return (
    <QueryClientProvider client={createQueryClient()}>
      <AddressAutocomplete
        label="Address line 1"
        value={value}
        onChange={setValue}
        onSelect={setPicked}
      />
      <p data-testid="picked">
        {picked === null
          ? ''
          : `${picked.addressLine1}|${picked.city}|${picked.region}|${picked.postalCode}`}
      </p>
    </QueryClientProvider>
  );
}

/** Route map answering the address lookup for `query` with `reply`. */
function lookup(query: string, reply: { status: number; body?: unknown; delayMs?: number }) {
  return {
    [`GET /api/geocode/address?q=${query}`]: async () => {
      if (reply.delayMs !== undefined) {
        await new Promise((resolve) => setTimeout(resolve, reply.delayMs));
      }
      return { status: reply.status, body: reply.body };
    },
  };
}

function type(text: string) {
  fireEvent.change(screen.getByRole('combobox', { name: 'Address line 1' }), {
    target: { value: text },
  });
}

describe('AddressAutocomplete', () => {
  it('offers suggestions and fills every address field when one is picked', async () => {
    fakeApi(
      lookup('123%20main', {
        status: HTTP_STATUS.OK,
        body: { suggestions: SUGGESTIONS },
        delayMs: 30,
      }),
    );
    render(<Harness />);
    type('123 main');

    // The loading state shows before the reply lands.
    expect(await screen.findByText('Searching…')).toBeInTheDocument();

    const option = await screen.findByRole('option', {
      name: '123 Main Street, Springfield, IL 62701',
    });
    fireEvent.click(option);

    expect(screen.getByRole('combobox', { name: 'Address line 1' })).toHaveValue('123 Main Street');
    expect(screen.getByTestId('picked')).toHaveTextContent('123 Main Street|Springfield|IL|62701');
  });

  it('moves the highlight with the arrow keys and picks it with Enter', async () => {
    fakeApi(lookup('123%20main', { status: HTTP_STATUS.OK, body: { suggestions: SUGGESTIONS } }));
    render(<Harness />);
    type('123 main');
    await screen.findByRole('option', { name: /Springfield/u });

    const box = screen.getByRole('combobox', { name: 'Address line 1' });
    fireEvent.keyDown(box, { key: 'ArrowDown' }); // first
    fireEvent.keyDown(box, { key: 'ArrowDown' }); // second
    fireEvent.keyDown(box, { key: 'ArrowUp' }); // back to first
    fireEvent.keyDown(box, { key: 'ArrowUp' }); // from first, wraps to last
    expect(screen.getByRole('option', { name: /Boulder/u })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    fireEvent.keyDown(box, { key: 'ArrowDown' }); // from last, wraps back to first
    expect(screen.getByRole('option', { name: /Springfield/u })).toHaveAttribute(
      'aria-selected',
      'true',
    );

    fireEvent.keyDown(box, { key: 'Enter' });
    expect(screen.getByTestId('picked')).toHaveTextContent('123 Main Street|Springfield|IL|62701');
  });

  it('ignores Enter when nothing is highlighted and leaves other keys alone', async () => {
    fakeApi(lookup('123%20main', { status: HTTP_STATUS.OK, body: { suggestions: SUGGESTIONS } }));
    render(<Harness />);
    type('123 main');
    await screen.findByRole('option', { name: /Springfield/u });
    const box = screen.getByRole('combobox', { name: 'Address line 1' });

    // Enter with no highlight picks nothing…
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(screen.getByTestId('picked')).toHaveTextContent('');
    // …and a key the combobox does not handle leaves the list open.
    fireEvent.keyDown(box, { key: 'a' });
    expect(screen.getByRole('listbox')).toBeInTheDocument();
  });

  it('closes the list on Escape', async () => {
    fakeApi(lookup('123%20main', { status: HTTP_STATUS.OK, body: { suggestions: SUGGESTIONS } }));
    render(<Harness />);
    type('123 main');
    await screen.findByRole('listbox');

    fireEvent.keyDown(screen.getByRole('combobox', { name: 'Address line 1' }), { key: 'Escape' });
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('stays a plain field when the lookup is unavailable', async () => {
    const api = fakeApi(
      lookup('77%20elm', {
        status: HTTP_STATUS.SERVICE_UNAVAILABLE,
        body: { error: 'address_lookup_unavailable', message: 'off' },
      }),
    );
    render(<Harness />);
    type('77 elm');

    await waitFor(() => {
      expect(api.calls.some((call) => call.path === '/api/geocode/address?q=77%20elm')).toBe(true);
    });
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Address line 1' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
  });

  it('does not look anything up until three characters are typed', async () => {
    const api = fakeApi({});
    render(<Harness />);
    type('ab');
    // Give the debounce time to fire had it been going to.
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(api.calls).toHaveLength(0);
  });
});
