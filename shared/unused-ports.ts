// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

// Unused-ports accounting for a switch or panel. Pure, so the dashboard's
// counts and the attention lists are made of the same rule, and it is tested in
// the node project. A device's ports split three ways against its declared
// capacity:
//   - never used: no link and no run has ever landed on the port;
//   - a run landed but nothing linked: a keystone is punched down, unpatched;
//   - free: every port not carrying a live link (the two above, together).
// "Landed but not linked" and "never used" are the two disjoint idle states;
// "free" is their sum, the ports available to patch right now.

export interface PortUsage {
  /** Ports carrying no link: available to patch (landed-not-linked + never-used). */
  readonly free: number;
  /** Ports with a run landed but no link. */
  readonly landedNotLinked: number;
  /** Ports with neither a link nor a run. */
  readonly neverUsed: number;
}

/**
 * How a device's `capacity` ports split, given the set of ports carrying a link
 * and the set with a run landed on them. Ports past the capacity are ignored,
 * so a stray high port number never invents unused capacity.
 */
export function portUsage(
  capacity: number,
  linked: ReadonlySet<number>,
  landed: ReadonlySet<number>,
): PortUsage {
  let landedNotLinked = 0;
  let neverUsed = 0;
  for (let port = 1; port <= capacity; port += 1) {
    if (linked.has(port)) {
      continue;
    }
    if (landed.has(port)) {
      landedNotLinked += 1;
    } else {
      neverUsed += 1;
    }
  }
  return { free: landedNotLinked + neverUsed, landedNotLinked, neverUsed };
}

/** The three unused-ports metrics C7 reports, by their keys. */
export const UNUSED_PORT_KEYS = ['portsFree', 'portsLandedNotLinked', 'portsNeverUsed'] as const;
export type UnusedPortKey = (typeof UNUSED_PORT_KEYS)[number];

/** The metric a key reads off a device's usage. */
export function usageMetric(usage: PortUsage, key: UnusedPortKey): number {
  return key === 'portsFree'
    ? usage.free
    : key === 'portsLandedNotLinked'
      ? usage.landedNotLinked
      : usage.neverUsed;
}
