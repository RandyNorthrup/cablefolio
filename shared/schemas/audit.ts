// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { commonRecord } from '../i18n/index.ts';
import { idSchema, timestampSchema } from './common.ts';

// One entry of the security audit log (migration 0020): what happened to
// an account or a session, by whom, to whom, from where. The Worker writes
// entries beside every auth and account route (worker/routes/audit.ts);
// admins and the owner read them newest first.

export const AUDIT_ACTIONS = [
  'login_succeeded',
  'login_failed',
  'login_locked',
  'logged_out',
  'session_revoked',
  'sessions_revoked',
  'password_changed',
  'password_set',
  'password_reset_requested',
  'password_reset',
  'user_created',
  'user_updated',
  'user_deleted',
  'ownership_transferred',
  'credential_key_rotated',
  'organization_key_rotated',
  // Every reveal of a stored secret: a vault entry, a device's credentials,
  // and a property's access codes. The detail names what was revealed and
  // `subject_id` its record; never a value.
  'vault_revealed',
  'credentials_revealed',
  'access_revealed',
  'export_downloaded',
  'mfa_challenged',
  'mfa_failed',
  'mfa_enabled',
  'mfa_disabled',
  'mfa_reset',
  'recovery_code_used',
  'recovery_codes_reset',
  'share_created',
  'share_revoked',
  'share_viewed',
  'share_gallery_viewed',
  'share_rejected',

  'token_created',
  'token_revoked',
  'token_rejected',
  // A tool an AI client called through the MCP server, as an API request is:
  // the detail names the tool, what it was about, how it ended, and the token
  // by name and prefix; `subject_id` the record it named.
  'mcp_tool_called',
  'webhook_created',
  'webhook_updated',
  'webhook_deleted',
  'webhook_secret_regenerated',
  'webhook_disabled',
  'naming_updated',
  'report_settings_updated',
  'custom_type_created',
  'custom_type_edited',
  'preset_created',
  'preset_edited',
  'preset_removed',
  // The account's stock places: a shared list of warehouses and vans, not a
  // node of the map, so its comings and goings are recorded here the way a
  // preset's are. A device moving between places is a change on the device
  // itself and belongs in the change history instead.
  'stock_place_created',
  'stock_place_edited',
  'stock_place_removed',
  // The account's checklist templates: the procedures a checklist starts from,
  // edited by a manager like the presets. A list made from one copies its
  // steps, so a template's changes are an account event rather than a change to
  // any node.
  'checklist_template_created',
  'checklist_template_edited',
  'checklist_template_removed',
  // Credential exchange: a one-time link to one stored login, from its making
  // to how it ended, and a client asked for a login through the portal, from
  // the asking to the manager's decision. The detail names the link by its
  // prefix and the login by its label; never a value.
  'secret_link_created',
  'secret_link_revoked',
  'secret_link_viewed',
  'secret_link_refused',
  'secret_link_expired',
  'credential_requested',
  'credential_request_cancelled',
  'credential_submitted',
  'credential_accepted',
  'credential_rejected',
  // Identity: a sign-up and the link that proves its mailbox, an address
  // proven, invitations from their sending to their acceptance, Google and
  // Microsoft sign-ins linked and refused, and a person moving between and
  // leaving organizations. The detail names an address or a provider and the
  // reason for a refusal; never a token.
  'signup_requested',
  'signup_completed',
  'email_verification_sent',
  'email_verified',
  'invitation_created',
  'invitation_resent',
  'invitation_revoked',
  'invitation_accepted',
  'identity_linked',
  'identity_unlinked',
  'provider_sign_in_refused',
  'organization_switched',
  'organization_left',
  'organization_sign_in_updated',
  'organization_preferences_updated',
  // An owner or admin agreed to the service's terms for the organization. The
  // detail names the version, and the row says who and from where: with every
  // earlier one it is the record of the agreement (migration 0143).
  'terms_accepted',
  // Billing: a manager sent to Stripe's Checkout or Billing Portal, the
  // subscription as Stripe's verified events and the nightly reconciliation
  // wrote it, payments failed and received, and seats bought and given back.
  // The actor of an event Stripe sent is the app itself; the detail names the
  // status, tier, seats, or amount, never a key or a card.
  'billing_checkout_started',
  'billing_portal_opened',
  'billing_subscription_updated',
  'billing_payment_failed',
  'billing_payment_received',
  'billing_reconciled',
  'billing_seats_changed',
  'billing_plan_changed',
  // The managers were mailed that a yearly renewal is near (the app is the
  // actor): the detail names the day it renews and how many were told.
  'renewal_reminder_sent',
  // The packaging: the trial extended once by an owner or admin, and an ended
  // trial moved to the Free plan (the app is the actor).
  'trial_extended',
  'plan_fell_to_free',
  // Scheduled backup to the customer's own storage: a destination added,
  // changed, removed, or tested, and every run's end, scheduled or started by
  // hand. The detail names the destination and what happened; a secret or a
  // passphrase never appears.
  'backup_destination_added',
  'backup_destination_changed',
  'backup_destination_removed',
  'backup_destination_tested',
  'backup_succeeded',
  'backup_failed',
  // The expiry digest: a person choosing how often it comes, and the one-click
  // unsubscribe from its own link.
  'digest_changed',
  'digest_unsubscribed',
  // First run: the sample client added and removed in one action.
  'sample_client_added',
  'sample_client_removed',
  // The import review queue: an import landing as a batch, and each decision on
  // its rows. The detail names the importer, the file, and how many rows were
  // decided; never a value from the file.
  'import_started',
  'import_decided',
  // Platform operations: deletion lifecycle with notice and waiting period,
  // crypto-shredded purge, and time-limited support grants that allow audited
  // operator troubleshooting.
  'organization_deletion_requested',
  'organization_deletion_cancelled',
  'organization_deletion_notified',
  'organization_purged',
  'support_grant_created',
  'support_grant_revoked',
  'support_access_viewed',
  // The operator's mail to every organization: the detail names the kind, the
  // subject, and how many people and organizations it was addressed to.
  'service_notice_sent',
  // Time-limited guest contributor passes on one property (Business).
  'guest_pass_created',
  'guest_pass_revoked',
  'guest_contribution',
  'guest_pass_refused',
  // Point-in-time audit/insurer snapshots & client sign-off (Business).
  'snapshot_created',
  'snapshot_signed_off',
  'snapshot_deleted',
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];
export const auditActionSchema = z.enum(AUDIT_ACTIONS);

