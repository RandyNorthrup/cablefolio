// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { WEBHOOK_EVENTS, WEBHOOK_URL_MAX_LENGTH } from '../constants.ts';
import { commonRecord } from '../i18n/index.ts';
import { idSchema, timestampSchema } from './common.ts';

// Webhooks (migration 0033): an https URL that is told about map changes
// and audit events as they happen, each delivery signed with a secret
// shown once. The URL rule here is the one the form checks and the Worker
// enforces: https only, and never an address inside a private network,
// so the Worker cannot be pointed at something only it can reach.

export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];
export const webhookEventSchema = z.enum(WEBHOOK_EVENTS);
export const WEBHOOK_EVENT_LABELS: Readonly<Record<WebhookEvent, string>> = commonRecord({
  change: 'label.webhook_event.change',
  audit: 'label.webhook_event.audit',
});

const IPV4_LITERAL = /^(?<a>\d{1,3})\.(?<b>\d{1,3})\.(?<c>\d{1,3})\.(?<d>\d{1,3})$/u;
const IPV4_MAPPED_PREFIX = '::ffff:';
const HEX_RADIX = 16;
const BITS_PER_BYTE = 8;
const BYTE_MASK = 0xff;
/** fe80::/10: the first hextet is fe80–febf. */
const LINK_LOCAL_V6_MIN = 0xfe_80;
const LINK_LOCAL_V6_MAX = 0xfe_bf;
/** fc00::/7: the first byte is fc or fd. */
const UNIQUE_LOCAL_V6_MIN = 0xfc_00;
const UNIQUE_LOCAL_V6_MAX = 0xfd_ff;
/** IPv4 first-octet ranges, and the second-octet rule where one applies. */
const LOOPBACK_V4 = 127;
const PRIVATE_10 = 10;
const SHARED_100 = 100;
const SHARED_100_MIN = 64;
const SHARED_100_MAX = 127;
const LINK_LOCAL_169 = 169;
const LINK_LOCAL_169_SECOND = 254;
const PRIVATE_172 = 172;
const PRIVATE_172_MIN = 16;
const PRIVATE_172_MAX = 31;
const PRIVATE_192 = 192;
const PRIVATE_192_SECOND = 168;
/** 224.0.0.0 and up: multicast and reserved, never a receiver. */
const MULTICAST_V4 = 224;

/** Whether four octets name something inside a private network, this host, or nothing. */
function forbiddenIpv4(a: number, b: number): boolean {
  return (
    a === 0 ||
    a === LOOPBACK_V4 ||
    a === PRIVATE_10 ||
    (a === SHARED_100 && b >= SHARED_100_MIN && b <= SHARED_100_MAX) ||
    (a === LINK_LOCAL_169 && b === LINK_LOCAL_169_SECOND) ||
    (a === PRIVATE_172 && b >= PRIVATE_172_MIN && b <= PRIVATE_172_MAX) ||
    (a === PRIVATE_192 && b === PRIVATE_192_SECOND) ||
    a >= MULTICAST_V4
  );
}

function forbiddenIpv4Literal(host: string): boolean {
  const match = IPV4_LITERAL.exec(host);
  if (match?.groups === undefined) {
    return false;
  }
  return forbiddenIpv4(Number(match.groups['a']), Number(match.groups['b']));
}

/**
 * An IPv6 literal as the URL parser writes it back (lower-case, compressed,
 * in brackets): loopback, unspecified, unique-local, link-local, and an
 * IPv4-mapped address whose IPv4 is forbidden.
 */
function forbiddenIpv6Literal(bracketed: string): boolean {
  const host = bracketed.slice(1, -1);
  if (host === '::1' || host === '::') {
    return true;
  }
  if (host.startsWith(IPV4_MAPPED_PREFIX)) {
    const [high = '', low = ''] = host.slice(IPV4_MAPPED_PREFIX.length).split(':');
    const highValue = Number.parseInt(high, HEX_RADIX);
    const lowValue = Number.parseInt(low, HEX_RADIX);
    return (
      Number.isNaN(highValue) ||
      Number.isNaN(lowValue) ||
      forbiddenIpv4(highValue >> BITS_PER_BYTE, highValue & BYTE_MASK)
    );
  }
  const first = Number.parseInt(host.split(':', 1)[0] ?? '', HEX_RADIX);
  return (
    (first >= UNIQUE_LOCAL_V6_MIN && first <= UNIQUE_LOCAL_V6_MAX) ||
    (first >= LINK_LOCAL_V6_MIN && first <= LINK_LOCAL_V6_MAX)
  );
}

