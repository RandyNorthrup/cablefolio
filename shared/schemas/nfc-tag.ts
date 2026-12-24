// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { NFC_SERIAL_MAX_LENGTH } from '../constants.ts';
import { idSchema, nodeTypeSchema } from './common.ts';

// An NFC tag written to open a node, or locked. Nothing about the tag is stored
// apart from the change history: the phone writes the node's own URL onto the
// tag (the one its QR label carries), and the Worker records which tag it was,
// by the serial number the tag reports, so a tag found on a rack ear can be
// traced to who wrote it and when.

export const NFC_TAG_EVENTS = ['written', 'locked'] as const;

/** A tag's serial number as Web NFC reports it: hex pairs joined by colons, or '' when none. */
const serialSchema = z
  .string()
  .check(
    z.trim(),
    z.maxLength(NFC_SERIAL_MAX_LENGTH),
    z.regex(/^(?:[0-9a-f]{2}(?::[0-9a-f]{2})*)?$/iu, 'A tag serial is hex pairs joined by colons'),
  );

/** Body of POST /api/{properties,rooms,racks,items,drops}/:id/nfc-tags. */
export const nfcTagInputSchema = z.object({
  serialNumber: serialSchema,
  event: z.enum(NFC_TAG_EVENTS),
});
export type NfcTagInput = z.infer<typeof nfcTagInputSchema>;

export const nfcTagEnvelopeSchema = z.object({
  tag: z.object({
    nodeType: nodeTypeSchema,
    nodeId: idSchema,
    serialNumber: z.string(),
    event: z.enum(NFC_TAG_EVENTS),
  }),
});

/** "NFC tag 04:a2:5c:1a written", the history's line; a tag with no serial says so. */
export function describeNfcTag(input: NfcTagInput): string {
  const tag =
    input.serialNumber === ''
      ? 'An NFC tag with no serial number'
      : `NFC tag ${input.serialNumber.toLowerCase()}`;
  return input.event === 'written'
    ? `${tag} written to open this record`
    : `${tag} locked: it can no longer be rewritten`;
}
