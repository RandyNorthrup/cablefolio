// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { commonRecord } from './i18n/index.ts';
import type { Wan } from './item-types.ts';

/** WAN field key → the label the editor shows, in editor order. */
export const WAN_FIELD_LABELS: Readonly<Record<keyof Wan, string>> = commonRecord({
  label: 'label.wan_field.label',
  isp: 'label.wan_field.isp',
  mode: 'label.wan_field.mode',
  ipAddress: 'label.wan_field.ipaddress',
  gateway: 'label.wan_field.gateway',
  vlan: 'label.wan_field.vlan',
  interfaceName: 'label.wan_field.interfacename',
  accountNumber: 'label.wan_field.accountnumber',
  supportPhone: 'label.wan_field.supportphone',
  circuitId: 'label.wan_field.circuitid',
});

/** A stored `wans` value: rows with the WAN shape (the schema has already checked them). */
export function isWanList(value: unknown): value is readonly Wan[] {
  return (
    Array.isArray(value) &&
    value.every((row: unknown) => typeof row === 'object' && row !== null && 'isp' in row)
  );
}

// How a WAN link reads, shared by the app, the report, and the change
// history so the same link is described the same way everywhere.

/** The link's own label, or "WAN n" when it has none. */
export function wanName(wan: Pick<Wan, 'label'>, index: number): string {
  return wan.label === '' ? `WAN ${String(index + 1)}` : wan.label;
}

/** A cell that links recorded before the field existed do not have. */
export function wanText(value: string | undefined): string {
  return value ?? '';
}

/** "Spectrum · Static · 203.0.113.10/30 · VLAN 201 · via 203.0.113.9 · on WAN1 · account 8841-2". */
export function describeWan(wan: Wan): string {
  const account = wanText(wan.accountNumber);
  const parts = [
    wan.isp,
    wan.mode,
    wan.ipAddress,
    wan.vlan === '' ? '' : `VLAN ${wan.vlan}`,
    wan.gateway === '' ? '' : `via ${wan.gateway}`,
    wan.interfaceName === '' ? '' : `on ${wan.interfaceName}`,
    account === '' ? '' : `account ${account}`,
  ];
  return parts.filter((part) => part !== '').join(' · ');
}