/**
 * Why a URL cannot be a webhook's, or null when it can: https only, no
 * credentials in it, and not this host, a loopback, link-local, or private
 * address written as a literal. A name that resolves to such an address is
 * not caught here; Cloudflare refuses those connections itself.
 */
export function webhookUrlProblem(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return 'Not a URL';
  }
  if (url.protocol !== 'https:') {
    return 'Must start with https://';
  }
  if (url.username !== '' || url.password !== '') {
    return 'Must not carry a username or password';
  }
  const host = url.hostname;
  if (host === 'localhost' || host.endsWith('.localhost')) {
    return 'Must not point at this host';
  }
  if (host.startsWith('[') ? forbiddenIpv6Literal(host) : forbiddenIpv4Literal(host)) {
    return 'Must not point at a private, local, or loopback address';
  }
  return null;
}

export const webhookUrlSchema = z.string().check(
  z.trim(),
  z.minLength(1, 'Required'),
  z.maxLength(WEBHOOK_URL_MAX_LENGTH),
  z.refine((value) => webhookUrlProblem(value) === null, {
    error: (issue) => webhookUrlProblem(String(issue.input)) ?? 'Not a webhook URL',
  }),
);

const eventsSchema = z.array(webhookEventSchema).check(z.minLength(1, 'Pick at least one event'));

export const webhookSchema = z.object({
  id: idSchema,
  url: z.string(),
  events: z.array(webhookEventSchema),
  enabled: z.boolean(),
  createdBy: z.nullable(idSchema),
  createdByUsername: z.string(),
  /**
   * The adding account's display name as it is now ('' when none, or the
   * account is gone): name the person with `shownName`. Defaulted so a reply
   * kept from before it existed still reads.
   */
  createdByDisplayName: z._default(z.string(), ''),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
  /** When a delivery was last attempted, and the status it got (null before the first). */
  lastDeliveryAt: z.nullable(z.string()),
  lastStatus: z.nullable(z.number()),
  /** Failed attempts in a row; the webhook turns itself off past the limit. */
  failures: z.number(),
});
export type Webhook = z.infer<typeof webhookSchema>;

export const webhookInputSchema = z.strictObject({
  url: webhookUrlSchema,
  events: eventsSchema,
});
export type WebhookInput = z.infer<typeof webhookInputSchema>;

export const webhookPatchSchema = z.strictObject({
  url: z.optional(webhookUrlSchema),
  events: z.optional(eventsSchema),
  enabled: z.optional(z.boolean()),
});
export type WebhookPatch = z.infer<typeof webhookPatchSchema>;

export const webhookDeliverySchema = z.object({
  id: idSchema,
  webhookId: idSchema,
  event: z.string(),
  attempts: z.number(),
  /** The HTTP status of the last attempt; null before the first, or when the receiver never answered. */
  status: z.nullable(z.number()),
  nextAttemptAt: z.nullable(z.string()),
  deliveredAt: z.nullable(z.string()),
  createdAt: timestampSchema,
  lastError: z.string(),
});
export type WebhookDelivery = z.infer<typeof webhookDeliverySchema>;

export const webhookListSchema = z.object({ webhooks: z.array(webhookSchema) });
export const webhookEnvelopeSchema = z.object({ webhook: webhookSchema });
/** The create reply and the secret-regeneration reply: the secret this once. */
export const webhookCreatedSchema = z.object({ webhook: webhookSchema, secret: z.string() });
export type WebhookCreated = z.infer<typeof webhookCreatedSchema>;
export const webhookSecretSchema = z.object({ secret: z.string() });
export const webhookDeliveryListSchema = z.object({
  deliveries: z.array(webhookDeliverySchema),
});
export const webhookDeliveryEnvelopeSchema = z.object({ delivery: webhookDeliverySchema });
