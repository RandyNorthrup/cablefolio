// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { DEFAULT_ORGANIZATION_ID } from '../../shared/constants.ts';
import { fieldSeatMay } from '../../shared/field-seat.ts';
import { type Actor, canManageUsers, isFieldAccount } from '../../shared/roles.ts';
import { type LoginResult, loginResultSchema } from '../../shared/schemas/mfa.ts';
import {
  type ResetInput,
  type ResetRequest,
  type SessionStatus,
  sessionStatusSchema,
} from '../../shared/schemas/user.ts';
import { apiRequest, describeApiFailure, NO_CONTENT, type Parser } from '../api/http.ts';
import { useToast } from '../components/Toast.tsx';
import { stopOfflineCopy } from '../offline/stop.ts';

export const SESSION_QUERY_KEY = ['session'] as const;

export interface Credentials {
  readonly username: string;
  readonly password: string;
}

/**
 * What the password step answers: nothing (204, signed in) or, for an
 * account with a second factor, `{ mfaRequired: true }` beside a short
 * challenge cookie that the code step presents.
 */
const loginReply: Parser<LoginResult> = {
  parse(data: unknown): LoginResult {
    return data === undefined ? { mfaRequired: false } : loginResultSchema.parse(data);
  },
};

export function useSession() {
  return useQuery({
    queryKey: SESSION_QUERY_KEY,
    queryFn: async () => await apiRequest('/api/auth/session', sessionStatusSchema),
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
  });
}

/** The signed-in account as a shell shows it: the avatar, and the name beside it. */
export interface SessionUser {
  readonly id: string;
  readonly username: string;
  readonly displayName: string;
  readonly avatarUpdatedAt: string | null;
}

/**
 * Who is signed in, for the shell that draws them (the app's header, the
 * portal's). Null while the session is still being read, and once it says
 * nobody is signed in — an account with no id is not a person to show.
 */
export function sessionUser(status: SessionStatus | undefined): SessionUser | null {
  return status?.authenticated === true && status.userId !== undefined
    ? {
        id: status.userId,
        username: status.username ?? '',
        displayName: status.displayName,
        avatarUpdatedAt: status.avatarUpdatedAt,
      }
    : null;
}

/**
 * Who is acting, for the permission checks in shared/roles.ts (may this
 * person remove this note, this checklist, this preset?). Null while the
 * session is still being read, and once it says nobody is signed in; a check
 * against null is what every caller falls back to, so the answer is never a
 * guessed role. The Worker refuses the write again whatever this says.
 */
export function sessionActor(status: SessionStatus | undefined): Actor | null {
  return status?.authenticated === true && status.userId !== undefined && status.role !== undefined
    ? { id: status.userId, role: status.role }
    : null;
}

/**
 * Whether the signed-in account manages the organization, for what the
 * interface offers (the manager-only Settings sections, the lists every client
 * shares): the owner, or an admin who is not limited to one client. False while
 * the session is read and for anyone signed out; the Worker refuses a manager's
 * route to anyone else whatever this says.
 */
export function useManages(): boolean {
  const { data } = useSession();
  return (
    data?.authenticated === true &&
    data.role !== undefined &&
    canManageUsers(data.role) &&
    (data.clientScope ?? null) === null
  );
}

/** Whether the signed-in account is an admin limited to one client: that client's records are theirs to manage, the organization is not. */
export function useManagesOneClient(): boolean {
  const { data } = useSession();
  return (
    data?.authenticated === true &&
    data.role !== undefined &&
    canManageUsers(data.role) &&
    (data.clientScope ?? null) !== null
  );
}

/** Whether the signed-in account manages the organization that runs the server. */
export function useIsOperator(): boolean {
  const manages = useManages();
  return useSession().data?.organizationId === DEFAULT_ORGANIZATION_ID && manages;
}

/**
 * Whether the signed-in account is a field seat, for what the interface leaves
 * out (the workspace's settings, the API). False while the session is read; the
 * Worker refuses a field seat's other writes whatever this says
 * (worker/http/field.ts).
 */
export function useFieldSeat(): boolean {
  const session = useSession();
  const role = session.data?.authenticated === true ? session.data.role : undefined;
  return role !== undefined && isFieldAccount(role);
}

