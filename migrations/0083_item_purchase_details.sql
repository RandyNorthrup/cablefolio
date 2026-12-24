-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0083: what a device cost and how long it is meant to work.
-- 
--
-- The lifecycle already held when a device was bought and installed and when
-- its warranty and vendor support end. These five add the rest of what an
-- asset register carries: the day it went into service and the day it came
-- out, what it cost, the purchase order it was bought on, and the vendor as
-- one of the client's own contacts rather than a second spelling of a name.
--
-- `supplier_contact_id` sits beside the free-text `supplier`, which is left
-- exactly as it is: every device bought before this reads unchanged, and a
-- supplier nobody has made a contact of is still written down. The reference
-- is ON DELETE SET NULL, so removing a contact loosens the link rather than
-- deleting the device; `contacts` has no foreign key of its own to its node
-- (the key is polymorphic), so this is the first reference to it, and the
-- cross-client move clears it the way it clears a responsible contact
-- (worker/db/moves.ts).
--
-- `cost_cents` is a whole number of cents, not a REAL: money that is added up
-- and printed must not drift, and the app converts at its edges. The currency
-- is the account's own and is not recorded per row.
--
-- All plain ALTERs, so nothing is dropped and no ON DELETE action runs (the
-- rule scripts/migrations.test.ts enforces).

ALTER TABLE items ADD COLUMN operation_start TEXT
  CHECK (operation_start IS NULL OR length(operation_start) = 10);
ALTER TABLE items ADD COLUMN decommissioned_on TEXT
  CHECK (decommissioned_on IS NULL OR length(decommissioned_on) = 10);
ALTER TABLE items ADD COLUMN cost_cents INTEGER CHECK (cost_cents IS NULL OR cost_cents >= 0);
ALTER TABLE items ADD COLUMN po_number TEXT NOT NULL DEFAULT '' CHECK (length(po_number) <= 120);
ALTER TABLE items ADD COLUMN supplier_contact_id TEXT REFERENCES contacts (id) ON DELETE SET NULL;

CREATE INDEX idx_items_supplier_contact ON items (supplier_contact_id)
  WHERE supplier_contact_id IS NOT NULL;
