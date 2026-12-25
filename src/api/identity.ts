// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { API_ERROR } from '../../shared/constants.ts';
import { identityListSchema, type OidcProvider } from '../../shared/schemas/identity.ts';
import {
  type InvitationInput,
  invitationEnvelopeSchema,
  invitationListSchema,
} from '../../shared/schemas/invitation.ts';
import {
  type BillingCheckout,
  type BillingPortalInput,
  billingSessionSchema,
  membershipListSchema,
  type OrganizationDeletionRequest,
  organizationDeletionSchema,
  organizationEnvelopeSchema,
  organizationExportSummarySchema,
  organizationKeyRotateResultSchema,
  organizationKeyStatusSchema,
  type OrganizationPreferences,
  type OrganizationSignIn,
  planCatalogSchema,
  planChangeEnvelopeSchema,
  type PlanChangeInput,
  planPriceListSchema,
  platformOrganizationListSchema,
  platformSupportViewSchema,
  type SeatPurchase,
  seatPurchaseSchema,
  supportGrantEnvelopeSchema,
  type SupportGrantInput,
  supportGrantListSchema,
  type SwitchOrganization,
} from '../../shared/schemas/organization.ts';
import {
  serviceNoticeAudienceSchema,
  type ServiceNoticeDraft,
  serviceNoticeEnvelopeSchema,
  type ServiceNoticeInput,
  serviceNoticeListSchema,
} from '../../shared/schemas/service-notice.ts';
import { leaveFor } from '../auth/leave.ts';
import { t } from '../i18n/index.ts';
import { stopOfflineCopy } from '../offline/stop.ts';
import { useInvalidatingMutation } from './hooks.ts';
import { ApiError, apiRequest, NO_CONTENT } from './http.ts';
import type { TermsAcceptance } from '../../shared/schemas/terms.ts';

// The signed-in person's identity and their organizations: the Google and
// Microsoft sign-ins linked to the account, confirming its address, the
// organization the session acts in — its plan, its seats, its sign-in setting,
// its invitations — and the person's other organizations. Every write refetches
// everything, as the account writes do: a switch or a leave changes what the
// whole app may read.

/** Download path for the full organization zip archive (JSON + stored photos/files). */
export const ORG_EXPORT_ZIP_PATH = '/api/organization/export.zip';

export const identityKeys = {
  identities: ['identities'] as const,
  organization: ['organization'] as const,
  organizationKeys: ['organization', 'keys'] as const,
  organizationExport: ['organization', 'export'] as const,
  organizationDeletion: ['organization', 'deletion'] as const,
  supportGrants: ['organization', 'support-grants'] as const,
  platformOrganizations: ['platform', 'organizations'] as const,
  platformSupport: (id: string) => ['platform', 'organizations', id, 'support'] as const,
  serviceNotices: ['platform', 'notices'] as const,
  serviceNoticeAudience: ['platform', 'notices', 'audience'] as const,
  serviceNotice: (id: string) => ['platform', 'notices', id] as const,
  prices: ['organization', 'prices'] as const,
  plans: ['organization', 'plans'] as const,
  memberships: ['memberships'] as const,
  invitations: ['invitations'] as const,
};

export function useIdentities(enabled: boolean) {
  return useQuery({
    queryKey: identityKeys.identities,
    enabled,
    queryFn: async ({ signal }) =>
      await apiRequest('/api/users/me/identities', identityListSchema, { signal }),
  });
}

export function useUnlinkIdentity() {
  return useInvalidatingMutation(
    async (provider: OidcProvider) => {
      await apiRequest(`/api/users/me/identities/${provider}`, NO_CONTENT, { method: 'DELETE' });
    },
    { done: 'Sign-in unlinked' },
  );
}

/** A link to the account's address, to prove it. */
export function useSendEmailConfirmation() {
  return useInvalidatingMutation(
    async () => {
      await apiRequest('/api/users/me/email/verification', NO_CONTENT, { method: 'POST' });
    },
    { done: 'A link is on its way to your address' },
  );
}

export function useOrganization(enabled = true) {
  return useQuery({
    queryKey: identityKeys.organization,
    enabled,
    queryFn: async ({ signal }) =>
      await apiRequest('/api/organization', organizationEnvelopeSchema, { signal }),
  });
}

