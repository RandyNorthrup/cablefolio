-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0059: the addresses set aside inside a subnet, the DHCP range that
-- subnet hands out, and the ISP circuits a WAN link lands on.
--
-- G3/G5 — `ip_reservations`. A subnet's addresses in use are derived from the
-- devices, the gateways, and the WAN links: they are already recorded, and a
-- second copy would go stale. What cannot be derived is an address someone set
-- aside — a printer the vendor pinned, a spare left for the next camera, a
-- DHCP reservation against a MAC — so that is the row here: the address, what
-- it is for, the device it belongs to when there is one, the MAC when the
-- reservation is a DHCP one, and a note. One row per address per VLAN.
--
-- G6 — `circuits`. An ISP service as a record of the client: the provider,
-- their circuit reference, the bandwidth each way, how it hands off, the A and
-- Z ends, the support line, the account, and the contract dates. A gateway's
-- WAN link points at one by id (`wans[].circuitId` in the device's details) and
-- keeps its own address fields; a contract end feeds the same "expiring
-- records" attention rows a domain or a license does.
--
-- The DHCP range moves off the router: it belongs to the subnet, which is the
-- VLAN row (its `dhcp_start`/`dhcp_end` came with migration 0057). A gateway
-- that carried a `dhcpRange` text has it moved onto the one VLAN of its
-- property that could be meant — the only one with a subnet and no range yet —
-- and, either way, keeps the text as a note on the device, so nothing a
-- technician typed is thrown away even when the range cannot be placed.
--
-- Purely additive: two new tables and an edit to the `details` JSON of the
-- gateways that carried a DHCP range. Nothing is dropped (the rule in
-- scripts/migrations.test.ts); test/health.test.ts lists both tables.

CREATE TABLE ip_reservations (
  id TEXT PRIMARY KEY,
  -- The subnet the address belongs to, which is the VLAN row; the VLAN going
  -- takes its reservations with it.
  vlan_id TEXT NOT NULL REFERENCES vlans (id) ON DELETE CASCADE,
  -- The address itself; IP_ADDRESS_MAX_LENGTH in shared/constants.ts, its
  -- shape checked by shared/schemas/ip.ts so the API can say what is wrong.
  address TEXT NOT NULL CHECK (length(address) BETWEEN 1 AND 60),
  -- What it is set aside for; IP_RESERVATION_PURPOSE_MAX_LENGTH.
  purpose TEXT NOT NULL DEFAULT '' CHECK (length(purpose) <= 200),
  -- The device it belongs to, when it is one this map already holds; the
  -- device going leaves the reservation, which is the point of a reservation.
  item_id TEXT REFERENCES items (id) ON DELETE SET NULL,
  -- The MAC a DHCP reservation is keyed on; '' when it is a plain set-aside.
  mac TEXT NOT NULL DEFAULT '' CHECK (length(mac) <= 32),
  notes TEXT NOT NULL DEFAULT '' CHECK (length(notes) <= 2000),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  -- One row per address per subnet: setting the same address aside twice is
  -- an edit, not a second reservation.
  UNIQUE (vlan_id, address)
);
CREATE INDEX idx_ip_reservations_vlan ON ip_reservations (vlan_id, address);
CREATE INDEX idx_ip_reservations_item ON ip_reservations (item_id);

CREATE TABLE circuits (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients (id) ON DELETE CASCADE,
  -- The ISP; CIRCUIT_PROVIDER_MAX_LENGTH in shared/constants.ts.
  provider TEXT NOT NULL CHECK (length(provider) BETWEEN 1 AND 120),
  -- The provider's own reference for it; CIRCUIT_REFERENCE_MAX_LENGTH.
  reference TEXT NOT NULL DEFAULT '' CHECK (length(reference) <= 120),
  -- Bandwidth each way in Mbps; null until it is recorded.
  bandwidth_down_mbps REAL CHECK (bandwidth_down_mbps IS NULL OR bandwidth_down_mbps >= 0),
  bandwidth_up_mbps REAL CHECK (bandwidth_up_mbps IS NULL OR bandwidth_up_mbps >= 0),
  -- One of shared/constants.ts CIRCUIT_HANDOFFS, or '' until it is known.
  handoff TEXT NOT NULL DEFAULT '',
  -- Where it lands at each end; CIRCUIT_END_MAX_LENGTH.
  a_end TEXT NOT NULL DEFAULT '' CHECK (length(a_end) <= 200),
  z_end TEXT NOT NULL DEFAULT '' CHECK (length(z_end) <= 200),
  support_phone TEXT NOT NULL DEFAULT '',
  account_number TEXT NOT NULL DEFAULT '',
  -- Contract dates as ISO days, or '' when not recorded; the end feeds the
  -- expiring-records attention lists (worker/db/overview.ts).
  contract_start TEXT NOT NULL DEFAULT '' CHECK (contract_start = '' OR length(contract_start) = 10),
  contract_end TEXT NOT NULL DEFAULT '' CHECK (contract_end = '' OR length(contract_end) = 10),
  notes TEXT NOT NULL DEFAULT '' CHECK (length(notes) <= 2000),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_circuits_client ON circuits (client_id, provider);
CREATE INDEX idx_circuits_contract_end ON circuits (contract_end);

-- The DHCP range a gateway carried, kept on the device as a note so the words
-- survive whatever else happens (the same thing migration 0026 did with the
-- notes fields). The note says where the range now lives.
INSERT INTO notes (id, node_type, node_id, body, created_at)
SELECT
  lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2)
    || '-' || substr('89ab', abs(random()) % 4 + 1, 1) || substr(hex(randomblob(2)), 2)
    || '-' || hex(randomblob(6))),
  'item',
  i.id,
  'DHCP range as recorded on this device: ' || trim(json_extract(i.details, '$.dhcpRange'))
    || ' (it now belongs to the subnet, on the VLAN table)',
  '2026-09-15T00:00:00.000Z'
