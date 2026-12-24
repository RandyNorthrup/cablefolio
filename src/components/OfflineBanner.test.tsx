// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { act, getDefaultNormalizer, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatWhen } from '../../shared/date-format.ts';
import { resetOfflineState, setOfflineState } from '../offline/state.ts';
import { describeChanges, OfflineBanner } from './OfflineBanner.tsx';

// The page as Testing Library reads it: every run of spaces one plain space.
// A time of day is held whole with a no-break space (formatWhen, formatClock),
// so an expected stamp is read the same way before it is looked for.
const asRead = getDefaultNormalizer();

const MESSAGE = /You.re offline\. Changes are saved here and sent when you.re back\./u;
const SYNCED_AT = '2026-09-07T08:00:00.000Z';

function pretendConnection(online: boolean): void {
  vi.stubGlobal('navigator', { onLine: online });
}

afterEach(() => {
  vi.unstubAllGlobals();
  resetOfflineState();
});

describe('OfflineBanner', () => {
  it('says nothing while the browser is online with nothing waiting', () => {
    pretendConnection(true);
    render(<OfflineBanner />);
    expect(screen.queryByText(MESSAGE)).not.toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('warns in a polite live region while offline and withdraws it once back', () => {
    pretendConnection(false);
    const { container } = render(<OfflineBanner />);
    const region = container.querySelector('[aria-live="polite"]');
    expect(region).toHaveTextContent(MESSAGE);
    pretendConnection(true);
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    expect(region).not.toHaveTextContent(MESSAGE);
    pretendConnection(false);
    act(() => {
      window.dispatchEvent(new Event('offline'));
    });
    expect(region).toHaveTextContent(MESSAGE);
  });

  it('counts what is waiting and when it last synced, and links to the Offline page', () => {
    pretendConnection(true);
    render(<OfflineBanner />);
    expect(screen.queryByRole('link', { name: /waiting to sync/u })).not.toBeInTheDocument();
    act(() => {
      setOfflineState({ queued: 2, failed: 1, syncedAt: SYNCED_AT });
    });
    const waiting = screen.getByRole('link', { name: /3 changes waiting to sync/u });
    expect(waiting).toHaveAttribute('href', '/offline');
    expect(waiting).toHaveTextContent(asRead(`last synced ${formatWhen(SYNCED_AT)}`));
    // A queue that drains takes its line with it.
    act(() => {
      setOfflineState({ queued: 0, failed: 0 });
    });
    expect(screen.queryByRole('link', { name: /waiting to sync/u })).not.toBeInTheDocument();
  });

  it('names conflicts separately, because only a person can settle one', () => {
    pretendConnection(true);
    render(<OfflineBanner />);
    expect(screen.queryByRole('link', { name: /conflict/u })).not.toBeInTheDocument();
    act(() => {
      setOfflineState({ conflicts: 3 });
    });
    expect(screen.getByRole('link', { name: '3 changes conflict' })).toHaveAttribute(
      'href',
      '/offline',
    );
    // A conflict is not counted as waiting: it is not going anywhere on its own.
    expect(screen.queryByRole('link', { name: /waiting to sync/u })).not.toBeInTheDocument();
  });
});

describe('describeChanges', () => {
  it('counts in words, singular and plural, and says nothing of none', () => {
    expect(describeChanges(1)).toBe('1 change');
    expect(describeChanges(2)).toBe('2 changes');
    expect(describeChanges(0)).toBe('0 changes');
  });
});
