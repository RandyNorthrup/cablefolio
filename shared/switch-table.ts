// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { type ClientIndex, portCapacity, validateConnection, wiredReach } from './connections.ts';
import {
  DEFAULT_PORT_MODE,
  SHORT_TEXT_MAX_LENGTH,
  SWITCH_TABLE_MAX_CHARS,
  VLAN_TAG_MAX,
  VLAN_TAG_MIN,
} from './constants.ts';
import { formatMac, ipFamily, ipToNumber, isIpAddress, macHexDigits } from './network.ts';
import { plural } from './plural.ts';
import {
  BLANK_LINK_DETAILS,
  type Connection,
  type ConnectionInput,
  COPPER_TERMINATIONS,
} from './schemas/connection.ts';
import type { Item } from './schemas/item.ts';

// Paste a switch table: turns copied CLI output — LLDP neighbors, CDP
// neighbors, MAC address tables, or interface status/description tables — into
// reviewable port-description updates and proposed links. This reads only text
// a technician pasted; nothing is polled or changed until confirmed.

export const SWITCH_TABLE_FORMATS = ['auto', 'lldp', 'cdp', 'mac', 'interface'] as const;
export type SwitchTableFormat = (typeof SWITCH_TABLE_FORMATS)[number];
export type DetectedSwitchTableFormat = Exclude<SwitchTableFormat, 'auto'>;

export const SWITCH_TABLE_FORMAT_LABELS: Readonly<Record<SwitchTableFormat, string>> = {
  auto: 'Auto-detect',
  lldp: 'LLDP neighbors',
  cdp: 'CDP neighbors',
  mac: 'MAC address table',
  interface: 'Interface status',
};

/** Parsed neighbor, MAC, or interface row from pasted CLI text. */
export interface SwitchTableEntry {
  readonly kind: DetectedSwitchTableFormat;
  readonly localInterface: string;
  readonly localPort: number | null;
  readonly neighborName?: string;
  readonly remoteInterface?: string;
  readonly remotePort?: number | null;
  readonly macAddress?: string;
  readonly managementIp?: string;
  readonly description?: string;
  readonly vlan?: string;
  readonly mode?: 'access' | 'trunk';
  readonly speed?: string;
  readonly duplex?: string;
  readonly enabled?: boolean;
}

export interface ParsedSwitchTable {
  readonly format: DetectedSwitchTableFormat | null;
  readonly entries: readonly SwitchTableEntry[];
  readonly skippedLines: number;
  readonly tooLarge: boolean;
}

/** Narrow view of one port row as held by PortsPage. */
export interface SwitchPortSnapshot {
  readonly number: string;
  readonly label: string;
  readonly vlan: string;
  readonly mode: string;
  readonly speed: string;
  readonly duplex: string;
  readonly enabled: boolean;
}

export type ProposedPortFieldKey = 'label' | 'vlan' | 'mode' | 'speed' | 'duplex' | 'enabled';

export interface ProposedPortFieldDiff {
  readonly field: ProposedPortFieldKey;
  readonly label: string;
  readonly before: string;
  readonly after: string;
}

export interface PortRowPatch {
  readonly label?: string;
  readonly vlan?: string;
  readonly mode?: 'access' | 'trunk';
  readonly speed?: string;
  readonly duplex?: string;
  readonly enabled?: boolean;
}

export interface ProposedPortUpdate {
  readonly id: string;
  readonly port: number;
  readonly localInterface: string;
  readonly fields: readonly ProposedPortFieldDiff[];
  readonly patch: PortRowPatch;
  readonly overwritesLabel: boolean;
  readonly defaultSelected: boolean;
}

export type NeighborMatchKind = 'mac' | 'ip' | 'name';

export interface ProposedLink {
  readonly id: string;
  readonly localPort: number;
  readonly localInterface: string;
  readonly remoteItemId: string;
  readonly remoteItemName: string;
  readonly remotePort: number | null;
  readonly remoteInterface: string;
  readonly matchedBy: NeighborMatchKind;
  readonly dropId: string | null;
  readonly dropLabel: string;
  readonly input: ConnectionInput;
  readonly defaultSelected: boolean;
}

export type SwitchTableNoteKind =
  'already-linked' | 'unmatched' | 'ambiguous' | 'multi-mac' | 'out-of-range' | 'skipped-link';

export interface SwitchTableNote {
  readonly id: string;
  readonly port: number | null;
  readonly localInterface: string;
  readonly kind: SwitchTableNoteKind;
  readonly summary: string;
}

export interface SwitchTableProposals {
  readonly portUpdates: readonly ProposedPortUpdate[];
  readonly links: readonly ProposedLink[];
  readonly notes: readonly SwitchTableNote[];
}

export interface ProposeSwitchTableContext {
  readonly switchItem: Item;
  readonly capacity: number;
  readonly currentRows: readonly SwitchPortSnapshot[];
  readonly index: ClientIndex;
  readonly connections: readonly Connection[];
  readonly propertyItems: readonly Item[];
}

const MAX_PORT_NUMBER = 9999;
const MIN_COLUMN_GAP = 2;
const JUNIPER_MIN_COLUMNS = 5;
const PROCURVE_MIN_COLUMNS = 4;
const JUNIPER_NAME_INDEX = 4;
const DISABLED_STATUSES = new Set([
  'disabled',
  'err-disabled',
  'admin down',
  'administratively down',
]);
const MAC_CANDIDATE_RE =
  /\b(?:[0-9a-f]{4}\.[0-9a-f]{4}\.[0-9a-f]{4}|(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2})\b/iu;
const NON_PHYSICAL_PREFIX_RE =
  /^(?:po(?:rt-?channel)?|ae|lag|trk|bond|vl(?:an)?|svi|lo(?:opback)?|nu(?:ll)?|cpu|self|drop|sup|mgmt|oob|tun(?:nel)?|br(?:idge)?|bvi|nve|irb|veth|st|cpp)(?:$|[\d\s/.-])/iu;
const KNOWN_IFACE_PREFIX =
  '(?:gi(?:g(?:abitethernet)?)?|te(?:n(?:gigabitethernet)?)?|tw(?:e(?:ntyfivegige)?)?|fo(?:r(?:tygigabitethernet)?)?|hu(?:n(?:dredgige)?)?|fa(?:s(?:tethernet)?)?|eth(?:er(?:net)?)?|fe|ge|xe|et|mge|sfp(?:-?sfpplus|-?plus|28)?|qsfp(?:28)?|swp|port|xg|g)';
