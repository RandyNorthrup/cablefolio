// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import {
  type ChecklistTemplate,
  type ChecklistTemplateInput,
  type ChecklistTemplatePatch,
  type TemplateStep,
  templateStepSchema,
} from '../../shared/schemas/checklist.ts';
import { newId } from './ids.ts';
import { displayNameColumn, nextSortOrder, selectAll, selectOne, updateRow } from './sql.ts';
import { nowIso } from './time.ts';
import type { BuiltInTemplateKey } from '../../shared/checklists.ts';

// The account's checklist templates (migration 0094): the procedures a
// checklist starts from, each a name and an ordered list of steps with their
// rules, kept as one JSON column because a template is written and read whole.
// A template belongs to the account and to no client, like a stock place; a
// checklist copies its steps when it is made and never reads the template
// again, so changing or removing one leaves every list alone.

interface TemplateRow {
  id: string;
  key: string;
  name: string;
  steps: string;
  sort_order: number;
  user_id: string | null;
  username: string;
  display_name: string;
  created_at: string;
  updated_at: string;
}

const COLUMNS = 'id, key, name, steps, sort_order, user_id, username, created_at, updated_at';
/** What a read returns: the row, and its author's display name as it is now. */
const READ_COLUMNS = `${COLUMNS}, ${displayNameColumn('checklist_templates.user_id', 'display_name')}`;
const ORDER = 'ORDER BY sort_order, name COLLATE NOCASE, id';
const PATCH_COLUMNS = {
  name: 'name',
  steps: 'steps',
  userId: 'user_id',
  username: 'username',
} as const;

/** Who is writing a template: kept on the row as the one who last changed it. */
export interface TemplateAuthor {
  readonly userId: string;
  readonly username: string;
}