export const auditEventSchema = z.object({
  id: idSchema,
  at: timestampSchema,
  action: auditActionSchema,
  /** Null for an anonymous request (a failed sign-in, a reset by token). */
  actorId: z.nullable(idSchema),
  /** The account's name at the time, or what an anonymous request typed. */
  actorUsername: z.string(),
  targetId: z.nullable(idSchema),
  targetUsername: z.string(),
  /**
   * The actor's and the target's display names as they are now ('' when
   * none, for an anonymous request, or once the account is gone): the log
   * names each with `shownName`, beside the username the row was written
   * with. Read live, never stored, so a renamed account reads by its new name
   * on every row; defaulted so a reply kept from before they existed reads.
   */
  actorDisplayName: z._default(z.string(), ''),
  targetDisplayName: z._default(z.string(), ''),
  ip: z.string(),
  userAgent: z.string(),
  /** The browser and device the user agent describes ("Safari on iPhone"). */
  device: z.string(),
  /** A short plain-text note; never a password, token, or secret. */
  detail: z.string(),
  /** The action as a verb phrase after the actor's name ("signed in"). */
  label: z.string(),
});
export type AuditEvent = z.infer<typeof auditEventSchema>;

export const auditListSchema = z.object({
  events: z.array(auditEventSchema),
  /** Older entries exist beyond the page. */
  truncated: z.boolean(),
});
export type AuditList = z.infer<typeof auditListSchema>;

