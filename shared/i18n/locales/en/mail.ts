// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

// English email message catalog. Every transactional email
// (worker/email/templates.ts) and the expiry digest (worker/digest/compose.ts)
// reads its strings from here using ICU MessageFormat.

export const MAIL_EN = {
  'mail.ignore': 'If you did not ask for this, ignore this message.',
  'mail.raw_link': 'If the link does not open, copy this address into your browser:',
  'reset.subject': 'Reset your {app} password',
  'reset.heading': 'Reset your password',
  'reset.intro': 'Someone asked to reset the password of your {app} account.',
  'reset.action': 'Choose a new password for your {app} account',
  'reset.expiry': 'The link works for {minutes, plural, one {# minute} other {# minutes}}.',
  'reset.effects':
    'Choosing a new password signs out every device and revokes every API token of the account.',
  'reset.not_you': 'If that was not you, ignore this message; your password stays as it is.',
  'password_changed.subject': 'Your {app} password was reset',
  'password_changed.heading': 'Your password was reset',
  'password_changed.intro':
    'A new password was set for your {app} account with a reset link. Every device was signed out.',
  'password_changed.tokens':
    '{count, plural, =0 {The account had no API tokens to revoke.} one {# API token was revoked. A script or connection that used it needs a new one.} other {# API tokens were revoked. A script or connection that used one of them needs a new one.}}',
  'password_changed.action': 'Sign in to {app}',
  'password_changed.not_you':
    'If that was not you, ask for a reset link yourself now, and check who else can read this mailbox.',
  'address_changed.subject': 'The email address of your {app} account was changed',
  'address_changed.heading': 'Your email address was changed',
  'address_changed.intro':
    'The {app} account {account} no longer uses this address: it is not a way to sign in any more, and password reset links go elsewhere.',
  'address_changed.not_you':
    'If that was not you, tell an admin of your organization at once. They can sign the account out and set its address back.',
  'signup.subject': 'Confirm your address to start {organization} on {app}',
  'signup.heading': 'Confirm your email address',
  'signup.intro':
    'Someone signed up for {app} with this address, to start the organization {organization}.',
  'signup.action': 'Confirm this address and create your {app} account',
  'signup.expiry':
    'The link works for {minutes, plural, one {# minute} other {# minutes}}. Until it is opened, no account exists.',
  'address.subject': 'Confirm your new {app} email address',
  'address.heading': 'Confirm your email address',
  'address.intro': 'Your {app} account now uses this address to sign in.',
  'address.effects':
    'The first time an address is confirmed, Google and Microsoft sign-ins linked before it, and API tokens made before it, are taken off the account. Add them again afterwards.',
  'address.action': 'Confirm this address for your {app} account',
  'address.expiry': 'The link works for {minutes, plural, one {# minute} other {# minutes}}.',
  'invitation.subject': '{inviter} invited you to {organization} on {app}',
  'invitation.heading': 'You are invited to {organization}',
  'invitation.intro': '{inviter} invited you to join {organization} on {app} as {role}.',
  'invitation.action': 'Accept the invitation to {organization}',
  'invitation.expiry': 'The invitation works for {days, plural, one {# day} other {# days}}.',
  'existing.subject': 'You already have a {app} account',
  'existing.heading': 'You already have an account',
  'existing.intro':
    'Someone tried to sign up for {app} with this address, but it already has an account.',
  'existing.action': 'Sign in to {app}',
  'existing.reset': 'Forgotten your password? Choose a new one on the sign-in page.',
  'role.admin': 'an admin',
  'role.user': 'a user',
  'role.client': 'a client',
  'role.field': 'a field technician',
  'backup_failed.subject': '{app} backup to {destination} failed',
  'backup_failed.heading': 'A backup did not finish',
  'backup_failed.intro': 'The scheduled backup of {organization} to {destination} did not finish.',
  'backup_failed.started': 'Started: {started}',
  'backup_failed.why': 'Why: {why}',
  'backup_failed.action': 'Open the backups page to test the destination or run it again',
  'backup_failed.untouched':
    'The backups already in the bucket are untouched. The next nightly run tries again.',
  'deletion_notice.subject': '{organization} on {app} is scheduled for deletion',
  'deletion_notice.heading': 'Organization deletion scheduled',
  'deletion_notice.intro':
    '{organization} on {app} is scheduled for permanent deletion on {scheduledFor}.',
  'deletion_notice.reason': 'Reason: {reason}',
  'deletion_notice.what':
    'When the waiting period ends, its encryption key will be permanently destroyed and every record, photo, and file will be purged from storage.',
  'deletion_notice.action': 'Open Organization to export your data or review the schedule',
  'deletion_notice.cancel':
    'Export the full organization archive before that date. If deletion was requested by the owner, the owner can cancel it at any time beforehand.',
  'deletion_cancelled.subject': 'Scheduled deletion of {organization} on {app} was canceled',
  'deletion_cancelled.heading': 'Organization deletion canceled',
  'deletion_cancelled.intro':
    'The scheduled deletion of {organization} on {app} has been canceled. Your data and encryption key remain intact.',
  'deletion_cancelled.action': 'Open Organization',
  'renewal_reminder.subject': 'The {plan} plan of {organization} on {app} renews on {date}',
  'renewal_reminder.heading': 'Your plan renews on {date}',
  'renewal_reminder.year':
    '{organization} is on the {plan} plan of {app}, billed yearly. It renews by itself on {date} for another year, and every year after that until it is canceled.',
  'renewal_reminder.month':
    '{organization} is on the {plan} plan of {app}, billed monthly. It renews by itself every month until it is canceled, and on {date} it starts another year.',
  'renewal_reminder.amount':
    '{interval, select, year {The renewal costs} other {Each month costs}} {amount} before tax, for the {staff, plural, one {# staff seat} other {# staff seats}}{field, plural, =0 {} one { and # field seat} other { and # field seats}} you pay for now.',
  'renewal_reminder.cancel':
    'To keep the plan there is nothing to do. To stop it, open {app} before {date}, go to Settings, then Billing, and press Cancel subscription. The plan then runs to the end of the period you have paid for.',
  'renewal_reminder.action': 'Open Billing to see the plan or cancel it',
  'renewal_reminder.support': 'Questions about it? Write to {support}.',
  'service_notice.intro':
    'This is a notice from the people who run {app}, about {kind, select, terms {its terms} prices {its prices} subprocessors {the companies that process data for it} maintenance {planned maintenance} security {its security} other {the service}}.',
  'service_notice.why':
    'You get it because you are an owner or admin of {organizations} on {app}. It is about the service and is not marketing, so there is nothing to unsubscribe from.',
  'service_notice.test_subject': 'Test: {subject}',
  'digest.subject':
    'Your {frequency} {app} digest for {organization}: {count, plural, one {# thing} other {# things}} due',
  'digest.heading': 'What is due in {organization}',
  'digest.greeting': 'Hello {name},',
  'digest.intro':
    'Here is what is due in {organization} on {app}, read from the dates recorded there. Nothing was checked, scanned, or polled to make this list: it is as current as what has been recorded.',
  'digest.more_html': 'And {count} more on the attention page',
  'digest.more_text': '…and {count} more: {url}',
  'digest.why': 'You get this {frequency} because you asked for it.',
  'digest.manage': 'Change how often, or turn it off',
  'digest.unsubscribe_html': 'Unsubscribe from this digest for {organization}',
  'digest.unsubscribe_text': 'Unsubscribe in one click: {url}',
  'digest.frequency.weekly': 'weekly',
  'digest.frequency.monthly': 'monthly',
} as const;

export type MailMessageId = keyof typeof MAIL_EN;
