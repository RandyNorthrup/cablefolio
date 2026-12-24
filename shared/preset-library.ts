// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { PORTED_TYPES } from './connections.ts';
import { PRESET_IMPORT_MAX, RACK_UNIT_STEP } from './constants.ts';
import { ITEM_TYPE_DEFINITIONS, type ItemType } from './item-types.ts';
import {
  type ItemPresetInput,
  itemPresetFormSchema,
  type PresetLibrary,
  presetLibrarySchema,
} from './schemas/item-preset.ts';

// A preset library file: what "Download presets" writes and what "Import
// presets" reads. Two shapes are read, both as JSON:
//
//   - the product's own library: `{ presets: [ …preset inputs… ] }`, the
//     same inputs a preset is saved from, so a library made on one install
//     saves unchanged on another;
//   - a NetBox device-type entry (manufacturer, model, u_height,
//     interfaces …), one per file or an array of them. NetBox types carry
//     no device type of this app's, so the caller says which type the whole
//     file is; nothing is guessed. Interfaces become the port count on a
//     ported type. NetBox publishes these as YAML; a YAML file must be
//     converted to JSON first, and the reader says so rather than half-read it.
//
// Entries that do not fit — a bad height, details that do not match the
// type — are reported by name and left out; the rest still import.

const netboxDeviceTypeSchema = z.object({
  manufacturer: z.string().check(z.minLength(1)),
  model: z.string().check(z.minLength(1)),
  u_height: z.optional(z.number()),
  interfaces: z.optional(z.array(z.object({ name: z.string() }))),
});
type NetboxDeviceType = z.infer<typeof netboxDeviceTypeSchema>;

/**
 * Which shape a file was. `'project-map'` names the product's own shape by
 * the name the product had before its name became a per-deployment setting
 * (2026-11-13). It is kept: it names the format, not the deployment, so a
 * library file reads the same whatever the app that wrote it is called.
 */
export type PresetLibraryFormat = 'project-map' | 'netbox';

export interface ParsedPresetLibrary {
  readonly format: PresetLibraryFormat;
  /** The entries that fit, ready to send. */
  readonly presets: readonly ItemPresetInput[];
  /** The entries left out, each named with its reason. */
  readonly problems: readonly string[];
}

function firstIssue(error: z.core.$ZodError): string {
  const issue = error.issues[0];
  if (issue === undefined) {
    return 'does not fit';
  }
  const path = issue.path.map(String).join('.');
  return path === '' ? issue.message : `${path}: ${issue.message}`;
}

/** A NetBox height as this app's: nothing for zero, else the half-U value as given. */
function unitsOf(entry: NetboxDeviceType): number | null {
  const height = entry.u_height ?? 0;
  return height <= 0 ? null : Math.round(height / RACK_UNIT_STEP) * RACK_UNIT_STEP;
}

function netboxPreset(entry: NetboxDeviceType, type: ItemType): unknown {
  const ports = entry.interfaces?.length ?? 0;
  return {
    name: `${entry.manufacturer} ${entry.model}`.trim(),
    type,
    make: entry.manufacturer,
    model: entry.model,
    units: unitsOf(entry),
    details: ports > 0 && PORTED_TYPES.has(type) ? { portCount: ports } : {},
    extras: [],
  };
}

/** Check each candidate against the form schema, keeping the good and naming the bad. */
function sift(candidates: readonly unknown[], nameOf: (index: number) => string) {
  const presets: ItemPresetInput[] = [];
  const problems: string[] = [];
  for (const [index, candidate] of candidates.entries()) {
    const result = z.safeParse(itemPresetFormSchema, candidate);
    if (result.success) {
      presets.push(result.data);
    } else {
      problems.push(`${nameOf(index)}: ${firstIssue(result.error)}`);
    }
  }
  return { presets, problems };
}

/**
 * Read a library file. Throws with a message for the person when the file
 * is not JSON, is neither shape, or is a NetBox file with no type chosen.
 * `appName` is the deployment's name, which the messages call the app by.
 */
export function parsePresetLibrary(
  text: string,
  netboxType: ItemType | null,
  appName: string,
): ParsedPresetLibrary {
  let data: unknown;
  try {
    data = JSON.parse(text) as unknown;
  } catch {
    throw new Error(
      'The file is not JSON. A NetBox device-type file in YAML must be converted to JSON first.',
    );
  }
  const own = z.safeParse(z.object({ presets: z.array(z.unknown()) }), data);
  if (own.success) {
    const count = z.safeParse(presetLibrarySchema, { presets: [] });
    if (!count.success) {
      throw new Error(firstIssue(count.error));
    }
    const sifted = sift(own.data.presets, (index) => {
      const entry = own.data.presets[index];
      return typeof entry === 'object' && entry !== null && 'name' in entry
        ? String(entry.name)
        : `entry ${String(index + 1)}`;
    });
    return { format: 'project-map', ...sifted };
  }
  const entries = Array.isArray(data) ? data : [data];
  const netbox = entries.map((entry) => z.safeParse(netboxDeviceTypeSchema, entry));
  const recognised = netbox.filter((result) => result.success);
  if (recognised.length === 0) {
    throw new Error(
      `The file is neither a ${appName} preset library ({ "presets": [ … ] }) nor a NetBox device type (manufacturer, model, u_height, interfaces).`,
    );
  }
  if (netboxType === null) {
    throw new Error(
      `A NetBox device-type file carries no ${appName} device type; choose the type these devices are.`,
    );
  }
  const candidates = recognised.map((result) => netboxPreset(result.data, netboxType));
  const sifted = sift(candidates, (index) => {
    const entry = recognised[index]?.data;
    return entry === undefined
      ? `entry ${String(index + 1)}`
      : `${entry.manufacturer} ${entry.model}`;
  });
  const unreadable = netbox
    .map((result, index) =>
      result.success ? null : `entry ${String(index + 1)}: not a device type`,
    )
    .filter((problem): problem is string => problem !== null);
  return {
    format: 'netbox',
    presets: sifted.presets,
    problems: [...unreadable, ...sifted.problems],
  };
}

/** The library a set of presets downloads as: their inputs, nothing that names an account. */
export function presetLibraryOf(
  presets: readonly (ItemPresetInput & { readonly layout?: ItemPresetInput['layout'] })[],
): PresetLibrary {
  return {
    presets: presets.map((preset) => ({
      name: preset.name,
      type: preset.type,
      make: preset.make,
      model: preset.model,
      units: preset.units,
      details: preset.details,
      extras: preset.extras,
      layout: preset.layout ?? null,
      saleEnds: preset.saleEnds,
      supportEnds: preset.supportEnds,
    })),
  };
}

/**
 * A library as the requests that import it: its presets in order,
 * PRESET_IMPORT_MAX to a part, the most one request takes. The download writes
 * the whole library, so this is what lets a library past that size go back in
 * whole. An empty library is no part at all.
 */
export function presetLibraryParts(library: PresetLibrary): PresetLibrary[] {
  const parts: PresetLibrary[] = [];
  for (let start = 0; start < library.presets.length; start += PRESET_IMPORT_MAX) {
    parts.push({ presets: library.presets.slice(start, start + PRESET_IMPORT_MAX) });
  }
  return parts;
}

/** The type picker's options for a NetBox file: every device type by label. */
export function netboxTypeOptions(): readonly {
  readonly value: ItemType;
  readonly label: string;
}[] {
  return (Object.keys(ITEM_TYPE_DEFINITIONS) as ItemType[]).map((type) => ({
    value: type,
    label: ITEM_TYPE_DEFINITIONS[type].label,
  }));
}
