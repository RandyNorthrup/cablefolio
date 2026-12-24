// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import {
  WLAN_BANDS,
  WLAN_NOTES_MAX_LENGTH,
  WLAN_SECURITY_MODES,
  WLAN_SSID_MAX_LENGTH,
} from '../constants.ts';
import { commonRecord } from '../i18n/index.ts';
import { idSchema, sortOrderSchema, timestampSchema } from './common.ts';

// A client's WLANs: one row per wireless network, so an SSID is recorded once
// for the client rather than typed into every access point. The row says what
// the network is called, which band it is broadcast on, how it is secured, and
// which VLAN it lands on; an access point broadcasts a list of these
// (`details.ssids`), and a wireless device joins one (`details.wirelessWlan`).
// Documentation, never configuration: nothing here is pushed to a controller,
// and no passphrase is stored — a WLAN's key is a secret, and secrets live in
// the sealed credential store or nowhere.

const notes = z.string().check(z.trim(), z.maxLength(WLAN_NOTES_MAX_LENGTH));

/** The SSID as broadcast: present, trimmed, and within the 32 octets the air allows. */
const ssidSchema = z
  .string()
  .check(z.trim(), z.minLength(1, 'Required'), z.maxLength(WLAN_SSID_MAX_LENGTH));

/** The band, or '' while nobody has recorded one. */
export const wlanBandSchema = z.enum(['', ...WLAN_BANDS]);
/** How the WLAN is secured, as a controller names it; '' until it is known. */
export const wlanSecuritySchema = z.enum(['', ...WLAN_SECURITY_MODES]);

export const wlanSchema = z.object({
  id: idSchema,
  clientId: idSchema,
  ssid: z.string(),
  band: wlanBandSchema,
  security: wlanSecuritySchema,
  /** The VLAN this WLAN lands on, or null while it maps to none. */
  vlanId: z.nullable(idSchema),
  hidden: z.boolean(),
  notes: z.string(),
  sortOrder: sortOrderSchema,
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
});
export type Wlan = z.infer<typeof wlanSchema>;

const wlanFields = {
  ssid: ssidSchema,
  band: wlanBandSchema,
  security: wlanSecuritySchema,
  vlanId: z.nullable(idSchema),
  hidden: z.boolean(),
  notes,
};

export const wlanInputSchema = z.object(wlanFields);
export type WlanInput = z.infer<typeof wlanInputSchema>;

/** A patch is a partial of the plain fields, so an edit may move one cell. */
export const wlanPatchSchema = z.partial(z.object(wlanFields));
export type WlanPatch = z.infer<typeof wlanPatchSchema>;

export const wlanEnvelopeSchema = z.object({ wlan: wlanSchema });

export const wlanListSchema = z.object({
  /** The client's WLANs, by SSID. */
  wlans: z.array(wlanSchema),
});

/** Field key → the label its form shows; the history names edits by these. */
export const WLAN_FIELD_LABELS: Readonly<Record<keyof WlanInput, string>> = commonRecord({
  ssid: 'label.wlan_field.ssid',
  band: 'label.wlan_field.band',
  security: 'label.wlan_field.security',
  vlanId: 'label.wlan_field.vlanid',
  hidden: 'label.wlan_field.hidden',
  notes: 'label.wlan_field.notes',
});

/**
 * "Acme-Guest · 5 GHz · WPA3 Personal", leaving out what is blank. Takes the
 * cells as plain text so a raw database row reads the same way a parsed WLAN
 * does (the search index has only the columns, not the shape).
 */
export function describeWlan(wlan: {
  readonly ssid: string;
  readonly band: string;
  readonly security: string;
}): string {
  return [wlan.ssid, wlan.band, wlan.security].filter((part) => part !== '').join(' · ');
}