const SLASH_IFACE_RE = new RegExp(
  String.raw`^(?:${KNOWN_IFACE_PREFIX}[\s-]*)?(?:\d+\/)+(?:[a-z]{1,3})?(\d+)$`,
  'iu',
);
const NAMED_IFACE_RE = new RegExp(String.raw`^${KNOWN_IFACE_PREFIX}[\s-]*(\d+)$`, 'iu');
const BARE_INT_RE = /^(\d+)$/u;
const SEPARATOR_LINE_RE = /^[\s=*-]{3,}$/u;
const NOISE_LINE_RE =
  /^(?:total\b|capability\s+codes:|mac\s+address\s+table|legend:|displaying\b|entries\b|codes:|parent\s+interface|---+|\(r\)|device\s+id\s+local\b|system\s+name\s+local\b|port\s+name\s+status\b|interface\s+status\s+protocol\b|vlan\s+mac\s+address\b|logical\s+system|routing\s+instance|local\s+interface\s+parent\b|port\s+chassis\s*id\b)/iu;
const SKIP_MAC_TYPES = new Set([
  'cpu',
  'drop',
  'self',
  'sup',
  'router',
  'igmp',
  'flood',
  'discard',
]);

const SPEED_MAP: Readonly<Record<string, string>> = {
  '100': '100M',
  '100m': '100M',
  '100mb': '100M',
  '100mbps': '100M',
  '1000': '1G',
  '1000m': '1G',
  '1g': '1G',
  '1gb': '1G',
  '1gbps': '1G',
  '2500': '2.5G',
  '2.5g': '2.5G',
  '2.5gbps': '2.5G',
  '5000': '5G',
  '5g': '5G',
  '5gbps': '5G',
  '10000': '10G',
  '10g': '10G',
  '10gb': '10G',
  '10gbps': '10G',
  '25000': '25G',
  '25g': '25G',
  '25gbps': '25G',
  '40000': '40G',
  '40g': '40G',
  '40gbps': '40G',
  '100000': '100G',
  '100g': '100G',
  '100gbps': '100G',
};

const DUPLEX_MAP: Readonly<Record<string, string>> = {
  full: 'full',
  half: 'half',
  auto: 'auto',
};

const FIELD_LABELS: Readonly<Record<ProposedPortFieldKey, string>> = {
  label: 'Label',
  vlan: 'VLAN',
  mode: 'Mode',
  speed: 'Speed',
  duplex: 'Duplex',
  enabled: 'State',
};

/**
 * Extract the 1-based physical port number from a CLI interface name
 * (`Gi1/0/24`, `Gig 0/1`, `ge-0/0/14.0`, `Eth1/5`, `ether5`, `0/12`, `24`).
 * Rejects aggregate/VLAN/loopback/CPU/management interfaces and non-zero
 * subinterfaces so logical ports never masquerade as physical ones.
 */
export function parsePortNumber(raw: string): number | null {
  const trimmed = raw.trim().replaceAll(/,$/gu, '');
  if (trimmed === '' || NON_PHYSICAL_PREFIX_RE.test(trimmed)) {
    return null;
  }
  // Juniper reports unit-0 physical ports as ge-0/0/14.0; reject other subinterfaces.
  const dotAt = trimmed.indexOf('.');
  let cleaned = trimmed;
  if (dotAt !== -1) {
    if (trimmed.slice(dotAt) !== '.0') {
      return null;
    }
    cleaned = trimmed.slice(0, dotAt);
  }
  const match =
    SLASH_IFACE_RE.exec(cleaned) ?? NAMED_IFACE_RE.exec(cleaned) ?? BARE_INT_RE.exec(cleaned);
  const digits = match?.[1];
  if (digits === undefined) {
    return null;
  }
  const number = Number(digits);
  return Number.isInteger(number) && number >= 1 && number <= MAX_PORT_NUMBER ? number : null;
}

/** Normalize a CLI speed token (`a-1000`, `10G`, `2500`) to a canonical PORT_SPEEDS value. */
function normalizeSpeed(raw: string): string | undefined {
  const token = raw.trim().toLowerCase().replace(/^a-/u, '');
  return SPEED_MAP[token];
}

/** Normalize a CLI duplex token (`a-full`, `half`, `auto`) to a canonical PORT_DUPLEXES value. */
function normalizeDuplex(raw: string): string | undefined {
  const token = raw.trim().toLowerCase().replace(/^a-/u, '');
  return DUPLEX_MAP[token];
}

/** Parse a numeric IEEE 802.1Q VLAN tag (`1..4094`). */
function parseVlanTag(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (!/^\d{1,4}$/u.test(trimmed)) {
    return undefined;
  }
  const value = Number(trimmed);
  return value >= VLAN_TAG_MIN && value <= VLAN_TAG_MAX ? String(value) : undefined;
}

function cleanText(raw: string): string {
  return raw.trim().slice(0, SHORT_TEXT_MAX_LENGTH);
}

/** Pull any trailing multi-word Cisco interface (`Gig 1/0/24`) or single token. */
const CISCO_LOCAL_IFACE_RE = new RegExp(
  String.raw`^(${KNOWN_IFACE_PREFIX}(?:\s+\d+(?:\/\d+)+|[\d/.-]+)|(?:\d+\/)+\d+|\d+)\s+(\d+)\s+(.*)$`,
  'iu',
);

const IFACE_TOKEN_RE = new RegExp(
  String.raw`^(?:${KNOWN_IFACE_PREFIX}(?:\s+\d+(?:\/\d+)+|[\d/.-]+)|(?:\d+\/)+\d+)$`,
  'iu',
);

