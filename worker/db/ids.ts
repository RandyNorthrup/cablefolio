// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

/** Random, URL-safe row id. UUID v4 is available in workerd and Node alike. */
export function newId(): string {
  return crypto.randomUUID();
}
