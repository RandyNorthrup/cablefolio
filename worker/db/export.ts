// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  EXPORT_FORMAT_VERSION,
  IDEMPOTENCY_TTL_HOURS,
  RECYCLE_BIN_RETENTION_DAYS,
} from '../../shared/constants.ts';
import { ORGANIZATION_COLUMN, ORGANIZATION_TABLES, RETIRED_COLUMNS } from './export-columns.ts';
import { type EstateScope, type Prepare, scopedPrepare } from './scope.ts';
import { nowIso } from './time.ts';

// The full-data export behind GET /api/export: every table the map is made
// of, read in one D1 batch (a single transaction, so the file is one
// consistent snapshot) with an explicit column list per table. JSON columns
// are decoded so the file is plain JSON rather than JSON text inside JSON
// strings, column names are camel-cased to match the API, and every table
// is ordered by creation then id (a table with no id, by its key columns)
// so two exports of the same data are byte-identical apart from `exportedAt`.
//
// Every table of the schema is either here or in EXCLUDED_TABLES below with
// the reason it never leaves, and every column of an exported table is
// either in its allowlist or in EXCLUDED_COLUMNS: test/export.test.ts reads
// the migrated schema itself and fails on a table or column that is in
// neither, so a table added later is decided on rather than forgotten. In
// short, what never leaves is the sign-in and security machinery (sessions,
// reset tokens, sign-in attempts, second factors, API tokens, the audit
// log, the replay records), every sealed value (device credentials, access
// codes, vault entries, webhook secrets, and the recycle bin's copies of
// them) and the credential exchange around them (one-time links and
// credential requests), and live bearer grants (share links, webhook
// URLs); and of the accounts, the password hash and the session epoch,
// which the allowlist never even reads. Photos, attachments, signatures,
// pictures, and the report logo are metadata with their object keys; the
// bytes stay in R2.
//
// An export is one organization's, read through worker/db/scope.ts: every table
// here has a same-named CTE there that keeps the organization's rows, and for a
// limited account its client's of them, or the organization's own tables (the
// settings, the stock places, the templates, the device library) whole. The
// organization itself and its memberships stay out, and so does the column
// naming the organization on each row: the file is one organization's, and a
// restore files every row under the organization that loads it.

export type ExportRow = Readonly<Record<string, unknown>>;

export type ExportTableName =
  | 'organization_naming'
  | 'organization_report_settings'
  | 'stock_places'
  | 'clients'
  | 'properties'
  | 'rooms'
  | 'racks'
  | 'rack_reservations'
  | 'items'
  | 'switch_stacks'
  | 'switch_stack_members'
  | 'port_groups'
  | 'cable_drops'
  | 'cable_readings'
  | 'pathways'
  | 'pathway_runs'
  | 'connections'
  | 'power_feeds'
  | 'photos'
  | 'attachments'
  | 'plan_pins'
  | 'floors'
  | 'plan_shapes'
  | 'notes'
  | 'checklist_templates'
  | 'checklists'
  | 'checklist_items'
  | 'work_orders'
  | 'work_order_lines'
  | 'signoffs'
  | 'service_requests'
  | 'contacts'
  | 'articles'
  | 'article_reviews'
  | 'custom_types'
  | 'records'
  | 'item_service_entries'
  | 'item_presets'
  | 'vlans'
  | 'ip_reservations'
  | 'wlans'
  | 'dante_routes'
  | 'circuits'
  | 'topology_views'
  | 'users'
  | 'changes'
  | 'tags'
  | 'node_tags'
  | 'relationships'
  | 'responsibilities';

export type ExportTables = Readonly<Record<ExportTableName, readonly ExportRow[]>>;

export interface ExportBody {
  readonly format: typeof EXPORT_FORMAT_VERSION;
  readonly exportedAt: string;
  readonly app: string;
  readonly tables: ExportTables;
}

/**
 * The tables that never leave, each with the reason. The export test holds
 * the migrated schema to this list plus the exported tables.
 */
