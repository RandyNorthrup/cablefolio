-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0110: the organization's subscription, and the Stripe events
-- already handled.
--
-- The subscription columns are written only from Stripe's verified webhook
-- events and the nightly reconciliation that reads each live subscription
-- back (worker/routes/billing.ts), never from a request a member makes:
--   stripe_customer_id, stripe_subscription_id  who the organization is at
--       Stripe; each names one organization at most
--   subscription_status    Stripe's word for the subscription (active,
--       past_due, canceled, …)
--   subscription_interval  month or year, from the Price it is on
--   paid_seats             the subscription's quantity: the staff seats paid for
--   current_period_end     when the paid period ends and the next one is billed
--   cancel_at_period_end   1 when it is set to end then rather than renew
--   grace_ends_at          when a past-due organization becomes read-only
--   subscription_ended_at  when a canceled subscription ended
--   billing_synced_at      the Unix second of the newest Stripe event (or
--       reconciliation) these columns hold: an older event that arrives late
--       is recorded and never rolls them back
-- `plan_tier` (0109) is the tier the subscription's Price is for, once there is
-- one. The installation's own organization is never billed: it keeps no tier,
-- no Stripe customer, and no subscription.
--
-- `stripe_events` is each event id already answered, so a delivery Stripe
-- repeats is acknowledged without being applied twice, with what became of it
-- (applied, stale, or ignored) and the organization it was for.

ALTER TABLE organizations ADD COLUMN stripe_customer_id TEXT
  CHECK (stripe_customer_id IS NULL OR length(stripe_customer_id) BETWEEN 1 AND 255);
ALTER TABLE organizations ADD COLUMN stripe_subscription_id TEXT
  CHECK (stripe_subscription_id IS NULL OR length(stripe_subscription_id) BETWEEN 1 AND 255);
ALTER TABLE organizations ADD COLUMN subscription_status TEXT
  CHECK (subscription_status IS NULL OR subscription_status IN (
    'incomplete', 'incomplete_expired', 'trialing', 'active', 'past_due', 'canceled', 'unpaid', 'paused'
  ));
ALTER TABLE organizations ADD COLUMN subscription_interval TEXT
  CHECK (subscription_interval IS NULL OR subscription_interval IN ('month', 'year'));
ALTER TABLE organizations ADD COLUMN paid_seats INTEGER CHECK (paid_seats IS NULL OR paid_seats >= 0);
ALTER TABLE organizations ADD COLUMN current_period_end TEXT;
ALTER TABLE organizations ADD COLUMN cancel_at_period_end INTEGER NOT NULL DEFAULT 0
  CHECK (cancel_at_period_end IN (0, 1));
ALTER TABLE organizations ADD COLUMN grace_ends_at TEXT;
ALTER TABLE organizations ADD COLUMN subscription_ended_at TEXT;
ALTER TABLE organizations ADD COLUMN billing_synced_at INTEGER NOT NULL DEFAULT 0
  CHECK (billing_synced_at >= 0);

CREATE UNIQUE INDEX idx_organizations_stripe_customer ON organizations (stripe_customer_id)
  WHERE stripe_customer_id IS NOT NULL;
CREATE UNIQUE INDEX idx_organizations_stripe_subscription ON organizations (stripe_subscription_id)
  WHERE stripe_subscription_id IS NOT NULL;

CREATE TRIGGER trg_organizations_default_unbilled
BEFORE UPDATE OF stripe_customer_id, stripe_subscription_id, plan_tier ON organizations
FOR EACH ROW
WHEN NEW.id = '00000000-0000-4000-8000-000000000001'
  AND (NEW.stripe_customer_id IS NOT NULL OR NEW.stripe_subscription_id IS NOT NULL
    OR NEW.plan_tier IS NOT NULL)
BEGIN
  SELECT RAISE(ABORT, 'the installation''s own organization is never billed');
END;

CREATE TABLE stripe_events (
  id TEXT PRIMARY KEY CHECK (length(id) BETWEEN 1 AND 255),
  type TEXT NOT NULL CHECK (length(type) BETWEEN 1 AND 255),
  -- The event's own `created`, in Unix seconds.
  created INTEGER NOT NULL,
  organization_id TEXT REFERENCES organizations (id) ON DELETE SET NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('applied', 'stale', 'ignored')),
  received_at TEXT NOT NULL
);

CREATE INDEX idx_stripe_events_organization ON stripe_events (organization_id, created);