/**
 * Agree to the service's terms for the organization. The answer is the
 * organization as it now stands, kept at once: the page that held the app back
 * goes away with it rather than after everything has been read again.
 */
export function useAcceptTerms() {
  const queryClient = useQueryClient();
  return useInvalidatingMutation(
    async (input: TermsAcceptance) => {
      const reply = await apiRequest('/api/organization/terms', organizationEnvelopeSchema, {
        method: 'POST',
        body: input,
      });
      queryClient.setQueryData(identityKeys.organization, reply);
    },
    { done: t('terms.accepted') },
  );
}

/**
 * Subscribe: the Worker makes a Checkout Session for the tier and interval and
 * answers where it is; the browser goes there with `location.assign` and Stripe
 * brings it back to /billing/success or /billing/cancel. No Stripe script,
 * frame, or form runs in the app.
 */
export function useStartCheckout() {
  return useMutation({
    mutationFn: async (input: BillingCheckout) => {
      const { url } = await apiRequest('/api/organization/billing/checkout', billingSessionSchema, {
        method: 'POST',
        body: input,
      });
      leaveFor(url);
    },
  });
}

/**
 * What a seat of each plan Checkout offers costs, from Stripe's Prices (a
 * manager's, on Billing). Not retried: a page without prices still sells.
 */
export function usePlanPrices() {
  return useQuery({
    queryKey: identityKeys.prices,
    retry: false,
    queryFn: async ({ signal }) =>
      await apiRequest('/api/organization/billing/prices', planPriceListSchema, { signal }),
  });
}

/**
 * Every plan and the published policies, from the Worker's configuration: what
 * Billing compares and promises. No Stripe call is behind it, so it reads
 * however Stripe is.
 */
export function usePlanCatalog() {
  return useQuery({
    queryKey: identityKeys.plans,
    queryFn: async ({ signal }) =>
      await apiRequest('/api/organization/billing/plans', planCatalogSchema, { signal }),
  });
}

/** The trial's one extension, before subscribing. */
export function useExtendTrial() {
  return useInvalidatingMutation(
    async () =>
      await apiRequest('/api/organization/billing/trial-extension', organizationEnvelopeSchema, {
        method: 'POST',
      }),
    { done: 'The trial is extended' },
  );
}

/**
 * What moving to another plan, or way to pay, costs now and at each renewal, from
 * Stripe's preview; nothing changes. A mutation, so each look is a fresh price.
 */
export function usePlanChangePreview() {
  return useMutation({
    mutationFn: async (input: BillingCheckout) =>
      await apiRequest('/api/organization/billing/plan/preview', planChangeEnvelopeSchema, {
        method: 'POST',
        body: input,
      }),
  });
}

/** The move itself, at the price that was shown. */
export function useChangePlan() {
  return useInvalidatingMutation(
    async (input: PlanChangeInput) =>
      await apiRequest('/api/organization/billing/plan', organizationEnvelopeSchema, {
        method: 'POST',
        body: input,
      }),
    { done: t('billing_page.plan_changed') },
  );
}

/**
 * Manage the subscription — card, invoices, canceling — on Stripe's Billing
 * Portal, or with `cancel` go straight to its page that cancels.
 */
export function useOpenBillingPortal() {
  return useMutation({
    mutationFn: async (input: BillingPortalInput) => {
      const { url } = await apiRequest('/api/organization/billing/portal', billingSessionSchema, {
        method: 'POST',
        body: input,
      });
      leaveFor(url);
    },
  });
}

/**
 * The price of one more staff or field seat that a refused invitation or
 * account carries (402 `seat_purchase_required`), or null for any other failure.
 */
export function seatPurchaseOf(error: unknown): SeatPurchase | null {
  if (!(error instanceof ApiError) || error.code !== API_ERROR.SEAT_PURCHASE_REQUIRED) {
    return null;
  }
  const parsed = seatPurchaseSchema.safeParse(error.details['seatPurchase']);
  return parsed.success ? parsed.data : null;
}

