-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0143: agreement to the hosted service's terms, and the reminder
-- before a yearly renewal.
--
-- `terms_version` is the version of the terms the organization agreed to last
-- (the day it is dated; the TERMS setting names the one in force), and
-- `terms_accepted_at` when. NULL is an organization that has never agreed to
-- any, which changes nothing where no terms are set: a self-hosted
-- installation, and the installation's own organization anywhere. There is no
-- table of agreements: who agreed, from which address, and to every earlier
-- version is in the organization's audit log (`terms_accepted`), kept as long as
-- the organization is.
--
-- `renewal_reminded_for` is the renewal day the managers were last reminded
-- of, so the nightly run mails them once for each. `billing_origin` is the
-- address the app was open at when a manager last went to Stripe from it, for
-- the link in that mail: the nightly run answers no request, so it keeps one,
-- as a backup destination and a digest do. '' puts no link in the mail.

ALTER TABLE organizations ADD COLUMN terms_version TEXT;
ALTER TABLE organizations ADD COLUMN terms_accepted_at TEXT;
ALTER TABLE organizations ADD COLUMN renewal_reminded_for TEXT;
ALTER TABLE organizations ADD COLUMN billing_origin TEXT NOT NULL DEFAULT '';