/** Detect a CLI table format from headers and content markers. */
function detectFormat(lines: readonly string[]): DetectedSwitchTableFormat | null {
  const joined = lines.join('\n');
  if (
    /\b(?:show\s+cdp|device\s+id\s*:\s*\S|port\s+id\s*\(outgoing\s+port\)|local\s+intrfce|holdtme)/iu.test(
      joined,
    )
  ) {
    return 'cdp';
  }
  if (
    /\b(?:show\s+lldp|local\s+intf|local\s+port\s+id|chassis\s+id\s*:|system\s+name\s*:|local\s+interface\s+parent\s+interface|port\s+chassis\s*id\b)/iu.test(
      joined,
    )
  ) {
    return 'lldp';
  }
  if (
    /\b(?:mac\s+address\s+table|vlan\s+mac\s+address|ethernet-switching\s+table|dynamic\s+ip|mac-address\s+type)/iu.test(
      joined,
    )
  ) {
    return 'mac';
  }
  if (
    /\b(?:port\s+name\s+status\s+vlan|interface\s+status\s+protocol\s+description|notconnect|err-disabled)/iu.test(
      joined,
    )
  ) {
    return 'interface';
  }

  // Fallback heuristic on headerless snippets: count MAC lines vs neighbor hold-time lines.
  let macHits = 0;
  let neighborHits = 0;
  let ifaceHits = 0;
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed === '' || SEPARATOR_LINE_RE.test(trimmed)) {
      continue;
    }
    if (MAC_CANDIDATE_RE.test(trimmed)) {
      macHits += 1;
    }
    if (/\b(?:connected|notconnect|disabled|up\s+up|down\s+down|admin\s+down)\b/iu.test(trimmed)) {
      ifaceHits += 1;
    }
    if (/\s+\d{2,3}\s+[a-z,\s]{1,12}\s+\S+$/iu.test(trimmed)) {
      neighborHits += 1;
    }
  }
  if (macHits > 0 && macHits >= neighborHits && macHits >= ifaceHits) {
    return 'mac';
  }
  if (ifaceHits > 0 && ifaceHits >= neighborHits) {
    return 'interface';
  }
  if (neighborHits > 0) {
    return 'lldp';
  }
  return null;
}

/** True when a line is a blank spacer, horizontal rule, prompt, or known table header/footer. */
function isIgnoredLine(trimmed: string): boolean {
  return (
    trimmed === '' ||
    SEPARATOR_LINE_RE.test(trimmed) ||
    NOISE_LINE_RE.test(trimmed) ||
    /^[a-z0-9._-]+[#>]\s*show\b/iu.test(trimmed)
  );
}

/**
 * Split Cisco LLDP/CDP remainder after `hold-time`:
 * - LLDP: `[capabilities] <port id>` (capabilities like `B,R`, `B,T`, `R`, `W`, or blank)
 * - CDP: `[capabilities] <platform> <port id>` (port id may be `Gig 0/1` or `eth0`)
 */
function extractRemoteInterface(kind: 'lldp' | 'cdp', tail: string): string {
  const cleaned = tail.trim();
  if (cleaned === '') {
    return '';
  }
  const trailingCisco = new RegExp(
    String.raw`(${KNOWN_IFACE_PREFIX}\s+\d+(?:\/\d+)+(?:\.\d+)?)$`,
    'iu',
  ).exec(cleaned);
  if (trailingCisco?.[1] !== undefined) {
    return trailingCisco[1].trim();
  }
  const tokens = cleaned.split(/\s+/u);
  if (kind === 'cdp') {
    return tokens.at(-1) ?? '';
  }
  // LLDP: strip leading capability token(s) such as "B,R" or "B" "R" when followed by a port id.
  if (tokens.length >= 2 && /^[a-z](?:,[a-z])*$/iu.test(tokens[0] ?? '')) {
    return tokens.slice(1).join(' ');
  }
  return tokens.at(-1) ?? '';
}

function makeNeighborEntry(
  kind: 'lldp' | 'cdp',
  raw: {
    readonly localInterface: string;
    readonly neighborName: string;
    readonly remoteInterface: string;
    readonly chassisMac?: string;
    readonly managementIp: string;
  },
): SwitchTableEntry {
  return {
    kind,
    localInterface: raw.localInterface,
    localPort: parsePortNumber(raw.localInterface),
    ...(raw.neighborName === '' ? {} : { neighborName: cleanText(raw.neighborName) }),
    ...(raw.remoteInterface === ''
      ? {}
      : {
          remoteInterface: cleanText(raw.remoteInterface),
          remotePort: parsePortNumber(raw.remoteInterface),
        }),
    ...(raw.chassisMac === undefined || raw.chassisMac === ''
      ? {}
      : { macAddress: raw.chassisMac }),
    ...(raw.managementIp === '' ? {} : { managementIp: raw.managementIp }),
  };
}

function parseLldpDetail(lines: readonly string[]): {
  entries: SwitchTableEntry[];
  skipped: number;
} {
  const entries: SwitchTableEntry[] = [];
  let current: {
    localInterface: string;
    neighborName: string;
    remoteInterface: string;
    chassisMac: string;
    managementIp: string;
  } | null = null;

  const flush = () => {
    if (current === null || current.localInterface === '') {
      return;
    }
    entries.push(makeNeighborEntry('lldp', current));
    current = null;
  };

  for (const raw of lines) {
    const trimmed = raw.trim();
    if (SEPARATOR_LINE_RE.test(trimmed)) {
      flush();
      continue;
    }
    const localMatch = /^local\s+(?:intf|interface|port(?:\s+id)?)\s*:\s*(.+)$/iu.exec(trimmed);
    if (localMatch?.[1] !== undefined) {
      if (current !== null && current.localInterface !== '') {
        flush();
      }
      current ??= {
        localInterface: '',
        neighborName: '',
        remoteInterface: '',
        chassisMac: '',
        managementIp: '',
      };
      current.localInterface = localMatch[1].trim();
      continue;
    }
    const sysMatch = /^system\s+name\s*:\s*(.+)$/iu.exec(trimmed);
    if (sysMatch?.[1] !== undefined) {
      current ??= {
        localInterface: '',
        neighborName: '',
        remoteInterface: '',
        chassisMac: '',
        managementIp: '',
      };
      const value = sysMatch[1].trim();
      if (!/^-+$|^not\s+advertised$/iu.test(value)) {
        current.neighborName = value;
      }
      continue;
    }
    const portMatch = /^port\s+id\s*:\s*(.+)$/iu.exec(trimmed);
    if (portMatch?.[1] !== undefined && current !== null) {
      current.remoteInterface = portMatch[1].trim();
      continue;
    }
    const chassisMatch = /^chassis\s+id\s*:\s*(.+)$/iu.exec(trimmed);
    if (chassisMatch?.[1] !== undefined) {
      current ??= {
        localInterface: '',
        neighborName: '',
        remoteInterface: '',
        chassisMac: '',
        managementIp: '',
      };
      const mac = formatMac(chassisMatch[1].trim());
      if (mac !== null) {
        current.chassisMac = mac;
      }
      continue;
    }
    const ipMatch = /^(?:ip|ipv4|ipv6|management\s+address(?:es)?)\s*:\s*(\S+)/iu.exec(trimmed);
    if (ipMatch?.[1] !== undefined && current !== null && isIpAddress(ipMatch[1])) {
      current.managementIp = ipMatch[1].trim();
    }
  }
  flush();
  return { entries, skipped: 0 };
}

function parseCdpDetail(lines: readonly string[]): {
  entries: SwitchTableEntry[];
  skipped: number;
} {
  const entries: SwitchTableEntry[] = [];
  let current: {
    localInterface: string;
    neighborName: string;
    remoteInterface: string;
    managementIp: string;
  } | null = null;

  const flush = () => {
    if (current === null || current.localInterface === '') {
      return;
    }
    entries.push(makeNeighborEntry('cdp', current));
    current = null;
  };

  for (const raw of lines) {
    const trimmed = raw.trim();
    if (SEPARATOR_LINE_RE.test(trimmed)) {
      flush();
      continue;
    }
    const devMatch = /^device\s+id\s*:\s*(.+)$/iu.exec(trimmed);
    if (devMatch?.[1] !== undefined) {
      flush();
      current = {
        localInterface: '',
        neighborName: devMatch[1].trim(),
        remoteInterface: '',
        managementIp: '',
      };
      continue;
    }
    if (current === null) {
      continue;
    }
    const ifaceMatch = /^interface\s*:\s*([^,]+),\s*port\s+id\s*(?:\([^)]*\))?\s*:\s*(.+)$/iu.exec(
      trimmed,
    );
    if (ifaceMatch?.[1] !== undefined && ifaceMatch[2] !== undefined) {
      current.localInterface = ifaceMatch[1].trim();
      current.remoteInterface = ifaceMatch[2].trim();
      continue;
    }
    const ipMatch = /^(?:ip|ipv4|ipv6)\s+address\s*:\s*(\S+)/iu.exec(trimmed);
    if (ipMatch?.[1] !== undefined && current.managementIp === '' && isIpAddress(ipMatch[1])) {
      current.managementIp = ipMatch[1].trim();
    }
  }
  flush();
  return { entries, skipped: 0 };
}

