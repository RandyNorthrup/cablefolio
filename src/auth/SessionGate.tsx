// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Redirect, useLocation } from 'wouter';
import { StatusMessage } from '../components/StatusMessage.tsx';
import { t } from '../i18n/first-load.ts';
import { useSession } from './session.ts';
import type { ReactNode } from 'react';

interface SessionGateProps {
  readonly children: ReactNode;
}

/** Where to send an anonymous visitor so the login page can bring them back. */
export function loginPathFor(currentPath: string): string {
  return currentPath === '/' ? '/login' : `/login?next=${encodeURIComponent(currentPath)}`;
}

/**
 * Decides whether the visitor has a session before any of the authenticated
 * bundle is requested. Cold loads (and Lighthouse) start at "/": an anonymous
 * visitor must reach the login form after one script download, not after a
 * second chunk that exists only to send them away again.
 *
 * Only the first answer gates the app. The session route is never kept for
 * offline use, so a refetch of it with no signal (every write refetches
 * every query) fails; the last answer stands until a refetch succeeds,
 * rather than the whole app vanishing behind an error mid-edit. A session
 * that really ended is reported by the protected route that saw the 401,
 * which flips the cached answer to signed out.
 */
export function SessionGate({ children }: SessionGateProps) {
  const session = useSession();
  const [location] = useLocation();

  if (session.data === undefined) {
    if (session.isError) {
      return (
        <StatusMessage tone="error">{t('session_gate.could_not_reach_the_server')}</StatusMessage>
      );
    }
    return <StatusMessage>{t('session_gate.checking_your_session')}</StatusMessage>;
  }
  if (!session.data.authenticated) {
    return <Redirect to={loginPathFor(location)} replace />;
  }
  return children;
}
