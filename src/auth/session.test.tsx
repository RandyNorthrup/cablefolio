// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { QueryClientProvider } from '@tanstack/react-query';
import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createQueryClient } from '../App.tsx';
import { fakeApi } from '../test-utils/fake-api.ts';
import { fieldSession, signedInWrapper } from '../test-utils/field-seat.tsx';
import { useMayWrite, type Write } from './session.ts';
import type { ReactNode } from 'react';

// What the app offers an account to write: a field seat is answered by the
// Worker's own boundary, route by route, and an unnamed write is not one of its
// captures; every other account is answered yes, its role's own checks deciding
// the rest.

afterEach(() => {
  vi.unstubAllGlobals();
});

const CAPTURE: Write = { method: 'POST', path: '/api/rooms/r1/drops' };
const REFUSED: Write = { method: 'POST', path: '/api/rooms/r1/racks' };

describe('useMayWrite', () => {
  it('answers a field seat as the boundary does', () => {
    const { result } = renderHook(() => useMayWrite(), {
      wrapper: signedInWrapper(fieldSession),
    });
    const may = result.current;
    expect(may(CAPTURE)).toBe(true);
    expect(may({ method: 'PATCH', path: '/api/items/i1' })).toBe(true);
    expect(may(REFUSED)).toBe(false);
    expect(may({ method: 'DELETE', path: '/api/photos/p1' })).toBe(false);
    // A person's own account stays theirs, except its API tokens.
    expect(may({ method: 'PATCH', path: '/api/users/me' })).toBe(true);
    expect(may({ method: 'POST', path: '/api/users/me/tokens' })).toBe(false);
    // A control that names no route is not a capture.
    expect(may()).toBe(false);
  });

  it('answers every other account yes, named route or not', () => {
    const { result } = renderHook(() => useMayWrite(), { wrapper: signedInWrapper() });
    const may = result.current;
    expect(may(CAPTURE)).toBe(true);
    expect(may(REFUSED)).toBe(true);
    expect(may()).toBe(true);
  });

  it('answers yes while the session is still being read, as a field seat is not yet known', () => {
    fakeApi({
      'GET /api/auth/session': async () =>
        await new Promise(() => {
          /* never settles: the answer must not wait on it */
        }),
    });
    const client = createQueryClient();
    const { result } = renderHook(() => useMayWrite(), {
      wrapper: ({ children }: { readonly children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });
    expect(result.current(REFUSED)).toBe(true);
  });
});
