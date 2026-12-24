// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { TURNSTILE_VERIFY_URL } from '../constants.ts';

// Cloudflare Turnstile's server-side check (site/worker/index.ts): every
// waitlist and contact submission carries the token the widget produced, and
// the Worker asks Turnstile whether it is genuine before storing anything. A
// token passes only when Turnstile says `success`, it was issued for the
// form's own action, and for this site's hostname — a token minted for the
// other form, or on another site with the same key, is refused.

/** What siteverify answers; fields the check does not read are ignored. */
const verifyReplySchema = z.object({
  success: z.boolean(),
  action: z.optional(z.string()),
  hostname: z.optional(z.string()),
  'error-codes': z.optional(z.array(z.string())),
});

export interface TurnstileCheck {
  readonly secret: string;
  readonly token: string;
  /** The sender's address, which Turnstile uses as one more signal. */
  readonly ip: string | null;
  /** The action the form's widget was rendered with. */
  readonly action: string;
  /** This site's hostname, as the page was served from. */
  readonly hostname: string;
}

export type TurnstileOutcome =
  { readonly ok: true } | { readonly ok: false; readonly reason: string };

/** Ask siteverify; any refusal, mismatch, or unreadable answer is a failed check, never a pass. */
export async function verifyTurnstile(
  check: TurnstileCheck,
  fetcher: typeof fetch = fetch,
): Promise<TurnstileOutcome> {
  const form = new FormData();
  form.set('secret', check.secret);
  form.set('response', check.token);
  if (check.ip !== null) {
    form.set('remoteip', check.ip);
  }
  const response = await fetcher(TURNSTILE_VERIFY_URL, { method: 'POST', body: form });
  if (!response.ok) {
    return { ok: false, reason: `siteverify answered ${String(response.status)}` };
  }
  const reply = z.safeParse(verifyReplySchema, await response.json());
  if (!reply.success) {
    return { ok: false, reason: 'siteverify answer was not understood' };
  }
  if (!reply.data.success) {
    return { ok: false, reason: (reply.data['error-codes'] ?? []).join(',') || 'not successful' };
  }
  if (reply.data.action !== check.action) {
    return { ok: false, reason: 'token was issued for another action' };
  }
  if (reply.data.hostname !== check.hostname) {
    return { ok: false, reason: 'token was issued for another hostname' };
  }
  return { ok: true };
}
