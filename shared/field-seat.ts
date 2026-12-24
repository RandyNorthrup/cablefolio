// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

// The field seat's boundary (the packaging of 2026-11-14), as one rule the
// Worker enforces (worker/http/field.ts `enforceFieldSeat`) and the app reads
// to offer only what the Worker will take (src/auth/session.ts `useMayWrite`).
// A field account — the `field` role — is a technician's capture-only seat,
// billed apart from the staff seats. It reads the map, as a technician on site
// must, and captures: photos, cable runs and their test results, a device's
// facts (and the NFC tag stuck on it), checklists and their sign-off, and the
// property walk; offline, its queued writes replay through these same routes.
// Every other write is refused, as is reading what is not the map: the
// organization's export, the accounts and their invitations and exposure, the
// audit log, webhooks, billing, and API tokens and their reference. A person's
// own account (profile, password, second factor, organizations) stays theirs,
// except API tokens.
//
// The writes are an allowlist, so a new route cannot reach a field seat by
// omission; the reads are a denylist, so a new read of the map does. The
// decision is the route's shape alone — no record is read — so the Worker
// asks it right after the session, before the tenant guard, and a refusal says
// nothing about whether an id exists. Revealing a stored secret is a read
// here and the reveal routes' own check (`canRevealSecrets`): a field seat a
// manager has granted it may, and every reveal is audited there.

const READS = new Set(['GET', 'HEAD']);
const OWN_ACCOUNT = /^\/api\/users\/me(?:\/|$)/u;
const API_TOKENS = /^\/api\/users\/[^/]+\/tokens(?:\/|$)/u;
const NODE = '(?:clients|properties|rooms|racks|items|drops)';

/** The reads a field seat is refused: nothing of the map, only what runs the organization. */
const REFUSED_READS: readonly RegExp[] = [
  /^\/api\/export$/u,
  /^\/api\/resources\/[^/]+\/export\.(?:csv|xlsx)$/u,
  /^\/api\/users$/u,
  /^\/api\/users\/[^/]+\/exposure(?:\.csv)?$/u,
  /^\/api\/invitations$/u,
  /^\/api\/audit(?:\/|$)/u,
  /^\/api\/webhooks(?:\/|$)/u,
  /^\/api\/organization\/billing(?:\/|$)/u,
  /^\/api\/organization\/keys(?:\/|$)/u,
  /^\/api\/organization\/export(?:\.zip)?$/u,
  /^\/api\/organization\/deletion$/u,
  /^\/api\/organization\/support-grants(?:\/|$)/u,
  /^\/api\/platform(?:\/|$)/u,
  /^\/api\/openapi\.json$/u,
  API_TOKENS,
];

interface Capture {
  readonly method: 'POST' | 'PATCH';
  readonly path: RegExp;
}

/** The writes a field seat makes: capture, and nothing that removes, moves, or configures. */
const CAPTURE: readonly Capture[] = [
  // Photos: taken on any node, and their caption and markup.
  { method: 'POST', path: new RegExp(`^/api/${NODE}/[^/]+/photos$`, 'u') },
  { method: 'PATCH', path: /^\/api\/photos\/[^/]+$/u },
  // Cable runs, one or a batch, and their test results (a reading, or the tester's own file).
  { method: 'POST', path: /^\/api\/rooms\/[^/]+\/drops(?:\/batch)?$/u },
  { method: 'PATCH', path: /^\/api\/drops\/[^/]+$/u },
  { method: 'POST', path: /^\/api\/drops\/[^/]+\/(?:readings|attachments)$/u },
  // A device's facts: one found on site, what it is, and the NFC tag on it.
  { method: 'POST', path: /^\/api\/(?:properties|rooms|racks)\/[^/]+\/items$/u },
  { method: 'PATCH', path: /^\/api\/items\/[^/]+$/u },
  {
    method: 'POST',
    path: /^\/api\/(?:properties|rooms|racks|items|drops)\/[^/]+\/nfc-tags$/u,
  },
  // Checklists: started from a procedure, a step added or checked, signed off;
  // a work order signed off by the customer on site.
  { method: 'POST', path: /^\/api\/properties\/[^/]+\/checklists$/u },
  { method: 'POST', path: /^\/api\/checklists\/[^/]+\/(?:items|signoff)$/u },
  { method: 'PATCH', path: /^\/api\/checklist-items\/[^/]+$/u },
  { method: 'POST', path: /^\/api\/work-orders\/[^/]+\/signoff$/u },
  // The property walk: what is still there, checked off as it is found.
  { method: 'POST', path: /^\/api\/properties\/[^/]+\/audit-walk(?:\/(?:verify|finish))?$/u },
];

/** Whether a field seat may make this request: decided by the method and path alone. */
export function fieldSeatMay(method: string, path: string): boolean {
  if (API_TOKENS.test(path)) {
    return false;
  }
  if (OWN_ACCOUNT.test(path)) {
    return true;
  }
  if (READS.has(method)) {
    return !REFUSED_READS.some((route) => route.test(path));
  }
  return CAPTURE.some((route) => route.method === method && route.path.test(path));
}
