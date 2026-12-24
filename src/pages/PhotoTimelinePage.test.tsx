// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import 'fake-indexeddb/auto';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { formatClock, formatDay } from '../../shared/date-format.ts';
import { App } from '../App.tsx';
import { fakeApi } from '../test-utils/fake-api.ts';
import {
  baseRoutes,
  IDS,
  photo as closetPhoto,
  property,
  propertyPath,
  signedInSession,
} from '../test-utils/fixtures.ts';
import type { Photo, PhotoTimelineEntry } from '../../shared/schemas/photo.ts';
import type { Property } from '../../shared/schemas/property.ts';

// The property photo timeline: time order, the room and tag filters, and the
// before/after pair. The ordering itself is proved in
// shared/photo-timeline.test.ts; this is the page over it.

const PROPERTY_ID = IDS.property;
const TIMELINE = `GET /api/properties/${PROPERTY_ID}/photo-timeline`;
const PROPERTY = `GET /api/properties/${PROPERTY_ID}`;

function entry(
  id: string,
  at: string,
  over: {
    readonly caption?: string;
    readonly tags?: readonly string[];
    readonly roomId?: string | null;
    readonly roomName?: string;
    readonly placeName?: string;
  } = {},
): PhotoTimelineEntry {
  const photo: Photo = {
    ...closetPhoto,
    id,
    caption: over.caption ?? '',
    takenAt: at,
    tags: [...(over.tags ?? [])],
    point: null,
  };
  return {
    photo,
    placeName: over.placeName ?? 'Closet',
    roomId: over.roomId === undefined ? IDS.room : over.roomId,
    roomName: over.roomName ?? 'Closet',
    at,
  };
}

const BEFORE = entry('aaaa1111-1111-4111-8111-111111111111', '2026-09-01T09:00:00.000Z', {
  caption: 'Empty rack',
  tags: ['before'],
});
const AFTER = entry('aaaa2222-2222-4222-8222-222222222222', '2026-09-03T16:00:00.000Z', {
  caption: 'Rack loaded',
  tags: ['after'],
});
const LOBBY = entry('aaaa3333-3333-4333-8333-333333333333', '2026-09-02T10:00:00.000Z', {
  caption: 'Lobby plate',
  roomId: IDS.subRoom,
  roomName: 'Lobby',
  placeName: 'Lobby',
  tags: ['before'],
});

const PLACED: Partial<Property> = { latitude: 44.05, longitude: -123.02 };

function renderPage(entries: readonly PhotoTimelineEntry[], omitted = 0, place = PLACED) {
  fakeApi({
    ...baseRoutes(),
    'GET /api/auth/session': {
      status: HTTP_STATUS.OK,
      body: { ...signedInSession, addressLookup: true },
    },
    [PROPERTY]: {
      status: HTTP_STATUS.OK,
      body: { property: { ...property, ...place }, rooms: [], path: propertyPath },
    },
    [TIMELINE]: { status: HTTP_STATUS.OK, body: { entries, omitted } },
  });
  return render(<App initialPath={`/properties/${PROPERTY_ID}/photos`} />);
}

afterEach(() => {
  delete document.documentElement.dataset['theme'];
});