/** Parse Juniper (`Local Interface  Parent Interface  Chassis Id  Port info  System Name`) or ProCurve (`Port  ChassisId  PortId  ...  SysName`). */
function parseLocalFirstLldp(
  lines: readonly string[],
  juniper: boolean,
): { entries: SwitchTableEntry[]; skipped: number } {
  const entries: SwitchTableEntry[] = [];
  let skipped = 0;
  for (const raw of lines) {
    const trimmed = raw.trim();
    if (isIgnoredLine(trimmed)) {
      continue;
    }
    const parts = trimmed.split(/\s+/u);
    const localInterface = parts[0] ?? '';
    if (parts.length < (juniper ? JUNIPER_MIN_COLUMNS : PROCURVE_MIN_COLUMNS)) {
      skipped += 1;
      continue;
    }
    const chassisRaw = juniper ? (parts[2] ?? '') : (parts[1] ?? '');
    const remoteInterface = juniper ? (parts[3] ?? '') : (parts[2] ?? '');
    const neighborName = cleanText(parts.slice(juniper ? JUNIPER_NAME_INDEX : -1).join(' '));
    const mac = formatMac(chassisRaw);
    entries.push({
      kind: 'lldp',
      localInterface,
      localPort: parsePortNumber(localInterface),
      ...(neighborName === '' || neighborName === '-' ? {} : { neighborName }),
      ...(remoteInterface === '' || remoteInterface === '-'
        ? {}
        : { remoteInterface, remotePort: parsePortNumber(remoteInterface) }),
      ...(mac === null ? {} : { macAddress: mac }),
    });
  }
  return { entries, skipped };
}

/** Parse Cisco/Arista/UniFi tabular LLDP or CDP, including 2-line wrapped hostnames. */
function parseNeighborTable(
  kind: 'lldp' | 'cdp',
  lines: readonly string[],
): { entries: SwitchTableEntry[]; skipped: number } {
  const joined = lines.join('\n');
  if (kind === 'lldp' && /^local\s+(?:intf|interface|port(?:\s+id)?)\s*:/imu.test(joined)) {
    return parseLldpDetail(lines);
  }
  if (kind === 'cdp' && /^device\s+id\s*:/imu.test(joined)) {
    return parseCdpDetail(lines);
  }
  if (kind === 'lldp') {
    if (/\blocal\s+interface\s+parent\s+interface\b/iu.test(joined)) {
      return parseLocalFirstLldp(lines, true);
    }
    if (/^\s*(?:local\s*)?port\s+chassis\s*id\b/imu.test(joined)) {
      return parseLocalFirstLldp(lines, false);
    }
  }

  const entries: SwitchTableEntry[] = [];
  let skipped = 0;
  let pendingName: string | null = null;

  for (const raw of lines) {
    const trimmed = raw.trim();
    if (isIgnoredLine(trimmed)) {
      continue;
    }
    // Continuation line after a long hostname wrapped onto its own line.
    if (pendingName !== null) {
      const cont = CISCO_LOCAL_IFACE_RE.exec(trimmed);
      if (cont?.[1] !== undefined && cont[3] !== undefined) {
        const remoteInterface = extractRemoteInterface(kind, cont[3]);
        entries.push({
          kind,
          localInterface: cont[1].trim(),
          localPort: parsePortNumber(cont[1]),
          neighborName: cleanText(pendingName),
          ...(remoteInterface === ''
            ? {}
            : { remoteInterface, remotePort: parsePortNumber(remoteInterface) }),
        });
        pendingName = null;
        continue;
      }
      skipped += 1;
      pendingName = null;
    }

    // Single-line row: <Device ID>  <Local Intf>  <Holdtime>  <rest>
    const single = /^(\S+)\s+(.+)$/u.exec(trimmed);
    if (single?.[1] !== undefined && single[2] !== undefined) {
      const restMatch = CISCO_LOCAL_IFACE_RE.exec(single[2].trim());
      if (restMatch?.[1] !== undefined && restMatch[3] !== undefined) {
        const remoteInterface = extractRemoteInterface(kind, restMatch[3]);
        const mac = formatMac(single[1]);
        entries.push({
          kind,
          localInterface: restMatch[1].trim(),
          localPort: parsePortNumber(restMatch[1]),
          ...(mac === null ? { neighborName: cleanText(single[1]) } : { macAddress: mac }),
          ...(remoteInterface === ''
            ? {}
            : { remoteInterface, remotePort: parsePortNumber(remoteInterface) }),
        });
        continue;
      }
    }

    // A lone hostname token followed by its indented continuation line.
    if (/^\S+$/u.test(trimmed) && !IFACE_TOKEN_RE.test(trimmed)) {
      pendingName = trimmed;
      continue;
    }
    skipped += 1;
  }
  if (pendingName !== null) {
    skipped += 1;
  }
  return { entries, skipped };
}

