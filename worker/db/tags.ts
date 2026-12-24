// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { tagColorSchema, type Tag, type TagInput } from '../../shared/schemas/tag.ts';
import { newId } from './ids.ts';
import { selectAll, selectOne } from './sql.ts';
import { nowIso } from './time.ts';
import type { NodeType } from '../../shared/schemas/common.ts';

interface TagRow {
  id: string;
  name: string;
  color: string;
  created_at: string;
  updated_at: string;
}
const COLUMNS = 't.id, t.name, t.color, t.created_at, t.updated_at';
function tag(row: TagRow): Tag {
  return {
    id: row.id,
    name: row.name,
    color: z.parse(tagColorSchema, row.color),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function listNodeTags(db: D1Database, type: NodeType, id: string): Promise<Tag[]> {
  const rows = await selectAll<TagRow>(
    db
      .prepare(
        `SELECT ${COLUMNS} FROM tags t JOIN node_tags n ON n.tag_id = t.id WHERE n.node_type = ?1 AND n.node_id = ?2 ORDER BY t.name COLLATE NOCASE, t.id`,
      )
      .bind(type, id),
  );
  return rows.map((row) => tag(row));
}

/** Upsert the label and membership atomically; reusing a label keeps its declared color. */
export async function addNodeTag(
  db: D1Database,
  clientId: string,
  type: NodeType,
  id: string,
  input: TagInput,
): Promise<Tag> {
  const now = nowIso();
  await db.batch([
    db
      .prepare(
        'INSERT INTO tags (id, client_id, name, color, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?5) ON CONFLICT (client_id, name COLLATE NOCASE) DO NOTHING',
      )
      .bind(newId(), clientId, input.name, input.color, now),
    db
      .prepare(
        'INSERT INTO node_tags (id, tag_id, node_type, node_id, created_at) SELECT ?1, id, ?2, ?3, ?4 FROM tags WHERE client_id = ?5 AND name = ?6 COLLATE NOCASE ON CONFLICT (tag_id, node_type, node_id) DO NOTHING',
      )
      .bind(newId(), type, id, now, clientId, input.name),
  ]);
  const row = await selectOne<TagRow>(
    db
      .prepare(`SELECT ${COLUMNS} FROM tags t WHERE client_id = ?1 AND name = ?2 COLLATE NOCASE`)
      .bind(clientId, input.name),
  );
  if (row === null) throw new Error('Tag insertion returned no tag');
  return tag(row);
}

export async function changeTagColor(
  db: D1Database,
  clientId: string,
  id: string,
  color: Tag['color'],
): Promise<boolean> {
  const result = await db
    .prepare('UPDATE tags SET color = ?1, updated_at = ?2 WHERE id = ?3 AND client_id = ?4')
    .bind(color, nowIso(), id, clientId)
    .run();
  return result.meta.changes > 0;
}

export async function removeNodeTag(
  db: D1Database,
  type: NodeType,
  id: string,
  tagId: string,
): Promise<boolean> {
  const result = await db
    .prepare('DELETE FROM node_tags WHERE node_type = ?1 AND node_id = ?2 AND tag_id = ?3')
    .bind(type, id, tagId)
    .run();
  return result.meta.changes > 0;
}
