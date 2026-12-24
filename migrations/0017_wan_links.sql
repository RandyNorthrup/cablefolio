-- SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Migration 0017: a router or firewall records its WAN links as a list
-- (label, ISP, address mode, WAN IP, gateway, VLAN tag, interface) instead
-- of one free-text "WAN" field, so a multi-WAN gateway and the 802.1Q tag
-- each link needs are recorded per link. What was typed in the old field
-- becomes the label of the first link; nothing is lost.

UPDATE items
SET details = json_set(
  json_remove(details, '$.wan'),
  '$.wans',
  json_array(
    json_object(
      'label', json_extract(details, '$.wan'),
      'isp', '',
      'mode', '',
      'ipAddress', '',
      'gateway', '',
      'vlan', '',
      'interfaceName', ''
    )
  )
)
WHERE type IN ('router', 'firewall')
  AND json_type(details, '$.wan') = 'text'
  AND json_extract(details, '$.wan') <> '';

UPDATE items
SET details = json_remove(details, '$.wan')
WHERE type IN ('router', 'firewall')
  AND json_type(details, '$.wan') IS NOT NULL;
