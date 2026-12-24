// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

// Reading another tool's JSON export without trusting its shape: an object is
// taken as a bag of unknown values, a list keeps only its objects, and a value
// is read as text only when it is text, a number, or a boolean. The password
// readers and the Hudu planner share these.

/** An object of an export whose values are not yet known. */
export type Loose = Readonly<Record<string, unknown>>;

/** Whether a value is an object (not a list, not null). */
export function isLoose(value: unknown): value is Loose {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The objects of a list; [] for anything that is not a list. */
export function looseList(value: unknown): Loose[] {
  return Array.isArray(value) ? value.filter((entry) => isLoose(entry)) : [];
}

/** A string at a key, or '' (a number or a boolean is written as text). */
export function str(record: Loose | undefined, key: string): string {
  const value = record?.[key];
  if (typeof value === 'string') {
    return value;
  }
  return typeof value === 'number' || typeof value === 'boolean' ? String(value) : '';
}

/** The object at a key, or undefined when it is not one. */
export function child(record: Loose | undefined, key: string): Loose | undefined {
  const value = record?.[key];
  return isLoose(value) ? value : undefined;
}
