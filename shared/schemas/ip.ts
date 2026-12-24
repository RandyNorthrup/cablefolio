// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import {
  IP_ADDRESS_MAX_LENGTH,
  IP_RESERVATION_NOTES_MAX_LENGTH,
  IP_RESERVATION_PURPOSE_MAX_LENGTH,
} from '../constants.ts';
import { commonRecord } from '../i18n/index.ts';
import {
  compareAddresses,
  ipFamily,
  ipToNumber,
  isInRange,
  isInSubnet,
  isIpAddress,
  isMacAddress,
  parseSubnet,
  rangeSize,
  usableAddresses,
} from '../network.ts';
import { idSchema, timestampSchema } from './common.ts';

// An address someone set aside inside a subnet, and the DHCP reservation that
// is one of these with a MAC filled in. The addresses actually in use are
// derived from the devices, the gateways, and the WAN links — they are already
// recorded, and a second copy would go stale — so the only rows kept here are
// the ones nothing else can say: an address held for a device that is not
// installed yet, one a vendor pinned, one a router hands to a MAC.

const purpose = z.string().check(z.trim(), z.maxLength(IP_RESERVATION_PURPOSE_MAX_LENGTH));
const notes = z.string().check(z.trim(), z.maxLength(IP_RESERVATION_NOTES_MAX_LENGTH));

/** The address itself: one address of either family, never a subnet. */
const addressSchema = z.string().check(
  z.trim(),
  z.minLength(1, 'Required'),
  z.maxLength(IP_ADDRESS_MAX_LENGTH),
  z.refine((text) => isIpAddress(text), 'A reservation is one IP address'),
);

/** The MAC a DHCP reservation is keyed on, or blank for a plain set-aside. */
const macSchema = z.string().check(
  z.trim(),
  z.refine((text) => text === '' || isMacAddress(text), 'A MAC is six pairs of hex digits'),
);

export const ipReservationSchema = z.object({
  id: idSchema,
  vlanId: idSchema,
  address: z.string(),
  purpose: z.string(),
  /** The device the address belongs to, when this map holds it. */
  itemId: z.nullable(idSchema),
  mac: z.string(),
  notes: z.string(),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
});
export type IpReservation = z.infer<typeof ipReservationSchema>;

const reservationFields = {
  address: addressSchema,
  purpose,
  itemId: z.nullable(idSchema),
  mac: macSchema,
  notes,
};

export const ipReservationInputSchema = z.object(reservationFields);
export type IpReservationInput = z.infer<typeof ipReservationInputSchema>;

export const ipReservationPatchSchema = z.partial(z.object(reservationFields));
export type IpReservationPatch = z.infer<typeof ipReservationPatchSchema>;

export const ipReservationEnvelopeSchema = z.object({ reservation: ipReservationSchema });

/** Field key → the label its form shows; the history names edits by these. */
export const IP_RESERVATION_FIELD_LABELS: Readonly<Record<keyof IpReservationInput, string>> =
  commonRecord({
    address: 'label.ip_reservation_field.address',
    purpose: 'label.ip_reservation_field.purpose',
    itemId: 'label.ip_reservation_field.itemid',
    mac: 'label.ip_reservation_field.mac',
    notes: 'label.ip_reservation_field.notes',
  });

/** Why an address is on the list, in the order the page groups them. */
export const ADDRESS_HOLDER_KINDS = ['gateway', 'device', 'wan', 'reservation'] as const;
export type AddressHolderKind = (typeof ADDRESS_HOLDER_KINDS)[number];

/** What each kind of holder is called on the page and in the report. */
export const ADDRESS_HOLDER_LABELS: Readonly<Record<AddressHolderKind, string>> = commonRecord({
  gateway: 'label.address_holder.gateway',
  device: 'label.address_holder.device',
  wan: 'label.address_holder.wan',
  reservation: 'label.address_holder.reservation',
});

/** One address of a subnet, and what holds it. */
export const subnetAddressSchema = z.object({
  address: z.string(),
  kind: z.enum(ADDRESS_HOLDER_KINDS),
  /** What holds it: a device's name, "Gateway", or what a reservation is for. */
  name: z.string(),
  /** The device the address belongs to, when one does, so the row can open it. */
  itemId: z.nullable(idSchema),
  /** True when the address sits inside the subnet's DHCP range. */
  inDhcpRange: z.boolean(),
  /** Another holder of the same address inside this subnet, or '' when it is alone. */
  clashesWith: z.string(),
});
export type SubnetAddress = z.infer<typeof subnetAddressSchema>;

/** One family's space in a VLAN: the subnet, what is in it, and what is free. */
export const subnetSpaceSchema = z.object({
  family: z.enum(['ipv4', 'ipv6']),
  /** The subnet as recorded ('' when the VLAN has none of this family). */
  subnet: z.string(),
  /** Addresses a device could hold, as text: IPv6 blocks are past Number. */
  usable: z.string(),
  /** How many of them are spoken for by a device, a gateway, or a reservation. */
  used: z.number(),
  /** Addresses a DHCP range covers, as text; '0' when no range is recorded. */
  dhcpRange: z.string(),
  addresses: z.array(subnetAddressSchema),
});
export type SubnetSpace = z.infer<typeof subnetSpaceSchema>;

