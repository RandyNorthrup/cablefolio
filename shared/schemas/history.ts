// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { idSchema, nodeTypeSchema, pathSchema, timestampSchema } from './common.ts';

// One entry of the change history: who did what to which node, when, and
// for edits which fields moved from what to what. Entries are read-only;
// the Worker writes them beside every mutation (see worker/routes/history.ts).

export const CHANGE_ACTIONS = [
  'created',
  'updated',
  'deleted',
  /** Put back from the recycle bin. */
  'restored',
  /** A field edit rolled back to the values before it. */
  'reverted',
  'moved',
  'reordered',
  'duplicated',
  'linked',
  'unlinked',
  /** A link's label, status, cable, or notes changed. */
  'link_changed',
  'photo_added',
  'photo_changed',
  'photo_removed',
  'credentials_set',
  'credentials_removed',
  'credentials_revealed',
  'photo_archived',
  'photo_restored',
  'note_added',
  'note_removed',
  'import_completed',
  'checklist_added',
  'checklist_item_done',
  'checklist_item_undone',
  /** A step marked not applicable. */
  'checklist_item_na',
  'checklist_completed',
  'checklist_removed',
  'work_order_added',
  'work_order_completed',
  'work_order_removed',
  /** A customer's sign-off on a checklist or a work order, and a manager re-opening it. */
  'checklist_signed_off',
  'checklist_reopened',
  'work_order_signed_off',
  'work_order_reopened',
  'service_request_raised',
  'service_request_answered',
  'service_request_closed',
  'service_request_reopened',
  'contact_added',
  'contact_edited',
  'contact_removed',
  'access_set',
  'access_removed',
  'access_revealed',
  'vault_set',
  'vault_removed',
  'attachment_added',
  'attachment_edited',
  'attachment_archived',
  'attachment_restored',
  'attachment_removed',
  'pin_placed',
  'pin_moved',
  'pin_removed',
  'vlan_added',
  'vlan_edited',
  'vlan_removed',
  'wlan_added',
  'wlan_edited',
  'wlan_removed',
  'circuit_added',
  'circuit_edited',
  'circuit_removed',
  'reservation_added',
  'reservation_edited',
  'reservation_removed',
  'power_connected',
  'power_disconnected',
  'article_added',
  'article_edited',
  'article_removed',
  /** An article read through and marked reviewed: who, and the next review-by date. */
  'article_reviewed',
  'record_added',
  'record_edited',
  'record_removed',
  // A device's service history.
  'service_added',
  'service_edited',
  'service_removed',
  /**
   * A device moved between stock places: the summary names the place it left
   * and the place it reached. Not an edit, so the history's revert button never
   * offers it — the way back is another movement.
   */
  'stock_moved',
  /** A run's length accepted from the floor plan's scale. */
  'length_estimated',
  /** A note's level or pin changed; its words never do. */
  'note_flagged',
  /** A node seen on site during an audit walk. */
  'verified',
  'audit_started',
  'audit_finished',
  /** A client or property put away read-only, or brought back. */
  'archived',
  'unarchived',
  /**
   * An NFC tag written to open the node, and one locked for good, each naming
   * the tag by its serial number so a tag found on site can be traced. Neither
   * is an edit: the node itself does not change.
   */
  'nfc_tag_written',
  'nfc_tag_locked',
  /**
   * Readings added from a tester's file: one row on each run that took any,
   * saying how many and the verdict they rolled up to, and one on the property
   * summing up the file.
   */
  'readings_imported',
  /**
   * A tester reading typed in on a run, and one removed from it: the summary
   * names its verdict, when it was taken, the tester, and its figures, so the
   * run's test record can be traced however the reading came and went.
   */
  'reading_added',
  'reading_removed',
  /**
   * The import review queue: a record an import made, accepted by a person and
   * so verified; and a change an import proposed to a record, rejected (an
   * accepted one is recorded by the record's own edit). Each summary names the
   * importer, the file, and the day the export describes.
   */
  'import_verified',
  'import_change_rejected',
] as const;
export type ChangeAction = (typeof CHANGE_ACTIONS)[number];
export const changeActionSchema = z.enum(CHANGE_ACTIONS);

export const fieldChangeSchema = z.object({
  label: z.string(),
  before: z.string(),
  after: z.string(),
});
export type FieldChange = z.infer<typeof fieldChangeSchema>;

export const changeSchema = z.object({
  id: idSchema,
  at: timestampSchema,
  userId: z.nullable(idSchema),
  /** The username as it was when the change was made; kept after the account goes. */
  username: z.string(),
  /**
   * The account's display name as it is now ('' when none, or the account is
   * gone): name the person with `shownName`. Defaulted so a reply kept from
   * before it existed still reads.
   */
  displayName: z._default(z.string(), ''),
  action: changeActionSchema,
  nodeType: nodeTypeSchema,
  nodeId: idSchema,
  nodeName: z.string(),
  /** One line for the list ("Moved from Closet to Rack A"). */
  summary: z.string(),
  fields: z.array(fieldChangeSchema),
  /** From the client down to the node itself. */
  path: pathSchema,
  /**
   * For an edit: the raw values the edit replaced, keyed by field, so the edit
   * can be reverted through the node's own update path. Empty for every other
   * action and for edits recorded before it existed.
   */
  before: z._default(z.record(z.string(), z.unknown()), {}),
});
export type Change = z.infer<typeof changeSchema>;

export const historySchema = z.object({
  changes: z.array(changeSchema),
  /** True when older entries exist beyond the page. */
  truncated: z.boolean(),
});
export type History = z.infer<typeof historySchema>;