function toTemplate(row: TemplateRow): ChecklistTemplate {
  return {
    id: row.id,
    key: row.key,
    name: row.name,
    // The column is written only through the schema, so a row that does not
    // parse is a corrupted database, and saying so beats copying bad steps.
    steps: z.parse(z.array(templateStepSchema), JSON.parse(row.steps)),
    sortOrder: row.sort_order,
    userId: row.user_id,
    username: row.username,
    displayName: row.display_name,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** A step of a built-in procedure: the text, and any rule beyond a plain check. */
function step(text: string, rules: Partial<Omit<TemplateStep, 'text'>> = {}): TemplateStep {
  return {
    text,
    requiresPhoto: false,
    allowNa: false,
    answerKind: 'none',
    unit: '',
    hint: '',
    ...rules,
  };
}

/**
 * The three procedures every organization starts with, keyed by
 * BUILT_IN_TEMPLATE_KEYS: what migration 0094 seeded for the installation,
 * written out here so a new organization (a sign-up) gets the same three as its
 * own rows to rename, edit, or remove. The migration stays as it is (it is
 * history); a change to the procedures a new organization starts with is made
 * here.
 */
const BUILT_IN_TEMPLATES: readonly {
  readonly key: BuiltInTemplateKey;
  readonly name: string;
  readonly steps: readonly TemplateStep[];
}[] = [
  {
    key: 'commissioning',
    name: 'Commissioning',
    steps: [
      step('Label every run at both ends'),
      step('Test every run and record the result'),
      step('Photograph the rack front and rear', { requiresPhoto: true }),
      step('Record make, model, and serial for every device'),
      step('Record admin credentials for every managed device'),
      step('Give every device a static address or a DHCP reservation and record it'),
      step('Record every WAN link with its ISP and account'),
      step('Back up the gateway configuration and attach it'),
      step('Confirm every access point’s SSIDs and channels', { allowNa: true }),
      step('Hand over Wi-Fi and portal details to the client', { allowNa: true }),
    ],
  },
  {
    key: 'handover',
    name: 'Handover',
    steps: [
      step('Walk the client through the rack'),
      step('Confirm contact details and site access'),
      step('Confirm the report was sent'),
      step('Confirm warranty registrations', { allowNa: true }),
    ],
  },
  {
    key: 'annual_service',
    name: 'Annual service',
    steps: [
      step('Check UPS runtime and battery date', {
        allowNa: true,
        answerKind: 'number',
        unit: 'min',
        hint: 'The runtime the UPS reports at its present load',
      }),
      step('Check firmware on gateway, switches, and access points'),
      step('Check camera views and NVR retention', { allowNa: true }),
      step('Re-test spare runs', { allowNa: true }),
      step('Refresh photos of the rack', { requiresPhoto: true }),
      step('Review credentials'),
    ],
  },
];

/** The statements that give a new organization the built-in procedures, for the batch that makes it. */
export function builtInTemplateStatements(
  db: D1Database,
  organizationId: string,
  at: string,
): D1PreparedStatement[] {
  return BUILT_IN_TEMPLATES.map((template, index) =>
    db
      .prepare(
        `INSERT INTO checklist_templates (${COLUMNS}, organization_id) VALUES (?1, ?2, ?3, ?4, ?5, NULL, '', ?6, ?6, ?7)`,
      )
      .bind(
        newId(),
        template.key,
        template.name,
        JSON.stringify(template.steps),
        index,
        at,
        organizationId,
      ),
  );
}

/** Every template of the organization (0107), in the order the list and the picker show them. */
export async function listChecklistTemplates(
  db: D1Database,
  organizationId: string,
): Promise<ChecklistTemplate[]> {
  const rows = await selectAll<TemplateRow>(
    db
      .prepare(
        `SELECT ${READ_COLUMNS} FROM checklist_templates WHERE organization_id = ?1 ${ORDER}`,
      )
      .bind(organizationId),
  );
  return rows.map((row) => toTemplate(row));
}

/** One of the organization's templates; null for another organization's, as for one that is not there. */
export async function getChecklistTemplate(
  db: D1Database,
  organizationId: string,
  id: string,
): Promise<ChecklistTemplate | null> {
  const row = await selectOne<TemplateRow>(
    db
      .prepare(
        `SELECT ${READ_COLUMNS} FROM checklist_templates WHERE id = ?1 AND organization_id = ?2`,
      )
      .bind(id, organizationId),
  );
  return row === null ? null : toTemplate(row);
}

/** Whether a template holds this id in any organization: a replayed create must not take another's id. */
export async function checklistTemplateIdTaken(db: D1Database, id: string): Promise<boolean> {
  return (
    (await selectOne(db.prepare('SELECT 1 FROM checklist_templates WHERE id = ?1').bind(id))) !==
    null
  );
}

/** One of the organization's seeded templates by its old key; how a create from an older app names one. */
export async function getChecklistTemplateByKey(
  db: D1Database,
  organizationId: string,
  key: string,
): Promise<ChecklistTemplate | null> {
  const row = await selectOne<TemplateRow>(
    db
      .prepare(
        `SELECT ${READ_COLUMNS} FROM checklist_templates WHERE key = ?1 AND key <> '' AND organization_id = ?2`,
      )
      .bind(key, organizationId),
  );
  return row === null ? null : toTemplate(row);
}

/** Whether another of the organization's templates already answers to this name, case aside. */
export async function templateNameTaken(
  db: D1Database,
  organizationId: string,
  name: string,
  except: string | null = null,
): Promise<boolean> {
  const templates = await listChecklistTemplates(db, organizationId);
  const wanted = name.toLowerCase();
  return templates.some(
    (template) => template.id !== except && template.name.toLowerCase() === wanted,
  );
}

/** `id` is the row's id; a replayed create passes the one the client already used. */
export async function createChecklistTemplate(
  db: D1Database,
  organizationId: string,
  input: ChecklistTemplateInput,
  author: TemplateAuthor,
  id: string = newId(),
): Promise<ChecklistTemplate> {
  const now = nowIso();
  const sortOrder = await nextSortOrder(
    db,
    'checklist_templates',
    'organization_id',
    organizationId,
  );
  await db
    .prepare(
      `INSERT INTO checklist_templates (${COLUMNS}, organization_id) VALUES (?1, '', ?2, ?3, ?4, ?5, ?6, ?7, ?7, ?8)`,
    )
    .bind(
      id,
      input.name,
      JSON.stringify(input.steps),
      sortOrder,
      author.userId,
      author.username,
      now,
      organizationId,
    )
    .run();
  const created = await getChecklistTemplate(db, organizationId, id);
  if (created === null) {
    throw new Error(`Checklist template ${id} vanished after insert`);
  }
  return created;
}

/**
 * Apply a patch to one of the organization's templates; null when it has no
 * such template, or no row matched, which `ifMatch` makes mean "stale".
 */
export async function updateChecklistTemplate(
  db: D1Database,
  organizationId: string,
  id: string,
  patch: ChecklistTemplatePatch,
  author: TemplateAuthor,
  ifMatch: string | null = null,
): Promise<ChecklistTemplate | null> {
  if ((await getChecklistTemplate(db, organizationId, id)) === null) {
    return null;
  }
  const stored = {
    name: patch.name,
    steps: patch.steps === undefined ? undefined : JSON.stringify(patch.steps),
    userId: author.userId,
    username: author.username,
  };
  return (await updateRow(db, 'checklist_templates', id, stored, PATCH_COLUMNS, ifMatch))
    ? await getChecklistTemplate(db, organizationId, id)
    : null;
}

/** Remove one of the organization's templates; the row as it was, or null when it had none. */
export async function deleteChecklistTemplate(
  db: D1Database,
  organizationId: string,
  id: string,
): Promise<ChecklistTemplate | null> {
  const template = await getChecklistTemplate(db, organizationId, id);
  if (template === null) {
    return null;
  }
  await db
    .prepare('DELETE FROM checklist_templates WHERE id = ?1 AND organization_id = ?2')
    .bind(id, organizationId)
    .run();
  return template;
}