FROM items i
WHERE json_extract(i.details, '$.dhcpRange') IS NOT NULL
  AND trim(json_extract(i.details, '$.dhcpRange')) <> '';

-- Where the property has exactly one subnet that could be meant — one VLAN
-- with a subnet recorded and no range yet — the two ends are read off the
-- text ("10.0.10.100 - 10.0.10.200") and put on it. Anything else keeps only
-- the note above: guessing which of several subnets a range belongs to would
-- be inventing a fact.
UPDATE vlans
SET dhcp_start = trim(substr(
      (SELECT trim(json_extract(i.details, '$.dhcpRange')) FROM items i
       WHERE i.property_id = vlans.property_id
         AND json_extract(i.details, '$.dhcpRange') IS NOT NULL
         AND trim(json_extract(i.details, '$.dhcpRange')) <> ''
       LIMIT 1),
      1,
      instr(
        (SELECT trim(json_extract(i.details, '$.dhcpRange')) FROM items i
         WHERE i.property_id = vlans.property_id
           AND json_extract(i.details, '$.dhcpRange') IS NOT NULL
           AND trim(json_extract(i.details, '$.dhcpRange')) <> ''
         LIMIT 1),
        '-'
      ) - 1
    )),
    dhcp_end = trim(substr(
      (SELECT trim(json_extract(i.details, '$.dhcpRange')) FROM items i
       WHERE i.property_id = vlans.property_id
         AND json_extract(i.details, '$.dhcpRange') IS NOT NULL
         AND trim(json_extract(i.details, '$.dhcpRange')) <> ''
       LIMIT 1),
      instr(
        (SELECT trim(json_extract(i.details, '$.dhcpRange')) FROM items i
         WHERE i.property_id = vlans.property_id
           AND json_extract(i.details, '$.dhcpRange') IS NOT NULL
           AND trim(json_extract(i.details, '$.dhcpRange')) <> ''
         LIMIT 1),
        '-'
      ) + 1
    ))
WHERE vlans.property_id IS NOT NULL
  AND vlans.subnet <> ''
  AND vlans.dhcp_start = ''
  -- Exactly one VLAN of this property has a subnet, so there is no choice to make.
  AND (SELECT count(*) FROM vlans other
       WHERE other.property_id = vlans.property_id AND other.subnet <> '') = 1
  -- Exactly one device of this property recorded a range, and it reads as two ends.
  AND (SELECT count(*) FROM items i
       WHERE i.property_id = vlans.property_id
         AND json_extract(i.details, '$.dhcpRange') IS NOT NULL
         AND trim(json_extract(i.details, '$.dhcpRange')) <> '') = 1
  AND instr(
        (SELECT trim(json_extract(i.details, '$.dhcpRange')) FROM items i
         WHERE i.property_id = vlans.property_id
           AND json_extract(i.details, '$.dhcpRange') IS NOT NULL
           AND trim(json_extract(i.details, '$.dhcpRange')) <> ''
         LIMIT 1),
        '-'
      ) > 1;

-- The field is gone from the device: the subnet is where a range belongs.
UPDATE items
SET details = json_remove(details, '$.dhcpRange')
WHERE json_extract(details, '$.dhcpRange') IS NOT NULL;

UPDATE item_presets
SET details = json_remove(details, '$.dhcpRange')
WHERE json_extract(details, '$.dhcpRange') IS NOT NULL;