function parseMacTable(lines: readonly string[]): {
  entries: SwitchTableEntry[];
  skipped: number;
} {
  const entries: SwitchTableEntry[] = [];
  let skipped = 0;

  for (const raw of lines) {
    const trimmed = raw.trim();
    if (isIgnoredLine(trimmed)) {
      continue;
    }
    const macMatch = MAC_CANDIDATE_RE.exec(trimmed);
    if (macMatch === null) {
      skipped += 1;
      continue;
    }
    const mac = formatMac(macMatch[0]);
    if (mac === null) {
      skipped += 1;
      continue;
    }
    // Strip leading Nexus asterisk/flags (* 10 aabb.ccdd.eeff dynamic 0 F F Eth1/1).
    const before = trimmed
      .slice(0, macMatch.index)
      .replace(/^[*\s+g-]+/u, '')
      .trim();
    const beforeTokens = before === '' ? [] : before.split(/\s+/u);
    const vlan = beforeTokens.map((token) => parseVlanTag(token)).find((tag) => tag !== undefined);

    const after = trimmed.slice(macMatch.index + macMatch[0].length).trim();
    const afterTokens = after === '' ? [] : after.split(/\s+/u);
    if (afterTokens.some((token) => SKIP_MAC_TYPES.has(token.toLowerCase()))) {
      continue;
    }
    // Pick the trailing interface token (handles `Gi1/0/5`, `ge-0/0/5.0`, `Eth1/5`, `0/5`, `5`).
    const localInterface =
      afterTokens.findLast(
        (token) => !/^(?:dynamic|static|secure|learn|sticky|f|t|-|~|yes|no)$/iu.test(token),
      ) ?? '';
    if (localInterface === '' || NON_PHYSICAL_PREFIX_RE.test(localInterface)) {
      skipped += 1;
      continue;
    }
    entries.push({
      kind: 'mac',
      localInterface,
      localPort: parsePortNumber(localInterface),
      macAddress: mac,
      ...(vlan === undefined ? {} : { vlan }),
    });
  }
  return { entries, skipped };
}

interface ColumnSlice {
  readonly key: string;
  readonly start: number;
  readonly end: number;
}

/** Locate fixed-width column boundaries from a switch header line (`Port  Name  Status  Vlan  Duplex  Speed  Type`). */
function headerColumns(line: string, names: readonly string[]): ColumnSlice[] | null {
  const lower = line.toLowerCase();
  const found: { key: string; start: number }[] = [];
  let cursor = 0;
  for (const name of names) {
    const match = new RegExp(String.raw`\b${name}\b`, 'iu').exec(lower.slice(cursor));
    if (match === null) {
      return null;
    }
    const start = cursor + match.index;
    found.push({ key: name, start });
    cursor = start + match[0].length;
  }
  return found.map((col, index) => ({
    key: col.key,
    start: col.start,
    end:
      index + 1 < found.length
        ? (found[index + 1]?.start ?? line.length)
        : Number.POSITIVE_INFINITY,
  }));
}

function sliceCell(line: string, column: ColumnSlice | undefined): string {
  if (column === undefined || column.start >= line.length) {
    return '';
  }
  return line.slice(column.start, column.end).trim();
}

function parseInterfaceStatusToken(statusRaw: string): boolean | undefined {
  const status = statusRaw.trim().toLowerCase();
  if (DISABLED_STATUSES.has(status)) {
    return false;
  }
  if (status === 'connected' || status === 'up') {
    return true;
  }
  return undefined;
}

function makeInterfaceStatusEntry(
  localInterface: string,
  descriptionRaw: string,
  statusRaw: string,
  vlanRaw: string,
  duplexRaw: string,
  speedRaw: string,
): SwitchTableEntry {
  const description = cleanText(descriptionRaw);
  const vlanCell = vlanRaw.toLowerCase();
  const vlan = parseVlanTag(vlanCell);
  const mode: 'access' | 'trunk' | undefined =
    vlanCell === 'trunk' ? 'trunk' : vlan === undefined ? undefined : 'access';
  const duplex = normalizeDuplex(duplexRaw);
  const speed = normalizeSpeed(speedRaw);
  const enabled = parseInterfaceStatusToken(statusRaw);
  return {
    kind: 'interface',
    localInterface,
    localPort: parsePortNumber(localInterface),
    ...(description === '' || description === '--' ? {} : { description }),
    ...(vlan === undefined ? {} : { vlan }),
    ...(mode === undefined ? {} : { mode }),
    ...(speed === undefined ? {} : { speed }),
    ...(duplex === undefined ? {} : { duplex }),
    ...(enabled === undefined ? {} : { enabled }),
  };
}

