// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { newId } from './ids.ts';
import { selectAll, selectOne } from './sql.ts';
import { nowIso } from './time.ts';
import type {
  StackMember,
  SwitchStack,
  SwitchStackInput,
} from '../../shared/schemas/switch-stack.ts';

// Switch stacks (migration 0100), scoped to a client. A stack's members are
// rows of their own, so each cascades away with its switch; a save writes the
// stack and replaces its members in one batch, so no reader ever sees a stack
// half-written.

interface StackRow {
  id: string;
  client_id: string;
  name: string;
  created_at: string;
  updated_at: string;
}

interface MemberRow {
  stack_id: string;
  item_id: string;
  position: number;
  is_master: number;
}

const COLUMNS = 'id, client_id, name, created_at, updated_at';
const MEMBER_COLUMNS = 'stack_id, item_id, position, is_master';

function toMember(row: MemberRow): StackMember {
  return { itemId: row.item_id, position: row.position, master: row.is_master === 1 };
}

function toStack(row: StackRow, members: readonly MemberRow[]): SwitchStack {
  return {
    id: row.id,
    clientId: row.client_id,
    name: row.name,
    members: members
      .filter((member) => member.stack_id === row.id)
      .map((member) => toMember(member))
      .toSorted((a, b) => a.position - b.position),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function listStacksByClient(db: D1Database, clientId: string): Promise<SwitchStack[]> {
  const [stacks, members] = await Promise.all([
    selectAll<StackRow>(
      db
        .prepare(
          `SELECT ${COLUMNS} FROM switch_stacks WHERE client_id = ?1 ORDER BY name COLLATE NOCASE, id`,
        )
        .bind(clientId),
    ),
    selectAll<MemberRow>(
      db
        .prepare(
          `SELECT ${MEMBER_COLUMNS} FROM switch_stack_members
           WHERE stack_id IN (SELECT id FROM switch_stacks WHERE client_id = ?1)`,
        )
        .bind(clientId),
    ),
  ]);
  return stacks.map((row) => toStack(row, members));
}

export async function getStack(db: D1Database, id: string): Promise<SwitchStack | null> {
  const row = await selectOne<StackRow>(
    db.prepare(`SELECT ${COLUMNS} FROM switch_stacks WHERE id = ?1`).bind(id),
  );
  if (row === null) {
    return null;
  }
  const members = await selectAll<MemberRow>(
    db.prepare(`SELECT ${MEMBER_COLUMNS} FROM switch_stack_members WHERE stack_id = ?1`).bind(id),
  );
  return toStack(row, members);
}

function memberInserts(
  db: D1Database,
  stackId: string,
  input: SwitchStackInput,
): D1PreparedStatement[] {
  return input.members.map((member) =>
    db
      .prepare(
        `INSERT INTO switch_stack_members (stack_id, item_id, position, is_master)
         VALUES (?1, ?2, ?3, ?4)`,
      )
      .bind(stackId, member.itemId, member.position, member.master ? 1 : 0),
  );
}

/** `id` is the row's id; a replayed create passes the one the client already used. */
export async function createStack(
  db: D1Database,
  clientId: string,
  input: SwitchStackInput,
  id: string = newId(),
): Promise<SwitchStack> {
  const now = nowIso();
  await db.batch([
    db
      .prepare(
        `INSERT INTO switch_stacks (id, client_id, name, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?4)`,
      )
      .bind(id, clientId, input.name, now),
    ...memberInserts(db, id, input),
  ]);
  const stack = await getStack(db, id);
  if (stack === null) {
    throw new Error('A stack just written could not be read back');
  }
  return stack;
}

/** Rename a stack and replace its members; null when no stack has the id. */
export async function replaceStack(
  db: D1Database,
  id: string,
  input: SwitchStackInput,
): Promise<SwitchStack | null> {
  const now = nowIso();
  const [updated] = await db.batch([
    db
      .prepare('UPDATE switch_stacks SET name = ?2, updated_at = ?3 WHERE id = ?1')
      .bind(id, input.name, now),
    db.prepare('DELETE FROM switch_stack_members WHERE stack_id = ?1').bind(id),
    ...memberInserts(db, id, input),
  ]);
  return (updated?.meta.changes ?? 0) > 0 ? await getStack(db, id) : null;
}

export async function deleteStack(db: D1Database, id: string): Promise<boolean> {
  const result = await db.prepare('DELETE FROM switch_stacks WHERE id = ?1').bind(id).run();
  return result.meta.changes > 0;
}
