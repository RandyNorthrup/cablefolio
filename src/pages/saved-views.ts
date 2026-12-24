// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { safeStorage } from '../theme/theme.ts';
import type { ResourceScope, ResourceType, SortDirection } from '../../shared/schemas/resources.ts';

// Saved questions: a named filter set on a Resources tab — "devices out of
// warranty", "ports on VLAN 30" — kept per account and per tab. There is no
// table for these yet (this track ships no migration), so they live in this
// device's localStorage; a durable, cross-device version would need a
// migration.

const scopeSchema = z.nullable(z.object({ type: z.enum(['client', 'property']), id: z.string() }));
const sortSchema = z.nullable(z.object({ key: z.string(), dir: z.enum(['asc', 'desc']) }));

const savedViewSchema = z.object({
  id: z.string(),
  name: z.string(),
  scope: scopeSchema,
  filters: z.record(z.string(), z.string()),
  sort: sortSchema,
  hidden: z.array(z.string()),
});
const savedViewsSchema = z.array(savedViewSchema);

export type SavedView = z.infer<typeof savedViewSchema>;

/** The parts of a view's state that are not its identity. */
export interface SavedViewState {
  readonly scope: ResourceScope | null;
  readonly filters: Readonly<Record<string, string>>;
  readonly sort: { readonly key: string; readonly dir: SortDirection } | null;
  readonly hidden: readonly string[];
}

/** localStorage key for one account's saved questions on one tab. */
export function savedViewsKey(userId: string | null, type: ResourceType): string {
  // The `project-map.` prefix predates the per-deployment name (2026-11-13) and
  // stays: renaming it would forget what every device already saved.
  return `project-map.saved-views.${userId ?? 'anon'}.${type}`;
}

/** The saved questions for a tab, or an empty list when none are stored or the store is unreadable. */
export function readSavedViews(userId: string | null, type: ResourceType): SavedView[] {
  const storage = safeStorage();
  if (storage === null) {
    return [];
  }
  try {
    const raw = storage.getItem(savedViewsKey(userId, type));
    if (raw === null) {
      return [];
    }
    const parsed = z.safeParse(savedViewsSchema, JSON.parse(raw));
    return parsed.success ? parsed.data : [];
  } catch {
    // A blocked store or a corrupt value: no saved questions rather than a crash.
    return [];
  }
}

/** Store the saved questions for a tab; a blocked store is a silent no-op. */
export function writeSavedViews(
  userId: string | null,
  type: ResourceType,
  views: readonly SavedView[],
): void {
  try {
    safeStorage()?.setItem(savedViewsKey(userId, type), JSON.stringify(views));
  } catch {
    // Storage can be blocked (private mode, disabled site data); the view is
    // still applied for this session, it just is not remembered.
  }
}

/** A new saved question from the current state and a name. */
export function captureView(name: string, state: SavedViewState): SavedView {
  return {
    id: crypto.randomUUID(),
    name,
    scope: state.scope,
    filters: { ...state.filters },
    sort: state.sort,
    hidden: [...state.hidden],
  };
}

/** The state a saved question restores, copied so the view stays immutable. */
export function applyView(view: SavedView): SavedViewState {
  return {
    scope: view.scope,
    filters: { ...view.filters },
    sort: view.sort,
    hidden: [...view.hidden],
  };
}