export const EXCLUDED_TABLES: Readonly<Record<string, string>> = {
  organizations:
    'The organization the file is of: a restore loads the rows into the organization that imports them, under its own name.',
  organization_keys:
    'Each organization’s wrapped data encryption key; encryption keys never leave.',
  support_grants:
    'Time-limited operator support access grants; deployment access grants never leave, and who granted or used them is in the audit log.',
  service_notices:
    'The operator’s mail to every organization on this deployment: what it said, when, and to how many. It records the service, not any organization’s map.',
  service_notice_deliveries:
    'Whose turn it is to get a service notice, and who has had it: a restored copy must not mail anyone again.',
  memberships:
    'Who belongs to the organization: each member is in `users` with the role, scope, and portal flag of their membership, and a restore adds people to the organization it loads into.',
  sessions:
    'Sign-in sessions: a session id is a bearer credential, and a restored map signs everyone in afresh.',
  password_resets: 'Password-reset token hashes, live for an hour; a hash never leaves.',
  user_emails:
    'The address each account signs in with and whether it is confirmed: a person’s sign-in, not the map; the address itself is in `users`, and a restore confirms addresses afresh.',
  email_verifications:
    'Links that prove a mailbox, held as token hashes and live for an hour; a hash never leaves, and a pending sign-up carries a password hash.',
  user_identities:
    'The Google and Microsoft sign-ins linked to each account: a person’s way in, linked again after a move.',
  oidc_used_states:
    'Hashes of provider sign-ins already completed, kept ten minutes to refuse a replay; it guards this deployment, not the map.',
  invitations:
    'Open invitations, held as token hashes: a hash never leaves, and a restored invitation would open no link that works; who invited whom is in the audit log.',
  login_attempts:
    'The sign-in and share-link throttle’s record of attempts by address; it guards this deployment, not the map.',
  user_mfa: 'Each account’s sealed authenticator secret; a sealed value never leaves.',
  mfa_recovery_codes: 'Sealed one-time recovery codes; a sealed value never leaves.',
  api_tokens:
    'API token hashes and their visible prefixes; a restore mints new tokens rather than reviving these.',
  item_credentials: 'Sealed device credentials; re-entered, not restored, after a move.',
  property_access: 'Sealed alarm, gate, and lockbox codes; re-entered, not restored, after a move.',
  client_credentials: 'Sealed client vault entries; re-entered, not restored, after a move.',
  webhooks:
    'Each receiver’s URL, which for a chat webhook is itself the credential, and its sealed signing secret; receivers are registered again after a move.',
  webhook_deliveries:
    'The outbound queue of webhook events: copies of history rows the file already carries in `changes`, kept for retries.',
  share_links:
    'Live bearer grants to a property’s read-only view, held as token hashes: a hash never leaves, a row without it restores no link that works, and who shared and revoked what is in the audit log.',
  guest_passes:
    'Time-limited guest contributor passes to one property, held as token hashes: a hash never leaves, a row without it restores no working pass, and every pass creation, revocation, and guest contribution is recorded in `changes` and the audit log.',
  property_snapshots:
    'Immutable point-in-time sealed ZIP archives for auditors and cyber-insurers: each archive holds its own SHA-256-verified R2 download route (GET /api/snapshots/:id/download.zip) and attestation certificate, and object keys never leave the Worker.',
  secret_links:
    'One-time links to a stored login, held as token hashes: a hash never leaves, the login each points at is a sealed value that never leaves either, and who sent and revoked what is in the audit log.',
  credential_requests:
    'Requests for a login from a client’s portal account: each answer is a sealed vault entry, which never leaves, so a restored request would point at nothing; every ask, answer, and decision is in the audit log.',
  stripe_events:
    'The Stripe events already answered, kept so a delivery Stripe repeats is not applied twice: they guard this deployment’s billing, not the map, and the subscription itself is Stripe’s.',
  audit_events:
    'The security log of sign-ins, reveals, and account changes, with addresses and browsers: it records this deployment rather than the map, and has its own download (GET /api/audit/export.csv).',
  idempotency_keys: `Write replies kept for ${String(IDEMPOTENCY_TTL_HOURS)} hours so a queued offline write is applied once; transient.`,
  recycle_bin: `Deleted records waiting their retention (${String(RECYCLE_BIN_RETENTION_DAYS)} days, longer on a tier that keeps them longer) to be restored or purged; the file is the live map.`,
  recycle_bin_rows:
    'Verbatim copies of deleted rows, sealed credentials and access codes among them; a sealed value never leaves.',
  backup_destinations:
    'Where this deployment sends its backups, with each bucket’s sealed secret and the sealed passphrase: a sealed value never leaves, and a restored copy must not start writing into the original’s bucket.',
  backup_runs:
    'The history of this deployment’s backups, naming objects in its own buckets; it records the deployment, not the map.',
  digest_subscriptions:
    'Who asked this deployment for the emailed expiry digest, and where to link it: each person opts in again on a restored copy, so a restore never starts mailing anyone unasked.',
  import_batches:
    'The import review queue’s batches: a migration’s working state. What each import made is in the tables above and every decision is in `changes` and the audit log.',
  import_rows:
    'The import review queue’s rows: a migration’s working state, whose proposed changes to vault entries hold sealed values, and a sealed value never leaves.',
};