/** A write the interface offers, named as the Worker's route is: its method and its path. */
export interface Write {
  readonly method: 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  readonly path: string;
}

/**
 * Whether the signed-in account may make a write, for what the interface
 * offers. A field seat is answered by the boundary the Worker enforces
 * (shared/field-seat.ts `fieldSeatMay`), so a page offers it exactly the
 * captures the Worker takes; a control that names no route (the add of a
 * section that never said what it posts to) is not a capture, as an unlisted
 * route is not, and is not offered. Every other account is answered yes here:
 * what it may do is the role checks each control already makes
 * (`canDeleteNode`, `canArchive`, …), and the Worker refuses again whatever
 * this says. Yes, too, while the session is read, as `useFieldSeat` is false.
 */
export function useMayWrite(): (write?: Write) => boolean {
  const fieldSeat = useFieldSeat();
  return (write) => !fieldSeat || (write !== undefined && fieldSeatMay(write.method, write.path));
}

export function useLogin() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (credentials: Credentials) =>
      await apiRequest('/api/auth/login', loginReply, { method: 'POST', body: credentials }),
    onSuccess: (result) => {
      // Drop the cached "not signed in" answer so the next protected route
      // waits for a fresh check instead of bouncing back to the login page.
      // A sign-in that still owes a code has not opened a session yet.
      if (!result.mfaRequired) {
        queryClient.removeQueries({ queryKey: SESSION_QUERY_KEY });
      }
    },
  });
}

/** The code step of a sign-in: six digits from the app, or a recovery code. */
export function useLoginMfa() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (code: string) => {
      await apiRequest('/api/auth/login/mfa', NO_CONTENT, { method: 'POST', body: { code } });
    },
    onSuccess: () => {
      queryClient.removeQueries({ queryKey: SESSION_QUERY_KEY });
    },
  });
}

/** "Forgot password": a 204 whether or not the account exists. */
export function useRequestReset() {
  return useMutation({
    mutationFn: async (input: ResetRequest) => {
      await apiRequest('/api/auth/reset/request', NO_CONTENT, { method: 'POST', body: input });
    },
  });
}

/** The reset link's form: token plus the new password. */
export function useResetPassword() {
  return useMutation({
    mutationFn: async (input: ResetInput) => {
      await apiRequest('/api/auth/reset', NO_CONTENT, { method: 'POST', body: input });
    },
  });
}

/** What the session query holds once the person has signed out. */
export function signedOut(previous: SessionStatus | undefined): SessionStatus {
  return {
    authenticated: false,
    revealGranted: false,
    mail: previous?.mail ?? false,
    credentials: previous?.credentials ?? false,
    passwordChangeRequired: false,
    mfaEnabled: false,
    displayName: '',
    avatarUpdatedAt: null,
    addressLookup: previous?.addressLookup ?? false,
    signup: previous?.signup ?? false,
    providers: previous?.providers ?? [],
    emailVerified: false,
    organizations: [],
    billing: false,
    tenants: false,
    terms: previous?.terms ?? null,
  };
}

/**
 * Sign out: the Worker ends the session, the offline copy on this device is
 * deleted, the session query is set to signed out at once (so the gate shows
 * the login page without waiting on a refetch), and every other cached read
 * is dropped so nothing of this account stays in memory — or on the disk —
 * for the next.
 *
 * A sign-out the server never received is not a sign-out: the session
 * cookie would still open the app on the next visit. So with no signal (the
 * auth routes are never answered from the copy) the person is told, in the
 * one toast every failed action uses, and nothing local is touched — the
 * queued edits stay to be sent, and the account stays signed in until the
 * server can end the session.
 */
export function useLogout() {
  const queryClient = useQueryClient();
  const { notify } = useToast();
  return useMutation({
    mutationFn: async () => {
      await apiRequest('/api/auth/logout', NO_CONTENT, { method: 'POST' });
      await stopOfflineCopy();
    },
    onSuccess: () => {
      queryClient.setQueryData<SessionStatus>(SESSION_QUERY_KEY, (previous) => signedOut(previous));
      queryClient.removeQueries({
        predicate: (query) => query.queryKey[0] !== SESSION_QUERY_KEY[0],
      });
    },
    onError: (error) => {
      notify(describeApiFailure(error), 'error');
    },
  });
}
