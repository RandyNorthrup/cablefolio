// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

// The export's facts about its columns that need no database: which exported
// tables name their organization in a column the file leaves out, and which
// columns of an account are its membership's. The export (worker/db/export.ts)
// builds its excluded columns from them, and the backup restore
// (worker/backup/restore.ts), which the restore script also runs under Node,
// files rows and memberships by them — one list for both, so a table that gains
// an organization is filed by the restore the moment the export leaves its
// column out.

/**
 * The column naming a row's organization (0107), which never leaves: the file
 * is one organization's, and a restore files every row under the organization
 * that loads it.
 */
export const ORGANIZATION_COLUMN = {
  organization_id:
    'The organization the row belongs to: the file is one organization’s, and a restore files the row under the organization that loads it.',
} as const;

/** The exported tables that name their organization in `organization_id` (0107). */
export const ORGANIZATION_TABLES = [
  'organization_naming',
  'organization_report_settings',
  'stock_places',
  'clients',
  'checklist_templates',
  'custom_types',
  'item_presets',
  'changes',
] as const;

/**
 * Columns nothing reads any more but the table cannot lose, by table, each with
 * the reason it never leaves: a constraint that only a rebuild would drop is
 * parked on one, so every row holds its own id there and a restore writes the
 * id back.
 */
export const RETIRED_COLUMNS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  custom_types: {
    retired_name:
      'Left behind by migration 0141 with the old installation-wide UNIQUE on it: it holds the row’s own id, which the file already has.',
  },
};

/**
 * Columns a row carries that its table does not hold, by table, each with
 * the reason: an account's field seat and reveal grant are its membership's
 * (0111), written beside the role, scope, and portal flag the membership also
 * gives it. A restore writes them back into the membership, never into
 * `users`.
 */
export const MEMBERSHIP_COLUMNS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  users: {
    field:
      'Whether the member is a capture-only field seat: the membership’s, so a restore makes them a field seat again and never a staff seat.',
    reveal_granted:
      'Whether a manager let this field seat reveal stored secrets: the membership’s, and only ever true on a field seat.',
  },
};

/**
 * The membership's columns of an account as the export writes them beside the
 * account's own: the role, scope, and portal flag in the columns `users` still
 * has (0106), and the field seat and its grant (MEMBERSHIP_COLUMNS). A restore
 * takes all five off the account and writes them into the membership it makes
 * in the organization it loads into.
 */
export const MEMBERSHIP_FIELDS_OF_USER: readonly string[] = [
  'role',
  'client_scope',
  'portal',
  ...Object.keys(MEMBERSHIP_COLUMNS['users'] ?? {}),
];