/** Columns of exported tables that never leave, by table, each with the reason. */
export const EXCLUDED_COLUMNS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  ...Object.fromEntries(
    ORGANIZATION_TABLES.map((table) => [
      table,
      { ...ORGANIZATION_COLUMN, ...RETIRED_COLUMNS[table] },
    ]),
  ),
  users: {
    password_hash: 'The password hash; a hash never leaves.',
    session_epoch:
      'The counter that signs every session of the account out; a restored account starts afresh.',
  },
};

interface TableSpec {
  readonly table: ExportTableName;
  readonly columns: readonly string[];
  /** Columns holding JSON text, decoded into the row. */
  readonly json: readonly string[];
  /** The sort: creation then id, or a table's key columns when it has no id. */
  readonly orderBy: readonly string[];
}

/** Creation, then id: the order of every table that has both. */
const BY_CREATION = ['created_at', 'id'];

/** Each table's allowlist of columns; emptyTables() fixes the order they appear in the file. */
const TABLES: readonly TableSpec[] = [
  {
    // The organization's naming scheme (migrations 0051, 0107): one row.
    table: 'organization_naming',
    columns: ['separator', 'pad', 'enforced', 'prefixes', 'created_at', 'updated_at'],
    json: ['prefixes'],
    orderBy: ['created_at'],
  },
  {
    // The report branding and section defaults (migrations 0064, 0107): the
    // organization's one row. The logo is its object key, like a photo's.
    table: 'organization_report_settings',
    columns: [
      'company',
      'cover',
      'footer',
      'logo_key',
      'logo_updated_at',
      'sections',
      'created_at',
      'updated_at',
    ],
    json: ['sections'],
    orderBy: ['created_at'],
  },
  {
    // The account's stock places: before the clients, because
    // `items.stock_place_id` points at them and a restore reads the file in
    // order. They belong to no client, so a limited account's bundle carries
    // them whole (worker/db/scope.ts says why).
    table: 'stock_places',
    columns: ['id', 'name', 'kind', 'notes', 'sort_order', 'created_at', 'updated_at'],
    json: [],
    orderBy: BY_CREATION,
  },
  {
    table: 'tags',
    columns: ['id', 'client_id', 'name', 'color', 'created_at', 'updated_at'],
    json: [],
    orderBy: BY_CREATION,
  },
  {
    table: 'node_tags',
    columns: ['id', 'tag_id', 'node_type', 'node_id', 'created_at'],
    json: [],
    orderBy: BY_CREATION,
  },
  {
    table: 'relationships',
    columns: [
      'id',
      'kind',
      'from_node_type',
      'from_node_id',
      'to_node_type',
      'to_node_id',
      'note',
      'created_at',
      'updated_at',
    ],
    json: [],
    orderBy: BY_CREATION,
  },
  {
    table: 'responsibilities',
    columns: ['id', 'node_type', 'node_id', 'contact_id', 'user_id', 'created_at', 'updated_at'],
    json: [],
    orderBy: BY_CREATION,
  },
  {
    table: 'clients',
    // `sample` marks the sample client a new account looks around in (migration
    // 0123).
    columns: [
      'id',
      'identifier',
      'name',
      'created_at',
      'updated_at',
      'archived_at',
      'archived_by',
      'sample',
    ],
    json: [],
    orderBy: BY_CREATION,
  },
  {
    table: 'properties',
    columns: [
      'id',
      'identifier',
      'client_id',
      'name',
      // Business or residential (migration 0023).
      'kind',
      'address_line1',
      'address_line2',
      'city',
      'region',
      'postal_code',
      'latitude',
      'longitude',
      'placed_at',
      'parking',
      'entry',
      'hours',
      'sort_order',
      'created_at',
      'updated_at',
      'audit_started_at',
      'audit_started_by',
      'audited_at',
      'archived_at',
      'archived_by',
    ],
    json: [],
    orderBy: BY_CREATION,
  },
  {
    table: 'rooms',
    columns: [
      'id',
      'identifier',
      'property_id',
      'parent_room_id',
      'name',
      'space_type',
      // The floor the room sits on beside the free-text label it carried before
      // floors were a level; both travel, so a restored export reads the same
      // way the app does.
      'floor_id',
      'floor',
      'sort_order',
      'created_at',
      'updated_at',
      'verified_at',
      'verified_by',
    ],
    json: [],
    orderBy: BY_CREATION,
  },
  {
    table: 'racks',
    columns: [
      'id',
      'identifier',
      'room_id',
      'name',
      'depth',
      'mount_type',
      // The rack's kind and its role in the room (migration 0046).
      'kind',
      'role',
      'units',
      'numbering',
      'sort_order',
      'created_at',
      'updated_at',
      'verified_at',
      'verified_by',
    ],
    json: [],
    orderBy: BY_CREATION,
  },
  {
    // Units held on a rack for something not yet fitted (migration 0046).
    table: 'rack_reservations',
    columns: [
      'id',
      'rack_id',
      'start_unit',
      'end_unit',
      'label',
      'owner',
      'sort_order',
      'created_at',
      'updated_at',
    ],
    json: [],
    orderBy: BY_CREATION,
  },
  {
    table: 'items',
    columns: [
      'id',
      'identifier',
      'property_id',
      'room_id',
      'rack_id',
      'parent_item_id',
      // The device a port module's ports belong to, and the port it fills
      // (migration 0048).
      'port_parent_item_id',
      'port_parent_port',
      'type',
      'name',
      'make',
      'model',
      'serial',
      'ip_address',
      'mac_address',
      // Every MAC beyond the main one (migration 0093).
      'extra_macs',
      'firmware',
      'location_note',
      'status',
      'purchased_on',
      'installed_on',
      'warranty_ends',
      'support_ends',
      'supplier',
      'order_ref',
      'operation_start',
      'decommissioned_on',
      'cost_cents',
      'po_number',
      'supplier_contact_id',
      // The stock place the device is waiting in (migration 0085).
      'stock_place_id',
      'details',
      'extras',
      'units',
      // Which face of the rack the device is mounted on, and whether it
      // fills the rack's depth (migration 0041).
      'face',
      'full_depth',
      'sort_order',
      'created_at',
      'updated_at',
      'verified_at',
      'verified_by',
    ],
    json: ['details', 'extras', 'extra_macs'],
    orderBy: BY_CREATION,
  },
  {
    // Switch stacks (migration 0100): the stack belongs to a client; each
    // member row names a switch, its position, and the master.
    table: 'switch_stacks',
    columns: ['id', 'client_id', 'name', 'created_at', 'updated_at'],
    json: [],
    orderBy: BY_CREATION,
  },
  {
    // A member has no id and no creation time: its key is the stack and the
    // position it holds there, which the stack's members are read in.
    table: 'switch_stack_members',
    columns: ['stack_id', 'item_id', 'position', 'is_master'],
    json: [],
    orderBy: ['stack_id', 'position'],
  },
  {
    // A device's LAGs and port mirrors (migration 0048).
    table: 'port_groups',
    columns: [
      'id',
      'client_id',
      'item_id',
      'kind',
      'label',
      'member_ports',
      'monitor_port',
      'notes',
      'sort_order',
      'created_at',
      'updated_at',
    ],
    json: ['member_ports'],
    orderBy: BY_CREATION,
  },
  {
    table: 'cable_drops',
    columns: [
      'id',
      'identifier',
      'room_id',
      'property_id',
      'cable_id',
      'label',
      'length_value',
      'length_unit',
      'cable_type',
      'termination_type',
      'from_location_text',
      'from_node_type',
      'from_node_id',
      'from_port',
      'to_node_type',
      'to_node_id',
      'to_port',
      'color',
      'status',
      'tested_on',
      'test_result',
      'measured_length',
      'sort_order',
      'created_at',
      'updated_at',
      'verified_at',
      'verified_by',
    ],
    json: [],
    orderBy: BY_CREATION,
  },
  {
    // Every tester reading of a run, typed or imported from a tester's file
    // with the tester's own clock time (migration 0101).
    table: 'cable_readings',
    columns: [
      'id',
      'drop_id',
      'tested_on',
      'tested_at',
      'result',
      'wiremap',
      'length_value',
      'length_unit',
      'next_db',
      'attenuation_db',
      'tester',
      'calibrated_on',
      'notes',
      'created_at',
    ],
    json: [],
    orderBy: BY_CREATION,
  },
  {
    // Conduits, trays, and sleeves of a property, and the runs each carries; a
    // carried run has no id, so its key orders it.
    table: 'pathways',
    columns: [
      'id',
      'property_id',
      'name',
      'kind',
      'capacity',
      'trade_size',
      'notes',
      'sort_order',
      'created_at',
      'updated_at',
    ],
    json: [],
    orderBy: BY_CREATION,
  },
  {
    table: 'pathway_runs',
    columns: ['pathway_id', 'drop_id', 'created_at'],
    json: [],
    orderBy: ['created_at', 'pathway_id', 'drop_id'],
  },
  {
    table: 'connections',
    columns: [
      'id',
      'client_id',
      'a_item_id',
      'a_port',
      // The breakout position on each end (migration 0049).
      'a_position',
      'b_item_id',
      'b_port',
      'b_position',
      'medium',
      'fiber_mode',
      'termination',
      'drop_id',
      // A link's own label, status, cable, and test (migration 0080).
      'label',
      'link_status',
      'cable_type',
      'color',
      'length_value',
      'length_unit',
      'tested_on',
      'test_result',
      'notes',
      'created_at',
      'updated_at',
    ],
    json: [],
    orderBy: BY_CREATION,
  },
  {
    table: 'power_feeds',
    columns: ['id', 'client_id', 'source_item_id', 'outlet', 'fed_item_id', 'created_at'],
    json: [],
    orderBy: BY_CREATION,
  },
  {
    table: 'photos',
    columns: [
      'id',
      'node_type',
      'node_id',
      'r2_key',
      'thumb_key',
      'content_type',
      'size_bytes',
      'width',
      'height',
      'caption',
      'taken_at',
      'tags',
      // Where the photo was taken (migration 0060).
      'latitude',
      'longitude',
      'accuracy_m',
      'client_id',
      'node_name',
      'path',
      'archived_at',
      'archived_by',
      'archived_by_username',
      'archive_reason',
      'created_at',
    ],
    json: ['path', 'tags'],
    orderBy: BY_CREATION,
  },
  {
    table: 'attachments',
    columns: [
      'id',
      'node_type',
      'node_id',
      'kind',
      'title',
      'filename',
      'r2_key',
      'content_type',
      'size_bytes',
      // How long a video or audio memo runs (migration 0061).
      'duration_seconds',
      // The plan revision this file replaces (migration 0068), so a restored
      // export keeps which sheet is current and what it replaced.
      'supersedes_attachment_id',
      'user_id',
      'username',
      'display_name',
      'node_name',
      'path',
      'archived_at',
      'archived_by',
      'archived_by_username',
      'archive_reason',
      'created_at',
    ],
    json: ['path'],
    orderBy: BY_CREATION,
  },
  {
    table: 'plan_pins',
    columns: ['id', 'attachment_id', 'node_type', 'node_id', 'x', 'y', 'created_at', 'updated_at'],
    json: [],
    orderBy: BY_CREATION,
  },
  {
    table: 'floors',
    columns: [
      'id',
      'property_id',
      'name',
      // A story of the building, or the site's own picture.
      'kind',
      'level',
      'sort_order',
      'underlay_attachment_id',
      'width',
      'height',
      'scale_unit',
      'scale_factor',
      // Where the floor sits on the earth (migration 0069).
      'alignment',
      'created_at',
      'updated_at',
    ],
    // The alignment is a JSON object of two anchors; decode it so the file is
    // plain JSON rather than JSON text inside a JSON string.
    json: ['alignment'],
    orderBy: BY_CREATION,
  },
  {
    table: 'plan_shapes',
    columns: [
      'id',
      'floor_id',
      'kind',
      'geometry',
      'node_type',
      'node_id',
      'marker_kind',
      // The checklist step a punch pin stands for (migration 0067).
      'checklist_item_id',
      // Camera field-of-view cone JSON (migration 0134).
      'fov',
      'label',
      'z',
      'created_at',
      'updated_at',
    ],
    // Geometry and camera FOV are JSON values; decode so the export is plain JSON.
    json: ['geometry', 'fov'],
    orderBy: BY_CREATION,
  },
  {
    table: 'notes',
    columns: [
      'id',
      'node_type',
      'node_id',
      'user_id',
      'username',
      'display_name',
      'body',
      'level',
      'pinned',
      'ticket_ref',
      'ticket_url',
      'created_at',
    ],
    json: [],
    orderBy: BY_CREATION,
  },
  {
    // The account's checklist templates (migration 0094). They belong to no
    // client, like the stock places, so a limited account's bundle carries them
    // whole (worker/db/scope.ts).
    table: 'checklist_templates',
    columns: [
      'id',
      'key',
      'name',
      'steps',
      'sort_order',
      'user_id',
      'username',
      'created_at',
      'updated_at',
    ],
    json: ['steps'],
    orderBy: BY_CREATION,
  },
  {
    table: 'checklists',
    columns: [
      'id',
      'property_id',
      'name',
      'template',
      // The template's name when the list was made (migration 0094).
      'template_name',
      'user_id',
      'username',
      'display_name',
      'created_at',
      'updated_at',
      'completed_at',
      // The day it should be done by (migration 0122).
      'due_on',
    ],
    json: [],
    orderBy: BY_CREATION,
  },
  {
    table: 'checklist_items',
    columns: [
      'id',
      'checklist_id',
      'position',
      'text',
      'done',
      'done_by',
      'done_by_username',
      'done_by_display_name',
      'done_at',
      'note',
      // A step's rules, answer, and photo (migration 0094).
      'na',
      'requires_photo',
      'allow_na',
      'answer_kind',
      'unit',
      'hint',
      'answer',
      'photo_id',
      'created_at',
    ],
    json: [],
    orderBy: BY_CREATION,
  },
  {
    table: 'work_orders',
    columns: [
      'id',
      'property_id',
      'title',
      'state',
      'scheduled_on',
      'assignee',
      'notes',
      'user_id',
      'username',
      'display_name',
      'created_at',
      'updated_at',
      'completed_at',
      'close_reason',
      'ticket_ref',
      'ticket_url',
    ],
    json: [],
    orderBy: BY_CREATION,
  },
  {
    table: 'work_order_lines',
    columns: [
      'id',
      'work_order_id',
      'position',
      'item_id',
      'drop_id',
      'checklist_id',
      'note',
      'done',
      'created_at',
    ],
    json: [],
    orderBy: BY_CREATION,
  },
  {
    // Customer sign-offs (migration 0095): who signed what, how, and when, and
    // who re-opened it. A drawn signature is metadata with its object key, like
    // a photo; the bytes stay in R2.
    table: 'signoffs',
    columns: [
      'id',
      'checklist_id',
      'work_order_id',
      'signer_name',
      'signer_role',
      'method',
      'image_key',
      'content_type',
      'size_bytes',
      'width',
      'height',
      'signed_at',
      'user_id',
      'username',
      'display_name',
      'reopened_at',
      'reopened_by',
      'reopened_by_username',
      'reopen_reason',
    ],
    json: [],
    orderBy: ['signed_at', 'id'],
  },
  {
    table: 'service_requests',
    columns: [
      'id',
      'client_id',
      'property_id',
      'title',
      'body',
      'state',
      'response',
      'user_id',
      'username',
      'display_name',
      'closed_at',
      'created_at',
      'updated_at',
    ],
    json: [],
    orderBy: BY_CREATION,
  },
  {
    table: 'contacts',
    columns: [
      'id',
      'node_type',
      'node_id',
      'name',
      'role',
      'phone',
      'email',
      'preferred',
      'sort_order',
      'created_at',
      'updated_at',
    ],
    json: [],
    orderBy: BY_CREATION,
  },
  {
    table: 'articles',
    columns: [
      'id',
      'client_id',
      'property_id',
      'title',
      'body',
      'template',
      'user_id',
      'username',
      'display_name',
      'created_at',
      'updated_at',
      // The folder, review-by date, and draft flag.
      'folder',
      'review_by',
      'draft',
    ],
    json: [],
    orderBy: BY_CREATION,
  },
  {
    // Who marked each article reviewed, and when.
    table: 'article_reviews',
    columns: [
      'id',
      'article_id',
      'user_id',
      'username',
      'display_name',
      'reviewed_at',
      'next_review_by',
      'note',
    ],
    json: [],
    orderBy: ['reviewed_at', 'id'],
  },
  {
    table: 'custom_types',
    columns: ['id', 'name', 'target', 'fields', 'archived', 'used', 'created_at', 'updated_at'],
    json: ['fields'],
    orderBy: BY_CREATION,
  },
  {
    table: 'records',
    columns: [
      'id',
      'client_id',
      'property_id',
      'custom_type_id',
      'custom_values',
      'kind',
      'name',
      'identifier',
      'expires_on',
      'renewal_notes',
      'created_at',
      'updated_at',
    ],
    json: ['custom_values'],
    orderBy: BY_CREATION,
  },
  {
    table: 'item_service_entries',
    columns: [
      'id',
      'item_id',
      'kind',
      'status',
      'occurred_on',
      'summary',
      'notes',
      'technician',
      'user_id',
      'username',
      'display_name',
      'created_at',
      'updated_at',
    ],
    json: [],
    orderBy: BY_CREATION,
  },
  {
    table: 'item_presets',
    columns: [
      'id',
      'name',
      'type',
      'make',
      'model',
      'units',
      'details',
      'extras',
      'layout',
      // The model's vendor dates.
      'sale_ends',
      'support_ends',
      // The model's picture, by its object key (migration 0092).
      'picture_key',
      'picture_updated_at',
      'created_by',
      'username',
      'created_at',
      'updated_at',
    ],
    json: ['details', 'extras', 'layout'],
    orderBy: BY_CREATION,
  },
  {
    table: 'vlans',
    columns: [
      'id',
      'client_id',
      'property_id',
      'tag',
      'name',
      'subnet',
      'gateway',
      'purpose',
      'notes',
      'subnet6',
      'gateway6',
      'dhcp_start',
      'dhcp_end',
      'sort_order',
      'created_at',
      'updated_at',
    ],
    json: [],
    orderBy: BY_CREATION,
  },
  {
    // The addresses set aside in a subnet (migration 0059).
    table: 'ip_reservations',
    columns: [
      'id',
      'vlan_id',
      'address',
      'purpose',
      'item_id',
      'mac',
      'notes',
      'created_at',
      'updated_at',
    ],
    json: [],
    orderBy: BY_CREATION,
  },
  {
    table: 'wlans',
    columns: [
      'id',
      'client_id',
      'ssid',
      'band',
      'security',
      'vlan_id',
      'hidden',
      'notes',
      'sort_order',
      'created_at',
      'updated_at',
    ],
    json: [],
    orderBy: BY_CREATION,
  },
  {
    table: 'dante_routes',
    columns: [
      'id',
      'property_id',
      'tx_device',
      'tx_channel',
      'rx_device',
      'rx_channel',
      'sample_rate',
      'encoding',
      'multicast_flow',
      'notes',
      'sort_order',
      'created_at',
      'updated_at',
    ],
    json: [],
    orderBy: BY_CREATION,
  },
  {
    table: 'circuits',
    columns: [
      'id',
      'client_id',
      'provider',
      'reference',
      'bandwidth_down_mbps',
      'bandwidth_up_mbps',
      'handoff',
      'a_end',
      'z_end',
      'support_phone',
      'account_number',
      'monthly_cost_cents',
      'contract_start',
      'contract_end',
      'notes',
      'sort_order',
      'created_at',
      'updated_at',
    ],
    json: [],
    orderBy: BY_CREATION,
  },
  {
    table: 'topology_views',
    columns: [
      'id',
      'client_id',
      'name',
      'property_id',
      'room_ids',
      'media',
      'passthrough',
      'run_states',
      // Where each node was dragged to on the drawing (migration 0091).
      'positions',
      'created_at',
      'updated_at',
    ],
    json: ['room_ids', 'media', 'run_states', 'positions'],
    orderBy: BY_CREATION,
  },
  {
    // An account as a restore needs it, its limits included (the client it
    // is held to, whether it is a portal account, and whether it is a field
    // seat and may reveal secrets), so a restored limited account is never
    // widened to the whole map and a field seat never comes back a staff
    // seat; never the hash or the epoch (EXCLUDED_COLUMNS).
    table: 'users',
    columns: [
      'id',
      'username',
      'email',
      'role',
      'client_scope',
      'portal',
      'field',
      'reveal_granted',
      'must_change_password',
      'display_name',
      'title',
      'phone',
      'locale',
      'avatar_key',
      'avatar_updated_at',
      'created_at',
      'updated_at',
    ],
    json: [],
    orderBy: BY_CREATION,
  },
  {
    table: 'changes',
    columns: [
      'id',
      'at',
      'user_id',
      'username',
      'action',
      'node_type',
      'node_id',
      'node_name',
      'summary',
      'fields',
      'path',
      'path_ids',
      // The raw values an edit replaced, for its revert.
      'before',
    ],
    json: ['fields', 'path', 'before'],
    orderBy: ['at', 'id'],
  },
];