export function useOrganizationSignIn() {
  return useInvalidatingMutation(
    async (input: OrganizationSignIn) =>
      await apiRequest('/api/organization/sign-in', organizationEnvelopeSchema, {
        method: 'PUT',
        body: input,
      }),
    { done: 'Sign-in setting saved' },
  );
}

export function useOrganizationPreferences() {
  return useInvalidatingMutation(
    async (input: OrganizationPreferences) =>
      await apiRequest('/api/organization/preferences', organizationEnvelopeSchema, {
        method: 'PUT',
        body: input,
      }),
    { done: 'Language and currency saved' },
  );
}

export function useMemberships() {
  return useQuery({
    queryKey: identityKeys.memberships,
    queryFn: async ({ signal }) =>
      await apiRequest('/api/users/me/organizations', membershipListSchema, { signal }),
  });
}

/**
 * Move the session into another organization, then start the app afresh in it.
 * The offline copy is the account's, so it is cleared first and fills again
 * with the new organization's records: nothing kept from the old one is served
 * in the new. The account menu offers the switch only while nothing is waiting
 * in the offline queue, which clearing the copy would lose.
 */
export function useSwitchOrganization() {
  return useInvalidatingMutation(
    async (input: SwitchOrganization) => {
      await apiRequest('/api/users/me/organizations/switch', NO_CONTENT, {
        method: 'POST',
        body: input,
      });
      await stopOfflineCopy();
      leaveFor('/');
    },
    { done: null },
  );
}

export function useLeaveOrganization() {
  return useInvalidatingMutation(
    async (organizationId: string) => {
      await apiRequest(`/api/users/me/organizations/${organizationId}`, NO_CONTENT, {
        method: 'DELETE',
      });
    },
    { done: 'You left the organization' },
  );
}

export function useInvitations(enabled: boolean) {
  return useQuery({
    queryKey: identityKeys.invitations,
    enabled,
    queryFn: async ({ signal }) =>
      await apiRequest('/api/invitations', invitationListSchema, { signal }),
  });
}

export function useInvite() {
  return useInvalidatingMutation(
    async (input: InvitationInput) =>
      await apiRequest('/api/invitations', invitationEnvelopeSchema, {
        method: 'POST',
        body: input,
      }),
    { done: 'Invitation sent' },
  );
}

export function useResendInvitation() {
  return useInvalidatingMutation(
    async (id: string) =>
      await apiRequest(`/api/invitations/${id}/resend`, invitationEnvelopeSchema, {
        method: 'POST',
      }),
    { done: 'Invitation sent again', toastFailure: true },
  );
}

export function useRevokeInvitation() {
  return useInvalidatingMutation(
    async (id: string) => {
      await apiRequest(`/api/invitations/${id}`, NO_CONTENT, { method: 'DELETE' });
    },
    { done: 'Invitation revoked' },
  );
}

/** Envelope encryption key metadata for the active organization. */
export function useOrganizationKeyStatus(enabled = true) {
  return useQuery({
    queryKey: identityKeys.organizationKeys,
    enabled,
    queryFn: async ({ signal }) =>
      await apiRequest('/api/organization/keys', organizationKeyStatusSchema, { signal }),
  });
}

/** Rotate the active organization's data encryption key across all its secrets. */
export function useRotateOrganizationKey() {
  return useInvalidatingMutation(
    async () =>
      await apiRequest('/api/organization/keys/rotate', organizationKeyRotateResultSchema, {
        method: 'POST',
      }),
    { done: 'Organization encryption key rotated' },
  );
}

/** Preview counts and byte size of the full organization archive zip. */
export function useOrganizationExportSummary(enabled = true) {
  return useQuery({
    queryKey: identityKeys.organizationExport,
    enabled,
    queryFn: async ({ signal }) =>
      await apiRequest('/api/organization/export', organizationExportSummarySchema, { signal }),
  });
}

/** Current scheduled deletion state for the active organization. */
export function useOrganizationDeletion(enabled = true) {
  return useQuery({
    queryKey: identityKeys.organizationDeletion,
    enabled,
    queryFn: async ({ signal }) =>
      await apiRequest('/api/organization/deletion', organizationDeletionSchema, { signal }),
  });
}

