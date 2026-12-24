// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  type OidcIntent,
  type OidcProvider,
  oidcStartResultSchema,
  type SignupInput,
  type VerifyEmailInput,
  verifyResultSchema,
} from '../../shared/schemas/identity.ts';
import { type InvitationAccept, invitationPreviewSchema } from '../../shared/schemas/invitation.ts';
import { apiRequest, NO_CONTENT } from '../api/http.ts';
import { leaveFor } from './leave.ts';
import { SESSION_QUERY_KEY } from './session.ts';
import type { SignupPlan } from '../../shared/schemas/organization.ts';

// The ways into an account besides a password: signing up, opening the link
// that proves an address, a Google or Microsoft sign-in (or a link from
// Security), and an invitation's link. Each is a sign-in route on the Worker,
// before the session (worker/routes/signup.ts, invitations.ts, oidc.ts).

/** "Create an account": a 202 whatever the address, and a mail to it. */
export function useSignup() {
  return useMutation({
    mutationFn: async (input: SignupInput) => {
      await apiRequest('/api/auth/signup', NO_CONTENT, { method: 'POST', body: input });
    },
  });
}

/** The page a verification link opens: the button that spends the link. */
export function useVerifyEmail() {
  return useMutation({
    mutationFn: async (input: VerifyEmailInput) =>
      await apiRequest('/api/auth/verify', verifyResultSchema, { method: 'POST', body: input }),
  });
}

/**
 * "Continue with Google": the Worker answers the provider's page to go to and
 * sets the short cookie the callback checks; the browser then goes there,
 * leaving the app. A link from Security is the same with `link`. From the
 * sign-up page it carries the plan chosen there, for the organization a first
 * sign-in makes.
 */
export function useStartProvider() {
  return useMutation({
    mutationFn: async (input: {
      readonly provider: OidcProvider;
      readonly intent: OidcIntent;
      readonly plan?: SignupPlan;
    }) => {
      const { url } = await apiRequest(
        `/api/auth/oidc/${input.provider}/start`,
        oidcStartResultSchema,
        {
          method: 'POST',
          body: { intent: input.intent, ...(input.plan === undefined ? {} : { plan: input.plan }) },
        },
      );
      leaveFor(url);
    },
  });
}

/** What an invitation's link invites to; read, never spent. */
export function useInvitationPreview(token: string) {
  return useQuery({
    queryKey: ['invitation', token] as const,
    enabled: token !== '',
    retry: false,
    queryFn: async () =>
      await apiRequest('/api/auth/invitations/lookup', invitationPreviewSchema, {
        method: 'POST',
        body: { token },
      }),
  });
}

/** Accepting: joins the organization, signed in as the account (a new one is signed in at once). */
export function useAcceptInvitation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: InvitationAccept) => {
      await apiRequest('/api/auth/invitations/accept', NO_CONTENT, { method: 'POST', body: input });
    },
    onSuccess: () => {
      queryClient.removeQueries({ queryKey: SESSION_QUERY_KEY });
    },
  });
}
