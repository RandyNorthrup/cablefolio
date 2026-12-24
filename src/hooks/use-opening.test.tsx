// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { act, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Router } from 'wouter';
import { memoryLocation } from 'wouter/memory-location';
import { StatusMessage } from '../components/StatusMessage.tsx';
import { applyBaseStyles } from '../test-utils/base-styles.ts';
import { OPENING_MS, useOpening } from './use-opening.ts';

function Page({ landed }: { readonly landed: boolean }) {
  const mainRef = useRef<HTMLElement>(null);
  useOpening(mainRef);
  return (
    <main ref={mainRef}>
      <section>
        <h1>Rack A</h1>
      </section>
      <section>
        {landed ? <p>12 devices</p> : <StatusMessage landing>Loading…</StatusMessage>}
      </section>
      <section>
        <p>Photos</p>
      </section>
    </main>
  );
}

describe('a page that is opening', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    applyBaseStyles();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('holds back what follows a part still loading until that part lands', () => {
    const { hook } = memoryLocation({ path: '/racks/a' });
    const { rerender } = render(
      <Router hook={hook}>
        <Page landed={false} />
      </Router>,
    );
    expect(screen.getByText('Rack A')).toBeVisible();
    expect(screen.getByText('Loading…')).toBeVisible();
    expect(screen.getByText('Photos')).not.toBeVisible();
    rerender(
      <Router hook={hook}>
        <Page landed />
      </Router>,
    );
    expect(screen.getByText('Photos')).toBeVisible();
  });

  it('shows the rest after a moment when a part is slow, and starts over on the next page', () => {
    const { hook, navigate } = memoryLocation({ path: '/racks/a' });
    render(
      <Router hook={hook}>
        <Page landed={false} />
      </Router>,
    );
    act(() => {
      vi.advanceTimersByTime(OPENING_MS);
    });
    expect(screen.getByText('Photos')).toBeVisible();
    act(() => {
      navigate('/racks/b');
    });
    expect(screen.getByText('Photos')).not.toBeVisible();
  });
});
