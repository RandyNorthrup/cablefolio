-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0111: the packaging of the paid service — a Free plan, capture-only
-- field seats, the trial's one extension, and the subscriber number the price
-- lock keeps.
--
-- The Free plan is a tier with no Stripe subscription. `plan_tier` (0109) names
-- the three paid tiers in its CHECK, which SQLite cannot relax in place, and
-- `organizations` may NOT be rebuilt (every root references it; the rule in
-- scripts/migrations.test.ts). The CHECK is replaced column-wise instead, as
-- 0047, 0061, and 0067 relaxed theirs: add the new column, copy the values
-- across, drop the old column, and rename the new one into its place. The
-- trigger that keeps the installation's own organization unbilled names the
-- column, so it is dropped first and made again, unchanged, after.
--
-- A field seat is a technician's capture-only membership. It is stored the way
-- a client's portal sign-in is (0063, 0106): the `user` role with a flag, here
-- `field`, so `role` keeps its CHECK and worker/db/memberships.ts stays the one
-- place that knows the encoding. A field membership is never an owner, an
-- admin, or a portal sign-in. `reveal_granted` is the one finer grant a field
-- account may carry — revealing stored secrets, each reveal in the audit log —
-- and only a field membership may carry it. An invitation chooses staff or
-- field the same way: the `user` role with the flag.
--
-- `trial_extended_at` is when an owner or admin extended the trial (once,
-- before subscribing). `paid_field_seats` is the subscription's field item's
-- quantity, beside `paid_seats` (0110), written only from Stripe like the rest
-- of the subscription. `subscriber_number` is the organization's place among
-- those that have subscribed, given the first time a subscription of its is
-- paid up and never again: the price lock's founding organizations are the
-- first PLAN_POLICY.foundingOrganizations of them, so the promise can be kept
-- later from what is recorded now. `signup_plan` is what a sign-up chose to
-- start on (the trial, or Free) until its link makes the organization.
--
-- No new table, so test/health.test.ts's census is unchanged.

DROP TRIGGER trg_organizations_default_unbilled;

ALTER TABLE organizations ADD COLUMN plan_tier_free TEXT
  CHECK (plan_tier_free IS NULL OR plan_tier_free IN ('free', 'starter', 'pro', 'business'));
UPDATE organizations SET plan_tier_free = plan_tier;
ALTER TABLE organizations DROP COLUMN plan_tier;
ALTER TABLE organizations RENAME COLUMN plan_tier_free TO plan_tier;

CREATE TRIGGER trg_organizations_default_unbilled
BEFORE UPDATE OF stripe_customer_id, stripe_subscription_id, plan_tier ON organizations
FOR EACH ROW
WHEN NEW.id = '00000000-0000-4000-8000-000000000001'
  AND (NEW.stripe_customer_id IS NOT NULL OR NEW.stripe_subscription_id IS NOT NULL
    OR NEW.plan_tier IS NOT NULL)
BEGIN
  SELECT RAISE(ABORT, 'the installation''s own organization is never billed');
END;

ALTER TABLE organizations ADD COLUMN trial_extended_at TEXT;
ALTER TABLE organizations ADD COLUMN paid_field_seats INTEGER
  CHECK (paid_field_seats IS NULL OR paid_field_seats >= 0);
ALTER TABLE organizations ADD COLUMN subscriber_number INTEGER
  CHECK (subscriber_number IS NULL OR subscriber_number >= 1);

CREATE UNIQUE INDEX idx_organizations_subscriber_number ON organizations (subscriber_number)
  WHERE subscriber_number IS NOT NULL;

ALTER TABLE memberships ADD COLUMN field INTEGER NOT NULL DEFAULT 0
  CHECK (field IN (0, 1) AND (field = 0 OR (role = 'user' AND portal = 0)));
ALTER TABLE memberships ADD COLUMN reveal_granted INTEGER NOT NULL DEFAULT 0
  CHECK (reveal_granted IN (0, 1) AND (reveal_granted = 0 OR field = 1));

ALTER TABLE invitations ADD COLUMN field INTEGER NOT NULL DEFAULT 0
  CHECK (field IN (0, 1) AND (field = 0 OR role = 'user'));

ALTER TABLE email_verifications ADD COLUMN signup_plan TEXT
  CHECK (signup_plan IS NULL OR (user_id IS NULL AND signup_plan IN ('trial', 'free')));