function parseInterfaceTable(lines: readonly string[]): {
  entries: SwitchTableEntry[];
  skipped: number;
} {
  const entries: SwitchTableEntry[] = [];
  let skipped = 0;
  let statusCols: ColumnSlice[] | null = null;
  let descCols: ColumnSlice[] | null = null;

  for (const raw of lines) {
    const trimmed = raw.trim();
    if (trimmed === '' || SEPARATOR_LINE_RE.test(trimmed)) {
      continue;
    }
    const maybeStatus = headerColumns(raw, ['port', 'name', 'status', 'vlan', 'duplex', 'speed']);
    if (maybeStatus !== null) {
      // Optional trailing Type column keeps Speed clean when present.
      const withType = headerColumns(raw, [
        'port',
        'name',
        'status',
        'vlan',
        'duplex',
        'speed',
        'type',
      ]);
      statusCols = withType ?? maybeStatus;
      descCols = null;
      continue;
    }
    const maybeDesc = headerColumns(raw, ['interface', 'status', 'protocol', 'description']);
    if (maybeDesc !== null) {
      descCols = maybeDesc;
      statusCols = null;
      continue;
    }
    if (isIgnoredLine(trimmed)) {
      continue;
    }

    if (statusCols !== null) {
      const byKey = new Map(statusCols.map((col) => [col.key, sliceCell(raw, col)]));
      const localInterface = byKey.get('port') ?? '';
      if (localInterface === '') {
        skipped += 1;
        continue;
      }
      entries.push(
        makeInterfaceStatusEntry(
          localInterface,
          byKey.get('name') ?? '',
          byKey.get('status') ?? '',
          byKey.get('vlan') ?? '',
          byKey.get('duplex') ?? '',
          byKey.get('speed') ?? '',
        ),
      );
      continue;
    }

    if (descCols !== null) {
      const byKey = new Map(descCols.map((col) => [col.key, sliceCell(raw, col)]));
      const localInterface = byKey.get('interface') ?? '';
      if (localInterface === '') {
        skipped += 1;
        continue;
      }
      const description = cleanText(byKey.get('description') ?? '');
      const enabled = parseInterfaceStatusToken(byKey.get('status') ?? '');
      entries.push({
        kind: 'interface',
        localInterface,
        localPort: parsePortNumber(localInterface),
        ...(description === '' || description === '--' ? {} : { description }),
        ...(enabled === undefined ? {} : { enabled }),
      });
      continue;
    }

    // Headerless fallback for `show interfaces status` rows using status anchor.
    const fallback =
      /^(\S+)\s+(.*?)\s+(connected|notconnect|disabled|err-disabled|sfpAbsent|inactive)\s+(\S+)\s+(\S+)\s+(\S+)(?:\s+.*)?$/iu.exec(
        trimmed,
      );
    if (
      fallback?.[1] !== undefined &&
      fallback[3] !== undefined &&
      fallback[4] !== undefined &&
      fallback[5] !== undefined &&
      fallback[6] !== undefined
    ) {
      entries.push(
        makeInterfaceStatusEntry(
          fallback[1],
          fallback[2] ?? '',
          fallback[3],
          fallback[4],
          fallback[5],
          fallback[6],
        ),
      );
      continue;
    }

    // Headerless fallback for `Port  Description` split by two+ spaces or a tab.
    const cols = trimmed.split(new RegExp(String.raw`\t| {${String(MIN_COLUMN_GAP)},}`, 'u'));
    if (cols.length >= 2 && cols[0] !== undefined && parsePortNumber(cols[0]) !== null) {
      const description = cleanText(cols.slice(1).join(' '));
      entries.push({
        kind: 'interface',
        localInterface: cols[0].trim(),
        localPort: parsePortNumber(cols[0]),
        ...(description === '' ? {} : { description }),
      });
      continue;
    }
    skipped += 1;
  }

  return { entries, skipped };
}

/** Parse pasted CLI switch output into typed entries without modifying any record. */
export function parseSwitchTable(
  raw: string,
  requestedFormat: SwitchTableFormat = 'auto',
): ParsedSwitchTable {
  if (raw.length > SWITCH_TABLE_MAX_CHARS) {
    return { format: null, entries: [], skippedLines: 0, tooLarge: true };
  }
  const trimmed = raw.trim();
  if (trimmed === '') {
    return { format: null, entries: [], skippedLines: 0, tooLarge: false };
  }
  const lines = raw.split(/\r?\n/u);
  const format = requestedFormat === 'auto' ? detectFormat(lines) : requestedFormat;
  if (format === null) {
    return {
      format: null,
      entries: [],
      skippedLines: lines.filter((line) => line.trim() !== '').length,
      tooLarge: false,
    };
  }

  const parsed =
    format === 'lldp' || format === 'cdp'
      ? parseNeighborTable(format, lines)
      : format === 'mac'
        ? parseMacTable(lines)
        : parseInterfaceTable(lines);

  return {
    format,
    entries: parsed.entries,
    skippedLines: parsed.skipped,
    tooLarge: false,
  };
}

function ipIdentity(raw: string): string | null {
  const family = ipFamily(raw);
  const value = ipToNumber(raw);
  return family === null || value === null ? null : `${family}:${String(value)}`;
}

function normalizedHost(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/gu, '');
}

type MatchOutcome =
  | { readonly status: 'matched'; readonly item: Item; readonly by: NeighborMatchKind }
  | { readonly status: 'ambiguous'; readonly candidates: readonly string[] }
  | { readonly status: 'none' };

function buildNeighborLookup(candidates: readonly Item[]) {
  const byMac = new Map<string, Item[]>();
  const byIp = new Map<string, Item[]>();
  const byExact = new Map<string, Item[]>();
  const byLoose = new Map<string, Item[]>();

  const add = (map: Map<string, Item[]>, key: string, item: Item) => {
    if (key === '') {
      return;
    }
    const list = map.get(key);
    if (list === undefined) {
      map.set(key, [item]);
    } else if (!list.some((existing) => existing.id === item.id)) {
      list.push(item);
    }
  };

  for (const item of candidates) {
    for (const rawMac of [item.macAddress, ...item.extraMacs.map((extra) => extra.mac)]) {
      add(byMac, macHexDigits(rawMac), item);
    }
    const ip = ipIdentity(item.ipAddress);
    if (ip !== null) {
      add(byIp, ip, item);
    }
    add(byExact, item.name.trim().toLowerCase(), item);
    add(byExact, item.identifier.trim().toLowerCase(), item);
    add(byLoose, normalizedHost(item.name), item);
    add(byLoose, normalizedHost(item.identifier), item);
  }

  const pick = (hits: readonly Item[] | undefined, by: NeighborMatchKind): MatchOutcome | null => {
    if (hits === undefined || hits.length === 0) {
      return null;
    }
    const [first] = hits;
    if (hits.length === 1 && first !== undefined) {
      return { status: 'matched', item: first, by };
    }
    return { status: 'ambiguous', candidates: hits.map((hit) => hit.name) };
  };

  return (entry: SwitchTableEntry): MatchOutcome => {
    if (entry.macAddress !== undefined) {
      const hit = pick(byMac.get(macHexDigits(entry.macAddress)), 'mac');
      if (hit !== null) {
        return hit;
      }
    }
    if (entry.managementIp !== undefined) {
      const ip = ipIdentity(entry.managementIp);
      const hit = ip === null ? null : pick(byIp.get(ip), 'ip');
      if (hit !== null) {
        return hit;
      }
    }
    if (entry.neighborName !== undefined) {
      const rawName = entry.neighborName.trim().toLowerCase();
      const shortName = rawName.split('.', 1)[0] ?? rawName;
      const exact = pick(byExact.get(rawName), 'name') ?? pick(byExact.get(shortName), 'name');
      if (exact !== null) {
        return exact;
      }
      const loose =
        pick(byLoose.get(normalizedHost(rawName)), 'name') ??
        pick(byLoose.get(normalizedHost(shortName)), 'name');
      if (loose !== null) {
        return loose;
      }
    }
    return { status: 'none' };
  };
}

function alreadyLinked(
  connections: readonly Connection[],
  switchId: string,
  localPort: number,
  remoteId: string,
): boolean {
  return connections.some(
    (link) =>
      (link.a.itemId === switchId && link.a.port === localPort && link.b.itemId === remoteId) ||
      (link.b.itemId === switchId && link.b.port === localPort && link.a.itemId === remoteId),
  );
}

