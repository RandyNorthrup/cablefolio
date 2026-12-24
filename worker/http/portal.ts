// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { isPortalAccount } from '../../shared/roles.ts';
import { PROPERTY_ACCESS_FIELDS } from '../../shared/schemas/property.ts';
import { forbidden } from './errors.ts';
import type { Item } from '../../shared/schemas/item.ts';
import type { Property } from '../../shared/schemas/property.ts';
import type { ClientTree, RoomTree } from '../../shared/schemas/responses.ts';
import type { Signoff } from '../../shared/schemas/signoff.ts';
import type { AppEnv } from '../app-env.ts';
import type { MiddlewareHandler } from 'hono';

// The client portal's boundary. A portal account — the `client` role — is a
// customer's own sign-in. The scope middleware before this one has already kept
// it to its one client; this one keeps it to reading that client's record and
// raising service requests. Everything is an allowlist: a route not named here
// is refused, so a new record kind or a new write cannot reach a customer by
// omission. What the portal reads is what the client-audience report shows plus
// what the portal pages need — the client and its properties, the tree,
// contacts, photos (a property's whole photo timeline among them), checklists
// and their customer sign-offs, the report in its three forms, and the logins
// the team has asked it for (which it answers) — and never notes, files, access
// facts, credentials, records, history, or another account. A record the portal
// does read can still carry facts that are the team's: `clientCopyOfProperty`,
// `clientCopyOfTree`, and `clientCopyOfSignoffs` blank those, as the report's
// client copy leaves them out.

const OWN_ACCOUNT = /^\/api\/users\/me(?:\/|$)/u;

const READS = [
  /^\/api\/clients\/[^/]+$/u,
  /^\/api\/clients\/[^/]+\/(?:tree|contacts|photos|service-requests|credential-requests|report(?:\.pdf|\.docx)?)$/u,
  /^\/api\/properties\/[^/]+$/u,
  // A property's photo timeline is every photo under it — its rooms', racks',
  // devices', and runs' — which the portal already reads node by node; the
  // property page shows them together, as M2's "its photos".
  /^\/api\/properties\/[^/]+\/(?:contacts|photos|photo-timeline|checklists|snapshots|report(?:\.pdf|\.docx)?|handover\.zip)$/u,
  /^\/api\/(?:rooms|racks|items|drops)\/[^/]+\/photos$/u,
  /^\/api\/checklists\/[^/]+$/u,
  /^\/api\/photos\/[^/]+\/(?:file|thumb)$/u,
  // The signature on a checklist the portal shows.
  /^\/api\/signoffs\/[^/]+\/image$/u,
  // Sealed point-in-time audit snapshots, downloads, attestation, integrity
  // verification, and drawn signatures.
  /^\/api\/snapshots\/[^/]+(?:\/(?:download\.zip|attestation|verify|signature))?$/u,
];

const WRITES = [
  /^\/api\/clients\/[^/]+\/service-requests$/u,
  // Answering a credential request: the login the team asked for.
  /^\/api\/credential-requests\/[^/]+\/submit$/u,
  // Signing off a sealed point-in-time property snapshot.
  /^\/api\/snapshots\/[^/]+\/signoff$/u,
];

export const PORTAL_REFUSAL =
  'A client account reads its own record and raises service requests; nothing else';

export const enforcePortal: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (!isPortalAccount(c.get('user').role)) {
    await next();
    return;
  }
  const pathname = c.req.path;
  const method = c.req.method;
  const allowed =
    OWN_ACCOUNT.test(pathname) ||
    (method === 'GET' && READS.some((route) => route.test(pathname))) ||
    (method === 'POST' && WRITES.some((route) => route.test(pathname)));
  if (!allowed) {
    throw forbidden(PORTAL_REFUSAL);
  }
  await next();
};

/** How technicians get into a building: blank in anything a portal account reads. */
const NO_ACCESS_FACTS = Object.fromEntries(
  PROPERTY_ACCESS_FIELDS.map((field) => [field, '']),
) as Record<(typeof PROPERTY_ACCESS_FIELDS)[number], ''>;

/** What a device was bought for, from whom, and on which papers. */
const NO_PURCHASE_FACTS = {
  supplier: '',
  supplierContactId: null,
  orderRef: '',
  poNumber: '',
  costCents: null,
} satisfies Partial<Item>;

/** A property as its own client may read it: without its access facts. */
export function clientCopyOfProperty(property: Property): Property {
  return { ...property, ...NO_ACCESS_FACTS };
}

function clientCopyOfItems(items: readonly Item[]): Item[] {
  return items.map((item) => ({ ...item, ...NO_PURCHASE_FACTS }));
}

function clientCopyOfRoom(room: RoomTree): RoomTree {
  return {
    ...room,
    rooms: room.rooms.map((inner) => clientCopyOfRoom(inner)),
    racks: room.racks.map((rack) => ({ ...rack, items: clientCopyOfItems(rack.items) })),
    items: clientCopyOfItems(room.items),
  };
}

/** A client's tree as the client may read it: no access facts, and nothing about what was paid. */
export function clientCopyOfTree(tree: ClientTree): ClientTree {
  return {
    ...tree,
    properties: tree.properties.map((branch) => ({
      ...branch,
      property: clientCopyOfProperty(branch.property),
      rooms: branch.rooms.map((room) => clientCopyOfRoom(room)),
    })),
  };
}

/** A checklist's sign-offs as the client may read them: not why a manager re-opened one. */
export function clientCopyOfSignoffs(signoffs: readonly Signoff[]): Signoff[] {
  return signoffs.map((signoff) => ({ ...signoff, reopenReason: '' }));
}