describe('PhotoTimelinePage', () => {
  const placed: PhotoTimelineEntry = {
    ...BEFORE,
    photo: { ...BEFORE.photo, point: { latitude: 44.05, longitude: -123.02, accuracyMeters: 8 } },
  };

  it('lists beside the map every photo it numbers, whichever room the photos are narrowed to', async () => {
    renderPage([placed, LOBBY]);
    const map = await screen.findByRole('region', { name: 'Where these were taken' });
    fireEvent.change(screen.getByLabelText('Room'), { target: { value: LOBBY.roomId } });
    expect(screen.getByText('1 photo of 2')).toBeInTheDocument();
    expect(within(map).getByText(/^Empty rack ·/u)).toBeInTheDocument();
  });

  it('asks for no map of a property nobody has placed', async () => {
    renderPage([placed], 0, { latitude: null, longitude: null });
    expect(await screen.findByText('Empty rack')).toBeInTheDocument();
    expect(screen.queryByRole('img', { name: /Map of the property/u })).not.toBeInTheDocument();
  });

  it('asks for the dark map of where the photos were taken on a dark page, and follows the theme', async () => {
    document.documentElement.dataset['theme'] = 'dark';
    renderPage([placed]);
    const map = await screen.findByRole('img', { name: /Map of the property/u });
    expect(map.getAttribute('src')).toMatch(/\?photos=1&theme=dark$/u);
    act(() => {
      document.documentElement.dataset['theme'] = 'light';
    });
    await waitFor(() => {
      expect(map.getAttribute('src')).not.toContain('theme=');
    });
  });

  it('groups the photos under the day they were taken, oldest first', async () => {
    renderPage([AFTER, BEFORE, LOBBY]);
    const days = await screen.findAllByRole('region', { name: /^Photos from /u });
    expect(days.map((day) => day.getAttribute('aria-label'))).toEqual([
      `Photos from ${formatDay('2026-09-01')}`,
      `Photos from ${formatDay('2026-09-02')}`,
      `Photos from ${formatDay('2026-09-03')}`,
    ]);
    expect(within(days[0]!).getByText('Empty rack')).toBeInTheDocument();
    expect(await screen.findByText('3 photos')).toBeInTheDocument();
    // Where it hangs leads to that room's own photos, not to its overview.
    expect(within(days[0]!).getByRole('link', { name: 'Closet' })).toHaveAttribute(
      'href',
      `/rooms/${IDS.room}/files`,
    );
  });

  it('goes back to the property’s documents, the part it was opened from', async () => {
    renderPage([BEFORE]);
    const back = await screen.findByRole('link', { name: `Back to ${property.name}` });
    expect(back).toHaveAttribute('href', `/properties/${PROPERTY_ID}/files`);
    fireEvent.click(back);
    expect(
      await screen.findByRole('heading', { level: 1, name: property.name }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Documents' })).toHaveAttribute('aria-current', 'page');
  });

  it('narrows to one room and to one tag, and says when nothing matches', async () => {
    renderPage([BEFORE, LOBBY, AFTER]);
    await screen.findByText('Empty rack');

    fireEvent.change(screen.getByLabelText('Room'), { target: { value: LOBBY.roomId } });
    expect(screen.getByText('Lobby plate')).toBeInTheDocument();
    expect(screen.queryByText('Empty rack')).not.toBeInTheDocument();
    expect(screen.getByText('1 photo of 3')).toBeInTheDocument();

    // A room and a tag that never meet leave nothing, and the page says so
    // rather than showing an empty list.
    fireEvent.change(screen.getByLabelText('Tag'), { target: { value: 'after' } });
    expect(screen.getByText('No photos match that room and tag.')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Room'), { target: { value: '' } });
    expect(screen.getByText('Rack loaded')).toBeInTheDocument();
    expect(screen.queryByText('Empty rack')).not.toBeInTheDocument();
  });

  it('pairs two chosen photos as a before and an after, whichever is tapped first', async () => {
    renderPage([BEFORE, AFTER]);
    await screen.findByText('Empty rack');
    // The later photo first: the pair is decided by when, not by tap order.
    const compares = screen.getAllByRole('button', { name: 'Compare' });
    fireEvent.click(compares[1]!);
    fireEvent.click(compares[0]!);

    const pair = await screen.findByRole('region', { name: 'Before and after' });
    const captions = within(pair).getAllByRole('figure');
    expect(captions[0]?.textContent).toContain('Before');
    // The person's own caption is read on the page, not only in the alt text.
    expect(captions[0]?.textContent).toContain('Empty rack');
    expect(captions[0]?.textContent).toContain(`Taken ${formatClock('2026-09-01T09:00')}`);
    expect(captions[1]?.textContent).toContain('After');
    expect(captions[1]?.textContent).toContain('Rack loaded');
    expect(captions[1]?.textContent).toContain(`Taken ${formatClock('2026-09-03T16:00')}`);

    fireEvent.click(within(pair).getByRole('button', { name: 'Clear the comparison' }));
    expect(screen.queryByRole('region', { name: 'Before and after' })).not.toBeInTheDocument();
  });

  it('leaves no gap in a compared figure whose photo was never captioned', async () => {
    const unnamed = entry('aaaa4444-4444-4444-8444-444444444444', '2026-09-04T08:00:00.000Z');
    renderPage([BEFORE, unnamed]);
    await screen.findByText('Empty rack');
    const compares = screen.getAllByRole('button', { name: 'Compare' });
    fireEvent.click(compares[0]!);
    fireEvent.click(compares[1]!);

    const pair = await screen.findByRole('region', { name: 'Before and after' });
    const captions = within(pair).getAllByRole('figure');
    expect(captions[1]?.textContent).toBe(
      `After · Closet · Taken ${formatClock('2026-09-04T08:00')}`,
    );
  });

  it('says how many older photos the page left out, and when there are none at all', async () => {
    const { unmount } = renderPage([BEFORE], 12);
    expect(
      await screen.findByText('12 older photos are in the app but not on this page.'),
    ).toBeInTheDocument();
    unmount();
    renderPage([BEFORE], 1);
    expect(
      await screen.findByText('1 older photo is in the app but not on this page.'),
    ).toBeInTheDocument();
  });

  it('says so when the property has no photos yet', async () => {
    renderPage([]);
    expect(await screen.findByText('No photos under this property yet.')).toBeInTheDocument();
  });
});
