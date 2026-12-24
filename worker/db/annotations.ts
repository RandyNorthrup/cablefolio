// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import {
  nodeAnnotationSchema,
  type LocationCard,
  type NodeAnnotation,
} from '../../shared/schemas/annotations.ts';
import { selectAll } from './sql.ts';
import type { EstateScope } from './scope.ts';

/**
 * Only nodes with annotations are needed by lists; ownership is narrowed before
 * metadata is read: to the organization, and to one client when the scope names
 * one.
 */
export async function annotationIndex(
  db: D1Database,
  scope: EstateScope,
): Promise<NodeAnnotation[]> {
  const rows = await selectAll<{
    type: string;
    id: string;
    tags: string;
    person_kind: string | null;
    person_id: string | null;
    person_name: string | null;
  }>(
    db
      .prepare(
        `
    WITH nodes AS (SELECT node_type, node_id FROM node_tags UNION SELECT node_type, node_id FROM responsibilities)
    SELECT n.node_type AS type, n.node_id AS id,
      json_group_array(json_object('id', t.id, 'name', t.name, 'color', t.color, 'createdAt', t.created_at, 'updatedAt', t.updated_at)) FILTER (WHERE t.id IS NOT NULL) AS tags,
      CASE WHEN a.contact_id IS NOT NULL THEN 'contact' WHEN a.user_id IS NOT NULL THEN 'account' END AS person_kind,
      coalesce(a.contact_id, a.user_id) AS person_id, coalesce(ct.name, nullif(u.display_name, ''), u.username) AS person_name
    FROM nodes n
    LEFT JOIN clients c ON n.node_type = 'client' AND c.id = n.node_id
    LEFT JOIN rooms r ON n.node_type = 'room' AND r.id = n.node_id
    LEFT JOIN racks k ON n.node_type = 'rack' AND k.id = n.node_id
    LEFT JOIN rooms kr ON kr.id = k.room_id
    LEFT JOIN items i ON n.node_type = 'item' AND i.id = n.node_id
    LEFT JOIN cable_drops d ON n.node_type = 'drop' AND d.id = n.node_id
    LEFT JOIN properties p ON p.id = CASE n.node_type WHEN 'property' THEN n.node_id WHEN 'room' THEN r.property_id WHEN 'rack' THEN kr.property_id WHEN 'item' THEN i.property_id WHEN 'drop' THEN d.property_id END
    LEFT JOIN node_tags nt ON nt.node_type = n.node_type AND nt.node_id = n.node_id
    LEFT JOIN tags t ON t.id = nt.tag_id
    LEFT JOIN responsibilities a ON a.node_type = n.node_type AND a.node_id = n.node_id
    LEFT JOIN contacts ct ON ct.id = a.contact_id
    LEFT JOIN users u ON u.id = a.user_id
    WHERE coalesce(c.id, p.client_id) IN (SELECT id FROM clients WHERE organization_id = ?2)
      AND (?1 IS NULL OR coalesce(c.id, p.client_id) = ?1)
    GROUP BY n.node_type, n.node_id ORDER BY n.node_type, n.node_id`,
      )
      .bind(scope.clientId, scope.organizationId),
  );
  return rows.map((row) => {
    const tags: unknown = JSON.parse(row.tags);
    return z.parse(nodeAnnotationSchema, {
      type: row.type,
      id: row.id,
      tags,
      responsible:
        row.person_id === null
          ? null
          : { kind: row.person_kind, id: row.person_id, name: row.person_name },
    });
  });
}

interface CardRow {
  type: 'client' | 'property';
  id: string;
  name: string;
  address: string;
  floors: number;
  rooms: number;
  devices: number;
  notes: number;
}

/**
 * All descendants count, including nested rooms and unplaced inventory; notes
 * count on the location itself. The organization's locations, and one client's
 * when the scope names one.
 */
export async function locationCards(db: D1Database, scope: EstateScope): Promise<LocationCard[]> {
  const rows = await selectAll<CardRow>(
    db
      .prepare(
        `
    WITH sites AS (
      SELECT p.id, p.client_id, p.name,
        trim(p.address_line1
          || CASE WHEN p.address_line2 = '' THEN '' ELSE ', ' || p.address_line2 END
          || CASE WHEN p.city = '' THEN '' ELSE ', ' || p.city END
          || CASE WHEN p.region = '' AND p.postal_code = '' THEN '' ELSE ', ' || trim(p.region || ' ' || p.postal_code) END, ', ') AS address,
        (SELECT count(*) FROM floors f WHERE f.property_id = p.id) AS floors,
        (SELECT count(*) FROM rooms r WHERE r.property_id = p.id) AS rooms,
        (SELECT count(*) FROM items i WHERE i.property_id = p.id) AS devices
      FROM properties p
      WHERE p.client_id IN (SELECT id FROM clients WHERE organization_id = ?2)
        AND (?1 IS NULL OR p.client_id = ?1)
    )
    SELECT 'property' AS type, s.id, s.name, s.address, s.floors, s.rooms, s.devices,
      EXISTS (SELECT 1 FROM notes n WHERE n.node_type = 'property' AND n.node_id = s.id) AS notes FROM sites s
    UNION ALL
    SELECT 'client', c.id, c.name,
      coalesce((SELECT group_concat(address, '; ') FROM sites WHERE client_id = c.id AND address <> ''), ''),
      coalesce((SELECT sum(floors) FROM sites WHERE client_id = c.id), 0),
      coalesce((SELECT sum(rooms) FROM sites WHERE client_id = c.id), 0),
      coalesce((SELECT sum(devices) FROM sites WHERE client_id = c.id), 0),
      EXISTS (SELECT 1 FROM notes n WHERE n.node_type = 'client' AND n.node_id = c.id)
    FROM clients c WHERE c.organization_id = ?2 AND (?1 IS NULL OR c.id = ?1)
    ORDER BY name COLLATE NOCASE, id`,
      )
      .bind(scope.clientId, scope.organizationId),
  );
  return rows.map((row) => ({
    type: row.type,
    id: row.id,
    name: row.name,
    address: row.address,
    floors: row.floors,
    rooms: row.rooms,
    devices: row.devices,
    hasNotes: row.notes === 1,
  }));
}