/** A VLAN's address space in both families, plus what does not fit. */
export const subnetUsageSchema = z.object({
  spaces: z.array(subnetSpaceSchema),
  /**
   * Addresses recorded against this VLAN's devices that no subnet of the VLAN
   * holds — a typo, or a device left on the old plan. Named, never hidden.
   */
  outOfSubnet: z.array(subnetAddressSchema),
});
export type SubnetUsage = z.infer<typeof subnetUsageSchema>;

export const subnetUsageResponseSchema = z.object({
  usage: subnetUsageSchema,
  reservations: z.array(ipReservationSchema),
});

/** One address already spoken for, and what holds it, before it is placed in a subnet. */
export interface AddressHolder {
  readonly address: string;
  readonly kind: AddressHolderKind;
  readonly name: string;
  readonly itemId: string | null;
}

/** The VLAN cells the address list reads: its subnets, gateways, and DHCP range. */
export interface AddressedVlan {
  readonly subnet: string;
  readonly subnet6: string;
  readonly gateway: string;
  readonly gateway6: string;
  readonly dhcpStart: string;
  readonly dhcpEnd: string;
}

/** The gateway of each family as a holder of its own, where one is recorded. */
function gatewayHolders(vlan: AddressedVlan): AddressHolder[] {
  return [vlan.gateway, vlan.gateway6]
    .filter((address) => address !== '')
    .map((address) => ({
      address,
      kind: 'gateway' as const,
      name: ADDRESS_HOLDER_LABELS.gateway,
      itemId: null,
    }));
}

/** The row an address reads as, once its subnet and the other holders are known. */
function addressRow(
  holder: AddressHolder,
  others: readonly AddressHolder[],
  vlan: AddressedVlan,
): SubnetAddress {
  const clash = others.find(
    (other) =>
      other !== holder &&
      ipToNumber(other.address) === ipToNumber(holder.address) &&
      ipFamily(other.address) === ipFamily(holder.address),
  );
  return {
    address: holder.address,
    kind: holder.kind,
    name: holder.name,
    itemId: holder.itemId,
    inDhcpRange: isInRange(holder.address, vlan.dhcpStart, vlan.dhcpEnd),
    clashesWith: clash?.name ?? '',
  };
}

/**
 * A VLAN's address space: one entry per family the VLAN records a subnet for,
 * each with the addresses already spoken for — the gateway, the devices, the
 * WAN links, and the reservations — how many of the block they take, and how
 * much is left; then the addresses that belong to none of its subnets, named
 * rather than hidden.
 *
 * Nothing is enumerated: a /64 is counted, not listed, so the figures are
 * bigints as text and the list holds only addresses somebody recorded.
 *
 * The device and WAN addresses are every one in the VLAN's scope (its
 * property, or the client for a client-wide VLAN), not this VLAN's alone: a
 * device does not say which VLAN it is on. `otherSubnets` are the subnets the
 * scope's other VLANs record. A device address inside one of them is that
 * VLAN's — a camera on the cameras VLAN — and is not listed here as outside
 * every subnet, which it is not; only a device in no recorded subnet at all
 * is (the same test the dashboard's "outside every subnet" gap makes). A WAN
 * link's address sits on the provider's network, which no VLAN here records:
 * it counts in a block it falls inside, and is never called outside. The
 * gateway and the reservations are this VLAN's own, so they are listed when
 * they miss its subnets wherever else they fall.
 */
export function subnetUsage(
  vlan: AddressedVlan,
  holders: readonly AddressHolder[],
  otherSubnets: readonly string[] = [],
): SubnetUsage {
  const all = [...gatewayHolders(vlan), ...holders];
  const spaces: SubnetSpace[] = [];
  const placed = new Set<AddressHolder>();
  for (const text of [vlan.subnet, vlan.subnet6]) {
    const subnet = text === '' ? null : parseSubnet(text);
    if (subnet === null) {
      continue;
    }
    const inside = all.filter((holder) => isInSubnet(holder.address, subnet));
    for (const holder of inside) {
      placed.add(holder);
    }
    const distinct = new Set(inside.map((holder) => holder.address.trim().toLowerCase()));
    spaces.push({
      family: subnet.family,
      subnet: text,
      usable: usableAddresses(subnet).toString(),
      used: distinct.size,
      dhcpRange:
        ipFamily(vlan.dhcpStart) === subnet.family
          ? rangeSize(vlan.dhcpStart, vlan.dhcpEnd).toString()
          : '0',
      addresses: inside
        .toSorted((a, b) => compareAddresses(a.address, b.address))
        .map((holder) => addressRow(holder, inside, vlan)),
    });
  }
  const elsewhere = otherSubnets
    .map((text) => (text === '' ? null : parseSubnet(text)))
    .filter((subnet) => subnet !== null);
  /** An address that is not this VLAN's to call outside: a WAN link's, or a device's in another VLAN's block. */
  const notThisVlans = (holder: AddressHolder): boolean =>
    holder.kind === 'wan' ||
    (holder.kind === 'device' && elsewhere.some((subnet) => isInSubnet(holder.address, subnet)));
  // With no subnet recorded there is nothing to be outside of: the addresses
  // are simply not placed yet, and saying they are wrong would be a lie.
  const outOfSubnet =
    spaces.length === 0
      ? []
      : all
          .filter((holder) => !placed.has(holder) && !notThisVlans(holder))
          .toSorted((a, b) => compareAddresses(a.address, b.address))
          .map((holder) => addressRow(holder, all, vlan));
  return { spaces, outOfSubnet };
}