/** What each action reads as in the log, after the actor's name. */
export const AUDIT_LABELS: Readonly<Record<AuditAction, string>> = commonRecord({
  login_succeeded: 'label.audit.login_succeeded',
  login_failed: 'label.audit.login_failed',
  login_locked: 'label.audit.login_locked',
  logged_out: 'label.audit.logged_out',
  session_revoked: 'label.audit.session_revoked',
  sessions_revoked: 'label.audit.sessions_revoked',
  password_changed: 'label.audit.password_changed',
  password_set: 'label.audit.password_set',
  password_reset_requested: 'label.audit.password_reset_requested',
  password_reset: 'label.audit.password_reset',
  user_created: 'label.audit.user_created',
  user_updated: 'label.audit.user_updated',
  user_deleted: 'label.audit.user_deleted',
  ownership_transferred: 'label.audit.ownership_transferred',
  credential_key_rotated: 'label.audit.credential_key_rotated',
  organization_key_rotated: 'label.audit.organization_key_rotated',
  vault_revealed: 'label.audit.vault_revealed',
  credentials_revealed: 'label.audit.credentials_revealed',
  access_revealed: 'label.audit.access_revealed',
  export_downloaded: 'label.audit.export_downloaded',
  mfa_challenged: 'label.audit.mfa_challenged',
  mfa_failed: 'label.audit.mfa_failed',
  mfa_enabled: 'label.audit.mfa_enabled',
  mfa_disabled: 'label.audit.mfa_disabled',
  mfa_reset: 'label.audit.mfa_reset',
  recovery_code_used: 'label.audit.recovery_code_used',
  recovery_codes_reset: 'label.audit.recovery_codes_reset',
  share_created: 'label.audit.share_created',
  share_revoked: 'label.audit.share_revoked',
  share_viewed: 'label.audit.share_viewed',
  share_gallery_viewed: 'label.audit.share_gallery_viewed',
  share_rejected: 'label.audit.share_rejected',
  token_created: 'label.audit.token_created',
  token_revoked: 'label.audit.token_revoked',
  token_rejected: 'label.audit.token_rejected',
  mcp_tool_called: 'label.audit.mcp_tool_called',
  webhook_created: 'label.audit.webhook_created',
  webhook_updated: 'label.audit.webhook_updated',
  webhook_deleted: 'label.audit.webhook_deleted',
  webhook_secret_regenerated: 'label.audit.webhook_secret_regenerated',
  webhook_disabled: 'label.audit.webhook_disabled',
  naming_updated: 'label.audit.naming_updated',
  report_settings_updated: 'label.audit.report_settings_updated',
  custom_type_created: 'label.audit.custom_type_created',
  custom_type_edited: 'label.audit.custom_type_edited',
  preset_created: 'label.audit.preset_created',
  preset_edited: 'label.audit.preset_edited',
  preset_removed: 'label.audit.preset_removed',
  stock_place_created: 'label.audit.stock_place_created',
  stock_place_edited: 'label.audit.stock_place_edited',
  stock_place_removed: 'label.audit.stock_place_removed',
  checklist_template_created: 'label.audit.checklist_template_created',
  checklist_template_edited: 'label.audit.checklist_template_edited',
  checklist_template_removed: 'label.audit.checklist_template_removed',
  secret_link_created: 'label.audit.secret_link_created',
  secret_link_revoked: 'label.audit.secret_link_revoked',
  secret_link_viewed: 'label.audit.secret_link_viewed',
  secret_link_refused: 'label.audit.secret_link_refused',
  secret_link_expired: 'label.audit.secret_link_expired',
  credential_requested: 'label.audit.credential_requested',
  credential_request_cancelled: 'label.audit.credential_request_cancelled',
  credential_submitted: 'label.audit.credential_submitted',
  credential_accepted: 'label.audit.credential_accepted',
  credential_rejected: 'label.audit.credential_rejected',
  signup_requested: 'label.audit.signup_requested',
  signup_completed: 'label.audit.signup_completed',
  email_verification_sent: 'label.audit.email_verification_sent',
  email_verified: 'label.audit.email_verified',
  invitation_created: 'label.audit.invitation_created',
  invitation_resent: 'label.audit.invitation_resent',
  invitation_revoked: 'label.audit.invitation_revoked',
  invitation_accepted: 'label.audit.invitation_accepted',
  identity_linked: 'label.audit.identity_linked',
  identity_unlinked: 'label.audit.identity_unlinked',
  provider_sign_in_refused: 'label.audit.provider_sign_in_refused',
  organization_switched: 'label.audit.organization_switched',
  organization_left: 'label.audit.organization_left',
  organization_sign_in_updated: 'label.audit.organization_sign_in_updated',
  organization_preferences_updated: 'label.audit.organization_preferences_updated',
  terms_accepted: 'label.audit.terms_accepted',
  billing_checkout_started: 'label.audit.billing_checkout_started',
  billing_portal_opened: 'label.audit.billing_portal_opened',
  billing_subscription_updated: 'label.audit.billing_subscription_updated',
  billing_payment_failed: 'label.audit.billing_payment_failed',
  billing_payment_received: 'label.audit.billing_payment_received',
  billing_reconciled: 'label.audit.billing_reconciled',
  billing_seats_changed: 'label.audit.billing_seats_changed',
  billing_plan_changed: 'label.audit.billing_plan_changed',
  renewal_reminder_sent: 'label.audit.renewal_reminder_sent',
  trial_extended: 'label.audit.trial_extended',
  plan_fell_to_free: 'label.audit.plan_fell_to_free',
  backup_destination_added: 'label.audit.backup_destination_added',
  backup_destination_changed: 'label.audit.backup_destination_changed',
  backup_destination_removed: 'label.audit.backup_destination_removed',
  backup_destination_tested: 'label.audit.backup_destination_tested',
  backup_succeeded: 'label.audit.backup_succeeded',
  backup_failed: 'label.audit.backup_failed',
  digest_changed: 'label.audit.digest_changed',
  digest_unsubscribed: 'label.audit.digest_unsubscribed',
  sample_client_added: 'label.audit.sample_client_added',
  sample_client_removed: 'label.audit.sample_client_removed',
  import_started: 'label.audit.import_started',
  import_decided: 'label.audit.import_decided',
  organization_deletion_requested: 'label.audit.organization_deletion_requested',
  organization_deletion_cancelled: 'label.audit.organization_deletion_cancelled',
  organization_deletion_notified: 'label.audit.organization_deletion_notified',
  organization_purged: 'label.audit.organization_purged',
  support_grant_created: 'label.audit.support_grant_created',
  support_grant_revoked: 'label.audit.support_grant_revoked',
  support_access_viewed: 'label.audit.support_access_viewed',
  service_notice_sent: 'label.audit.service_notice_sent',
  guest_pass_created: 'label.audit.guest_pass_created',
  guest_pass_revoked: 'label.audit.guest_pass_revoked',
  guest_contribution: 'label.audit.guest_contribution',
  guest_pass_refused: 'label.audit.guest_pass_refused',
  snapshot_created: 'label.audit.snapshot_created',
  snapshot_signed_off: 'label.audit.snapshot_signed_off',
  snapshot_deleted: 'label.audit.snapshot_deleted',
});
