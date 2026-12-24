// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { createQueryClient } from '../App.tsx';
import { useSession } from '../auth/session.ts';
import { RECENT_PLACES_LIMIT } from '../constants.ts';
import { afterVisit, type Place, placesKey, usePlaces } from '../favourites.ts';
import { fakeApi } from '../test-utils/fake-api.ts';
import { IDS, signedInSession } from '../test-utils/fixtures.ts';
import { CommandPalette } from './CommandPalette.tsx';
import { PinnedStrip, StarToggle } from './Favourites.tsx';
import type { ReactNode } from 'react';

// Starred and recently viewed places: kept per account on this device, the
// recents bounded and newest first, a star toggled from a node's header, both
// shown first in the palette and on the home strip with a way to take each off
// — and a browser whose storage is blocked keeps working without them.

const SESSION = { 'GET /api/auth/session': { status: HTTP_STATUS.OK, body: signedInSession } };

function place(id: string, name: string, overrides: Partial<Place> = {}): Place {
  return { type: 'property', id, name, where: 'Acme Dental', ...overrides };
}

const CLINIC = place(IDS.property, 'Main Clinic');
const CLIENT = place(IDS.client, 'Acme Dental', { type: 'client', where: '' });

function wrapper() {
  const client = createQueryClient();
  function Wrapper({ children }: { readonly children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  }
  return Wrapper;
}

/** The hook once the session has said whose places they are. */
async function placesHook() {
  fakeApi(SESSION);
  const hook = renderHook(() => ({ places: usePlaces(), session: useSession() }), {
    wrapper: wrapper(),
  });
  await waitFor(() => {
    expect(hook.result.current.session.data).toBeDefined();
  });
  return {
    result: {
      get current() {
        return hook.result.current.places;
      },
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

describe('usePlaces', () => {
  it('stars and unstars a place for the signed-in account alone', async () => {
    const { result } = await placesHook();
    act(() => {
      result.current.toggleStar(CLINIC);
    });
    await waitFor(() => {
      expect(result.current.isStarred('property', IDS.property)).toBe(true);
    });
    expect(JSON.parse(localStorage.getItem(placesKey(IDS.owner, 'starred')) ?? '[]')).toEqual([
      CLINIC,
    ]);
    // Another account on the same device has its own list.
    expect(localStorage.getItem(placesKey(IDS.client, 'starred'))).toBeNull();
    act(() => {
      result.current.toggleStar(CLINIC);
    });
    expect(result.current.isStarred('property', IDS.property)).toBe(false);
  });

  it('keeps the recents newest first, once each, bounded, and refreshes a starred name', async () => {
    const many = Array.from({ length: RECENT_PLACES_LIMIT + 2 }, (_, index) =>
      place(crypto.randomUUID(), `Site ${String(index)}`),
    );
    let bounded: Place[] = [];
    for (const entry of many) {
      bounded = afterVisit(bounded, entry);
    }
    expect(bounded).toHaveLength(RECENT_PLACES_LIMIT);
    expect(bounded[0]?.name).toBe(`Site ${String(RECENT_PLACES_LIMIT + 1)}`);
    expect(
      afterVisit(bounded, many.at(-2) ?? CLINIC)
        .map((entry) => entry.name)
        .slice(0, 2),
    ).toEqual([`Site ${String(RECENT_PLACES_LIMIT)}`, `Site ${String(RECENT_PLACES_LIMIT + 1)}`]);

    const { result } = await placesHook();
    act(() => {
      result.current.toggleStar(CLINIC);
      result.current.recordVisit(CLIENT);
      result.current.recordVisit({ ...CLINIC, name: 'Main Clinic (renamed)' });
    });
    await waitFor(() => {
      expect(result.current.recent.map((entry) => entry.name)).toEqual([
        'Main Clinic (renamed)',
        'Acme Dental',
      ]);
    });
    expect(result.current.starred.map((entry) => entry.name)).toEqual(['Main Clinic (renamed)']);
    act(() => {
      result.current.clearRecent();
    });
    expect(result.current.recent).toEqual([]);
    expect(result.current.starred).toHaveLength(1);
  });

  it('reads nothing and keeps going when storage is blocked', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const { result } = await placesHook();
    expect(result.current.starred).toEqual([]);
    act(() => {
      result.current.toggleStar(CLINIC);
      result.current.recordVisit(CLINIC);
    });
    expect(result.current.recent).toEqual([]);
  });
});

describe('StarToggle and PinnedStrip', () => {
  it('records the visit, stars the page, and lists it on the strip until unstarred', async () => {
    fakeApi(SESSION);
    render(
      <QueryClientProvider client={createQueryClient()}>
        <StarToggle place={CLINIC} />
        <PinnedStrip />
      </QueryClientProvider>,
    );
    const star = screen.getByRole('button', { name: 'Star Main Clinic' });
    expect(star).toHaveAttribute('aria-pressed', 'false');
    // Nothing starred and nothing viewed: the strip takes no room above the clients.
    expect(screen.queryByRole('region', { name: 'Pinned' })).toBeNull();
    // Showing the header is a visit, kept once the session says whose it is.
    const recent = await screen.findByRole('list', { name: 'Recently viewed' });
    expect(screen.getByText(/Nothing starred yet/u)).toBeInTheDocument();
    expect(within(recent).getByRole('link', { name: 'Main Clinic' })).toHaveAttribute(
      'href',
      `/properties/${IDS.property}`,
    );
    fireEvent.click(star);
    expect(star).toHaveAttribute('aria-pressed', 'true');
    const starred = screen.getByRole('list', { name: 'Starred' });
    expect(within(starred).getByRole('link', { name: /Main Clinic/u })).toHaveTextContent(
      'Acme Dental',
    );
    fireEvent.click(within(starred).getByRole('button', { name: 'Unstar Main Clinic' }));
    expect(screen.queryByRole('list', { name: 'Starred' })).toBeNull();
    expect(star).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(screen.getByRole('button', { name: 'Clear recently viewed' }));
    expect(screen.queryByRole('list', { name: 'Recently viewed' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Pinned' })).toBeNull();
  });
});

describe('CommandPalette places', () => {
  it('leads with the starred places, then the recent ones, each once', async () => {
    localStorage.setItem(placesKey(IDS.owner, 'starred'), JSON.stringify([CLINIC]));
    localStorage.setItem(placesKey(IDS.owner, 'recent'), JSON.stringify([CLIENT, CLINIC]));
    fakeApi(SESSION);
    render(
      <QueryClientProvider client={createQueryClient()}>
        <CommandPalette open onClose={vi.fn()} />
      </QueryClientProvider>,
    );
    await waitFor(() => {
      expect(screen.getAllByRole('option')[0]).toHaveTextContent('Main Clinic');
    });
    const options = screen.getAllByRole('option').map((option) => option.textContent);
    expect(options.slice(0, 2)).toEqual([
      'Main ClinicStarred · Acme Dental',
      'Acme DentalRecently viewed',
    ]);
    expect(options.filter((text) => text.startsWith('Main Clinic'))).toHaveLength(1);
    expect(options).toContain('Clear recently viewed' + 'Forget the places viewed on this device');
    // Typing narrows them with everything else.
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'a' } });
    expect(screen.getAllByRole('option')[0]).toHaveTextContent('Main Clinic');
  });
});