function buildPortDiff(
  port: number,
  localInterface: string,
  current: SwitchPortSnapshot,
  desired: PortRowPatch,
): ProposedPortUpdate | null {
  const fields: ProposedPortFieldDiff[] = [];
  const patch: {
    label?: string;
    vlan?: string;
    mode?: 'access' | 'trunk';
    speed?: string;
    duplex?: string;
    enabled?: boolean;
  } = {};
  let overwritesLabel = false;

  if (desired.label !== undefined && desired.label !== current.label) {
    overwritesLabel = current.label.trim() !== '';
    patch.label = desired.label;
    fields.push({
      field: 'label',
      label: FIELD_LABELS.label,
      before: current.label === '' ? '(blank)' : current.label,
      after: desired.label,
    });
  }
  if (desired.mode !== undefined && desired.mode !== current.mode) {
    patch.mode = desired.mode;
    fields.push({
      field: 'mode',
      label: FIELD_LABELS.mode,
      before: current.mode,
      after: desired.mode,
    });
  }
  if (desired.vlan !== undefined && desired.vlan !== current.vlan) {
    patch.vlan = desired.vlan;
    fields.push({
      field: 'vlan',
      label: FIELD_LABELS.vlan,
      before: current.vlan === '' ? '(blank)' : `VLAN ${current.vlan}`,
      after: `VLAN ${desired.vlan}`,
    });
  }
  if (desired.speed !== undefined && desired.speed !== current.speed) {
    patch.speed = desired.speed;
    fields.push({
      field: 'speed',
      label: FIELD_LABELS.speed,
      before: current.speed === '' ? '(blank)' : current.speed,
      after: desired.speed,
    });
  }
  if (desired.duplex !== undefined && desired.duplex !== current.duplex) {
    patch.duplex = desired.duplex;
    fields.push({
      field: 'duplex',
      label: FIELD_LABELS.duplex,
      before: current.duplex === '' ? '(blank)' : current.duplex,
      after: desired.duplex,
    });
  }
  if (desired.enabled !== undefined && desired.enabled !== current.enabled) {
    patch.enabled = desired.enabled;
    fields.push({
      field: 'enabled',
      label: FIELD_LABELS.enabled,
      before: current.enabled ? 'enabled' : 'disabled',
      after: desired.enabled ? 'enabled' : 'disabled',
    });
  }
  if (fields.length === 0) {
    return null;
  }
  return {
    id: `port-${String(port)}`,
    port,
    localInterface,
    fields,
    patch,
    overwritesLabel,
    // Hand-entered labels stay protected by default; technicians opt in explicitly.
    defaultSelected: !overwritesLabel,
  };
}

/**
 * Turn parsed switch-table entries into non-destructive proposals:
 * - port updates (labels, VLANs, trunk/access mode, speed, duplex, enabled state)
 * - validated cable links using the same reach and port rules as ConnectForm
 * - explicit notes for already-linked, unmatched, ambiguous, multi-MAC, or out-of-range rows.
 */