/** `created_at` → `createdAt`, `r2_key` → `r2Key`: the API's spelling of a column. */
function camelCase(column: string): string {
  return column.replaceAll(/_(\w)/gu, (_match, letter: string) => letter.toUpperCase());
}

/** Stored JSON is trusted structurally (the app wrote it) but must be text. */
function decodeJson(column: string, value: unknown): unknown {
  if (value === null) return null;
  if (typeof value !== 'string') {
    throw new TypeError(`Column ${column} holds ${typeof value}, not JSON text`);
  }
  const parsed: unknown = JSON.parse(value);
  return parsed;
}

function decodeRow(row: Readonly<Record<string, unknown>>, spec: TableSpec): ExportRow {
  const decoded: Record<string, unknown> = {};
  for (const column of spec.columns) {
    decoded[camelCase(column)] = spec.json.includes(column)
      ? decodeJson(column, row[column])
      : row[column];
  }
  return decoded;
}

function selectStatement(prepare: Prepare, spec: TableSpec): D1PreparedStatement {
  return prepare(
    `SELECT ${spec.columns.join(', ')} FROM ${spec.table} ORDER BY ${spec.orderBy.join(', ')}`,
  );
}

/** Every table in the order it appears in the file, before any rows are filled in. */
function emptyTables(): Record<ExportTableName, readonly ExportRow[]> {
  return {
    organization_naming: [],
    organization_report_settings: [],
    stock_places: [],
    clients: [],
    properties: [],
    rooms: [],
    racks: [],
    rack_reservations: [],
    items: [],
    switch_stacks: [],
    switch_stack_members: [],
    port_groups: [],
    cable_drops: [],
    cable_readings: [],
    pathways: [],
    pathway_runs: [],
    connections: [],
    power_feeds: [],
    photos: [],
    attachments: [],
    plan_pins: [],
    floors: [],
    plan_shapes: [],
    notes: [],
    checklist_templates: [],
    checklists: [],
    checklist_items: [],
    work_orders: [],
    work_order_lines: [],
    signoffs: [],
    service_requests: [],
    contacts: [],
    articles: [],
    article_reviews: [],
    custom_types: [],
    records: [],
    item_service_entries: [],
    item_presets: [],
    vlans: [],
    ip_reservations: [],
    wlans: [],
    dante_routes: [],
    circuits: [],
    topology_views: [],
    users: [],
    changes: [],
    tags: [],
    node_tags: [],
    relationships: [],
    responsibilities: [],
  };
}

/**
 * Each exported table's columns and which of them hold JSON, as stored, in
 * the order a restore writes them: what a backup archive carries beside the
 * export (worker/backup/contents.ts), so a restore reads the archive's own
 * columns and never guesses a name back from its camel case.
 */
export function exportTableColumns(): { table: string; columns: string[]; json: string[] }[] {
  return TABLES.map((spec) => ({
    table: spec.table,
    columns: [...spec.columns],
    json: [...spec.json],
  }));
}

/** The whole map as one consistent snapshot, stamped with the moment it was taken. */
export async function loadExport(
  db: D1Database,
  app: string,
  scope: EstateScope,
): Promise<ExportBody> {
  const prepare = scopedPrepare(db, scope);
  const exportedAt = nowIso();
  const results = await db.batch<Record<string, unknown>>(
    TABLES.map((spec) => selectStatement(prepare, spec)),
  );
  const tables = emptyTables();
  for (const [index, spec] of TABLES.entries()) {
    const result = results[index];
    if (result === undefined) {
      throw new Error(`The export batch returned no result for ${spec.table}`);
    }
    tables[spec.table] = result.results.map((row) => decodeRow(row, spec));
  }
  return { format: EXPORT_FORMAT_VERSION, exportedAt, app, tables };
}
