// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { QueryClientProvider } from '@tanstack/react-query';
import { screen } from '@testing-library/react';
import { expect } from 'vitest';
import { sessionStatusSchema } from '../../shared/schemas/user.ts';
import { createQueryClient } from '../App.tsx';
import { SESSION_QUERY_KEY } from '../auth/session.ts';
import { signedInSession } from './fixtures.ts';
import type { ReactNode } from 'react';

// The field seat as the app's tests meet it: its session, a query client that
// already holds a session for a component tested on its own, and the checks a
// page's tests make of what it offers by accessible name.

/** A technician's capture-only field seat, signed in, as /api/auth/session reports it. */
export const fieldSession = { ...signedInSession, role: 'field' as const };

/**
 * A wrapper giving a component tested outside the app (Section, EntityHeader)
 * the query client the session lives in, holding `session` already, so what
 * the component offers is decided before its first paint.
 */
export function signedInWrapper(
  session: Record<string, unknown> = signedInSession,
): (props: { readonly children: ReactNode }) => ReactNode {
  const client = createQueryClient();
  client.setQueryData(SESSION_QUERY_KEY, sessionStatusSchema.parse(session));
  return function SignedIn({ children }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };
}

/** A button or a link of this accessible name, or null: either is a control offered. */
function control(name: string | RegExp): HTMLElement | null {
  return screen.queryByRole('button', { name }) ?? screen.queryByRole('link', { name });
}

/** Every named control is drawn. */
export function expectOffered(names: readonly (string | RegExp)[]): void {
  for (const name of names) {
    expect(control(name), String(name)).not.toBeNull();
  }
}

/** No named control is drawn. */
export function expectNotOffered(names: readonly (string | RegExp)[]): void {
  for (const name of names) {
    expect(control(name), String(name)).toBeNull();
  }
}