/** Schedule permanent organization deletion after the waiting period (owner only). */
export function useScheduleOrganizationDeletion() {
  return useInvalidatingMutation(
    async (input: OrganizationDeletionRequest) =>
      await apiRequest('/api/organization/deletion', organizationDeletionSchema, {
        method: 'POST',
        body: input,
      }),
    { done: 'Organization deletion scheduled' },
  );
}

/** Cancel a scheduled owner-requested deletion (owner only). */
export function useCancelOrganizationDeletion() {
  return useInvalidatingMutation(
    async () =>
      await apiRequest('/api/organization/deletion', organizationDeletionSchema, {
        method: 'DELETE',
      }),
    { done: 'Scheduled deletion canceled' },
  );
}

/** Time-limited operator support access grants for the active organization. */
export function useSupportGrants(enabled = true) {
  return useQuery({
    queryKey: identityKeys.supportGrants,
    enabled,
    queryFn: async ({ signal }) =>
      await apiRequest('/api/organization/support-grants', supportGrantListSchema, { signal }),
  });
}

export function useCreateSupportGrant() {
  return useInvalidatingMutation(
    async (input: SupportGrantInput) =>
      await apiRequest('/api/organization/support-grants', supportGrantEnvelopeSchema, {
        method: 'POST',
        body: input,
      }),
    { done: 'Support access granted' },
  );
}

export function useRevokeSupportGrant() {
  return useInvalidatingMutation(
    async (id: string) => {
      await apiRequest(`/api/organization/support-grants/${id}`, NO_CONTENT, { method: 'DELETE' });
    },
    { done: 'Support access revoked' },
  );
}

/** Aggregate list of organizations for the platform operator (no tenant data). */
export function usePlatformOrganizations(enabled = true) {
  return useQuery({
    queryKey: identityKeys.platformOrganizations,
    enabled,
    queryFn: async ({ signal }) =>
      await apiRequest('/api/platform/organizations', platformOrganizationListSchema, { signal }),
  });
}

/** Read-only diagnostic view opened under an active support grant (audited in tenant log). */
export function usePlatformSupportView(organizationId: string | null) {
  return useQuery({
    queryKey: identityKeys.platformSupport(organizationId ?? ''),
    enabled: organizationId !== null,
    retry: false,
    queryFn: async ({ signal }) =>
      await apiRequest(
        `/api/platform/organizations/${organizationId ?? ''}/support`,
        platformSupportViewSchema,
        { signal },
      ),
  });
}

/** The operator's notices to every organization, newest first, with how far each has got. */
export function useServiceNotices() {
  return useQuery({
    queryKey: identityKeys.serviceNotices,
    queryFn: async ({ signal }) =>
      await apiRequest('/api/platform/notices', serviceNoticeListSchema, { signal }),
  });
}

/** One notice with its words. */
export function useServiceNotice(id: string) {
  return useQuery({
    queryKey: identityKeys.serviceNotice(id),
    queryFn: async ({ signal }) =>
      await apiRequest(`/api/platform/notices/${id}`, serviceNoticeEnvelopeSchema, { signal }),
  });
}

/** How many organizations and people a notice would reach if it were sent now. */
export function useServiceNoticeAudience() {
  return useQuery({
    queryKey: identityKeys.serviceNoticeAudience,
    queryFn: async ({ signal }) =>
      await apiRequest('/api/platform/notices/audience', serviceNoticeAudienceSchema, { signal }),
  });
}

/** Mail a draft to the signed-in operator alone. */
export function useTestServiceNotice() {
  return useInvalidatingMutation(
    async (draft: ServiceNoticeDraft) => {
      await apiRequest('/api/platform/notices/test', NO_CONTENT, { method: 'POST', body: draft });
    },
    { done: t('service_notices.test_sent') },
  );
}

/** Queue a notice for everybody it reaches; the server's schedule sends it. */
export function useSendServiceNotice() {
  return useInvalidatingMutation(
    async (input: ServiceNoticeInput) =>
      await apiRequest('/api/platform/notices', serviceNoticeEnvelopeSchema, {
        method: 'POST',
        body: input,
      }),
    { done: t('service_notices.on_its_way') },
  );
}
