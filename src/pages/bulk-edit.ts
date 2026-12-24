// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { BULK_EDIT_MAX_ROWS, RESOURCE_PAGE_SIZE_MAX } from '../../shared/constants.ts';
import {
  type ResourceQuery,
  type ResourceRow,
  resourcePageSchema,
  type ResourceType,
} from '../../shared/schemas/resources.ts';
import { addTag, clearResponsible, setResponsible } from '../api/annotations.ts';
import { moveItem, patchConnection, patchDrop, patchItem } from '../api/hooks.ts';
import { apiRequest, describeApiFailure } from '../api/http.ts';
import { resourcePath } from '../api/resources.ts';
import type { DropStatus } from '../../shared/cable.ts';
import type { LinkStatus } from '../../shared/schemas/connection.ts';
import type { ItemStatus } from '../../shared/schemas/item.ts';
import type { ResponsibilityInput } from '../../shared/schemas/responsibility.ts';

// Bulk edit from the estate tables. A bulk edit is not a route of its own: each
// chosen row takes the very request its own form makes — the device PATCH, the
// run PATCH, the link PATCH, the tag, the responsible person, the move — one
// record after another. So every row is ruled on by the same Worker rules,
// written to its own history, held to the account's client scope, and (where
// its request has an offline meaning) queued when there is no signal, exactly
// as if it had been edited by hand. A row that fails is named with the reason
// and the rest carry on; nothing is reported as done that was not.

/** The tables whose rows can be chosen and set together. */
export const BULK_TYPES = ['devices', 'runs', 'links'] as const satisfies readonly ResourceType[];
export type BulkType = (typeof BULK_TYPES)[number];

/** One row of each, in words: "Set on 1 device". */
export const BULK_ONE: Readonly<Record<BulkType, string>> = {
  devices: 'device',
  runs: 'cable run',
  links: 'link',
};

const BULK: ReadonlySet<ResourceType> = new Set<ResourceType>(BULK_TYPES);

export function isBulkType(type: ResourceType): type is BulkType {
  return BULK.has(type);
}

/**
 * The route each table's status is set through, by its shape: the page asks it
 * before offering a table's bulk edit, so a field seat sets a device's or a
 * run's status together and never a link's.
 */
export const BULK_STATUS_ROUTE: Readonly<Record<BulkType, string>> = {
  devices: '/api/items/:id',
  runs: '/api/drops/:id',
  links: '/api/connections/:id',
};

/** What one bulk edit of devices sets; a field left null is left as each device has it. */
export interface DeviceChanges {
  readonly status: ItemStatus | null;
  /** A tag to add to each, by name; '' adds none. */
  readonly tag: string;
  /** Who is responsible for each, 'clear' to name nobody, null to leave it. */
  readonly responsible: ResponsibilityInput | 'clear' | null;
  /** The room to move each into; null leaves it where it is. */
  readonly roomId: string | null;
}

/** What one bulk edit sets, by table. */
export type BulkChanges =
  | { readonly type: 'devices'; readonly set: DeviceChanges }
  | { readonly type: 'runs'; readonly set: { readonly status: DropStatus | null } }
  | { readonly type: 'links'; readonly set: { readonly status: LinkStatus | null } };

/** Whether a bulk edit sets anything at all. */
export function changesAnything(changes: BulkChanges): boolean {
  if (changes.type !== 'devices') {
    return changes.set.status !== null;
  }
  const { status, tag, responsible, roomId } = changes.set;
  return status !== null || tag.trim() !== '' || responsible !== null || roomId !== null;
}

type Write = () => Promise<unknown>;

/** The requests one record takes, in order, each the record's own. */
function writesFor(changes: BulkChanges, id: string): Write[] {
  const writes: Write[] = [];
  switch (changes.type) {
    case 'devices': {
      const { status, tag, responsible, roomId } = changes.set;
      if (status !== null) {
        writes.push(async () => await patchItem(id, { status }));
      }
      if (tag.trim() !== '') {
        writes.push(async () => await addTag('item', id, { name: tag.trim(), color: '' }));
      }
      if (responsible === 'clear') {
        writes.push(async () => {
          await clearResponsible('item', id);
        });
      } else if (responsible !== null) {
        writes.push(async () => await setResponsible('item', id, responsible));
      }
      if (roomId !== null) {
        writes.push(async () => await moveItem(id, { roomId }));
      }
      return writes;
    }
    case 'runs': {
      const { status } = changes.set;
      return status === null ? [] : [async () => await patchDrop(id, { status })];
    }
    case 'links': {
      const { status } = changes.set;
      return status === null ? [] : [async () => await patchConnection(id, { linkStatus: status })];
    }
  }
}

/** How a row is named in the failure list: a device or run by name, a link by its ends. */
export function bulkRowName(type: BulkType, row: ResourceRow): string {
  switch (type) {
    case 'devices': {
      return row.cells['name'] ?? row.id;
    }
    case 'runs': {
      return row.cells['label'] ?? row.id;
    }
    case 'links': {
      return `${row.cells['from'] ?? ''} → ${row.cells['to'] ?? ''}`;
    }
  }
}

export interface BulkFailure {
  readonly id: string;
  readonly name: string;
  readonly reason: string;
}

export interface BulkOutcome {
  /** Rows every write of which went through (or into the offline queue). */
  readonly done: number;
  readonly failures: readonly BulkFailure[];
}

/**
 * Apply `changes` to every row, one after another, reporting each finished
 * row through `onProgress`. A row whose writes fail stops at that write and
 * is listed with the reason; the next row still runs.
 */
export async function runBulk(
  type: BulkType,
  rows: readonly ResourceRow[],
  changes: BulkChanges,
  onProgress: (finished: number) => void,
): Promise<BulkOutcome> {
  let done = 0;
  const failures: BulkFailure[] = [];
  for (const [at, row] of rows.entries()) {
    try {
      for (const write of writesFor(changes, row.id)) {
        await write();
      }
      done += 1;
    } catch (error) {
      failures.push({
        id: row.id,
        name: bulkRowName(type, row),
        reason: describeApiFailure(error),
      });
    }
    onProgress(at + 1);
  }
  return { done, failures };
}

/**
 * Every row the query matches, for "select all matching": read a page at a
 * time at the largest page the Worker answers, up to BULK_EDIT_MAX_ROWS. The
 * total is what the query matched, so a caller can say when it took fewer.
 */
export async function allMatchingRows(
  type: BulkType,
  query: ResourceQuery,
): Promise<{ readonly rows: readonly ResourceRow[]; readonly total: number }> {
  const rows: ResourceRow[] = [];
  let total = 0;
  for (let page = 0; ; page += 1) {
    const reply = await apiRequest(
      resourcePath(type, { ...query, page, pageSize: RESOURCE_PAGE_SIZE_MAX }),
      resourcePageSchema,
    );
    total = reply.total;
    rows.push(...reply.rows);
    if (reply.rows.length === 0 || rows.length >= Math.min(total, BULK_EDIT_MAX_ROWS)) {
      return { rows: rows.slice(0, BULK_EDIT_MAX_ROWS), total };
    }
  }
}