export function proposeSwitchTable(
  parsed: ParsedSwitchTable,
  context: ProposeSwitchTableContext,
): SwitchTableProposals {
  const { switchItem, capacity, currentRows, index, connections, propertyItems } = context;
  const rowsByPort = new Map<number, SwitchPortSnapshot>();
  for (const row of currentRows) {
    const number = Number(row.number);
    if (Number.isInteger(number)) {
      rowsByPort.set(number, row);
    }
  }
  const siblings = propertyItems.filter((candidate) => candidate.id !== switchItem.id);
  const findNeighbor = buildNeighborLookup(siblings);
  const usedDropIds = new Set(
    connections.map((link) => link.dropId).filter((id): id is string => id !== null),
  );

  // Count distinct MACs seen per local port in MAC tables so uplinks / hubs are flagged.
  const macsByPort = new Map<number, Set<string>>();
  for (const entry of parsed.entries) {
    if (entry.kind === 'mac' && entry.localPort !== null && entry.macAddress !== undefined) {
      const set = macsByPort.get(entry.localPort) ?? new Set<string>();
      set.add(macHexDigits(entry.macAddress));
      macsByPort.set(entry.localPort, set);
    }
  }

  const desiredByPort = new Map<
    number,
    {
      localInterface: string;
      patch: {
        label?: string;
        vlan?: string;
        mode?: 'access' | 'trunk';
        speed?: string;
        duplex?: string;
        enabled?: boolean;
      };
    }
  >();
  const links: ProposedLink[] = [];
  const notes: SwitchTableNote[] = [];
  const claimedLocalPorts = new Set<number>();
  const claimedRemotePorts = new Set<string>();
  const reportedMultiMac = new Set<number>();
  let noteCounter = 0;

  const pushNote = (
    port: number | null,
    localInterface: string,
    kind: SwitchTableNoteKind,
    summary: string,
  ) => {
    noteCounter += 1;
    notes.push({ id: `note-${String(noteCounter)}`, port, localInterface, kind, summary });
  };

  const ensureDesired = (
    port: number,
    localInterface: string,
  ): {
    label?: string;
    vlan?: string;
    mode?: 'access' | 'trunk';
    speed?: string;
    duplex?: string;
    enabled?: boolean;
  } => {
    const existing = desiredByPort.get(port);
    if (existing !== undefined) {
      return existing.patch;
    }
    const patch: {
      label?: string;
      vlan?: string;
      mode?: 'access' | 'trunk';
      speed?: string;
      duplex?: string;
      enabled?: boolean;
    } = {};
    desiredByPort.set(port, { localInterface, patch });
    return patch;
  };

  for (const entry of parsed.entries) {
    const port = entry.localPort;
    if (port === null || port < 1 || port > capacity) {
      pushNote(
        port,
        entry.localInterface,
        'out-of-range',
        port === null
          ? `${entry.localInterface} is not a numbered physical port`
          : `${entry.localInterface} (port ${String(port)}) is outside this device's ${plural(capacity, 'port', 'ports')}`,
      );
      continue;
    }
    const current: SwitchPortSnapshot = rowsByPort.get(port) ?? {
      number: String(port),
      label: '',
      vlan: '',
      mode: DEFAULT_PORT_MODE,
      speed: '',
      duplex: '',
      enabled: true,
    };

    if (entry.kind === 'interface') {
      const patch = ensureDesired(port, entry.localInterface);
      if (entry.description !== undefined) {
        patch.label = entry.description;
      }
      if (entry.mode !== undefined) {
        patch.mode = entry.mode;
      }
      if (entry.vlan !== undefined) {
        patch.vlan = entry.vlan;
      }
      if (entry.speed !== undefined) {
        patch.speed = entry.speed;
      }
      if (entry.duplex !== undefined) {
        patch.duplex = entry.duplex;
      }
      if (entry.enabled !== undefined) {
        patch.enabled = entry.enabled;
      }
      continue;
    }

    if (entry.kind === 'mac') {
      const distinct = macsByPort.get(port)?.size ?? 0;
      if (distinct > 1) {
        if (!reportedMultiMac.has(port)) {
          reportedMultiMac.add(port);
          pushNote(
            port,
            entry.localInterface,
            'multi-mac',
            `Port ${String(port)} saw ${String(distinct)} MAC addresses (likely an uplink or downstream switch) — skipped link proposal`,
          );
        }
        continue;
      }
      if (entry.vlan !== undefined && current.vlan === '' && current.mode === 'access') {
        ensureDesired(port, entry.localInterface).vlan = entry.vlan;
      }
    }

    const match = findNeighbor(entry);
    if (match.status === 'none') {
      const label = entry.neighborName ?? entry.macAddress ?? entry.managementIp ?? 'neighbor';
      if (
        (entry.kind === 'lldp' || entry.kind === 'cdp') &&
        entry.neighborName !== undefined &&
        current.label === ''
      ) {
        ensureDesired(port, entry.localInterface).label = entry.neighborName;
      }
      pushNote(
        port,
        entry.localInterface,
        'unmatched',
        `Port ${String(port)}: no device at this property matches ${label}`,
      );
      continue;
    }
    if (match.status === 'ambiguous') {
      pushNote(
        port,
        entry.localInterface,
        'ambiguous',
        `Port ${String(port)}: matches multiple devices (${match.candidates.join(', ')}) — link manually`,
      );
      continue;
    }

    const remote = match.item;
    if ((entry.kind === 'lldp' || entry.kind === 'cdp') && current.label === '') {
      ensureDesired(port, entry.localInterface).label = remote.name;
    }

    if (alreadyLinked(connections, switchItem.id, port, remote.id)) {
      pushNote(
        port,
        entry.localInterface,
        'already-linked',
        `Port ${String(port)} is already linked to ${remote.name}`,
      );
      continue;
    }
    if (claimedLocalPorts.has(port)) {
      pushNote(
        port,
        entry.localInterface,
        'skipped-link',
        `Port ${String(port)} already has a proposed link earlier in this table`,
      );
      continue;
    }

    const remoteCapacity = portCapacity(remote);
    let remotePort: number | null = null;
    if (remoteCapacity !== null) {
      if (entry.remotePort != null && entry.remotePort >= 1 && entry.remotePort <= remoteCapacity) {
        remotePort = entry.remotePort;
      } else if (remoteCapacity === 1) {
        remotePort = 1;
      } else {
        pushNote(
          port,
          entry.localInterface,
          'skipped-link',
          `Port ${String(port)} matched ${remote.name} (by ${match.by.toUpperCase()}), but the remote port number is needed`,
        );
        continue;
      }
    }

    const remoteKey = remotePort === null ? null : `${remote.id}:${String(remotePort)}`;
    if (remoteKey !== null && claimedRemotePorts.has(remoteKey)) {
      pushNote(
        port,
        entry.localInterface,
        'skipped-link',
        `${remote.name} port ${String(remotePort)} is already claimed by another proposed link`,
      );
      continue;
    }

    const reach = wiredReach(index, 'cable', switchItem.id, remote.id);
    if (reach === null) {
      pushNote(
        port,
        entry.localInterface,
        'skipped-link',
        `Port ${String(port)} matched ${remote.name}, but no patch or cable run reaches its room`,
      );
      continue;
    }
    let dropId: string | null = null;
    let dropLabel = '';
    if (reach.via === 'run') {
      const freeDrops = reach.drops.filter((drop) => !usedDropIds.has(drop.id));
      const [only] = freeDrops;
      if (freeDrops.length === 0 || only === undefined) {
        pushNote(
          port,
          entry.localInterface,
          'skipped-link',
          `Port ${String(port)} matched ${remote.name}, but no free cable run is available between them`,
        );
        continue;
      }
      if (freeDrops.length > 1) {
        pushNote(
          port,
          entry.localInterface,
          'skipped-link',
          `Port ${String(port)} matched ${remote.name}, with ${String(freeDrops.length)} free cable runs — use Link to choose one`,
        );
        continue;
      }
      dropId = only.id;
      dropLabel = only.label;
    }

    const input: ConnectionInput = {
      a: { itemId: switchItem.id, port },
      b: { itemId: remote.id, port: remotePort },
      medium: 'cable',
      fiberMode: null,
      termination: COPPER_TERMINATIONS[0] ?? null,
      dropId,
      ...BLANK_LINK_DETAILS,
      notes: '',
    };
    const problem = validateConnection(index, connections, input);
    if (problem !== null) {
      pushNote(
        port,
        entry.localInterface,
        'skipped-link',
        `Port ${String(port)} → ${remote.name}: ${problem}`,
      );
      continue;
    }

    claimedLocalPorts.add(port);
    if (remoteKey !== null) {
      claimedRemotePorts.add(remoteKey);
    }
    if (dropId !== null) {
      usedDropIds.add(dropId);
    }
    links.push({
      id: `link-${String(port)}-${remote.id}`,
      localPort: port,
      localInterface: entry.localInterface,
      remoteItemId: remote.id,
      remoteItemName: remote.name,
      remotePort,
      remoteInterface: entry.remoteInterface ?? '',
      matchedBy: match.by,
      dropId,
      dropLabel,
      input,
      defaultSelected: true,
    });
  }

  const portUpdates: ProposedPortUpdate[] = [];
  for (const [port, entry] of [...desiredByPort.entries()].toSorted(([a], [b]) => a - b)) {
    const current: SwitchPortSnapshot = rowsByPort.get(port) ?? {
      number: String(port),
      label: '',
      vlan: '',
      mode: DEFAULT_PORT_MODE,
      speed: '',
      duplex: '',
      enabled: true,
    };
    const diff = buildPortDiff(port, entry.localInterface, current, entry.patch);
    if (diff !== null) {
      portUpdates.push(diff);
    }
  }

  return {
    portUpdates,
    links: links.toSorted((a, b) => a.localPort - b.localPort),
    notes,
  };
}
