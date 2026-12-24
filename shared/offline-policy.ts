// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

// Offline copies and replay records hold site data, never secrets or account
// administration. Keep this boundary shared by the browser and Worker caches.
// Bearer authorization is separate: a script may manage a webhook, for example,
// but its signing secret must never enter either offline cache. The stock
// places are the account's own list of warehouses and vans, not a site's data:
// they are managed from a settings page rather than on the way round a
// property, and the Stock page reads every client's devices at once, which no
// offline copy of one property holds. Moving one device into or out of stock is
// an ordinary write on that device and is not listed here. A label reading asks
// the estate like search does; with no signal the reader matches against the
// kept copy instead, never a stale answer to some earlier reading. The
// checklist templates are the same kind of account list, kept on a settings
// page; a checklist made from one copies its steps, so the list itself is what
// a technician keeps offline. A property's photos and files as a zip and the
// size of that zip are a download from storage, never a page kept for later.
// Credential exchange — one-time links and credential requests — carries or
// produces secrets, so neither is ever kept or replayed. The import review
// queue is worked online: a migration carries passwords on their way to be
// sealed, and a decision needs the server. A guest pass and an invitation are
// answered with the link that opens them, a backup destination and a sealed
// snapshot are the account's own, and everything under /api/organization,
// /api/platform and /api/billing runs the account. The one read left out of
// that is GET /api/organization: the plan and its limits, which a page with no
// signal still needs to draw a locked action as locked. test/offline.test.ts
// names every mounted route this list leaves out, so a new one is decided
// about, never kept because nobody listed it.
const ONLINE_ONLY_ROUTES = [
  /^\/api\/(?:auth|users|webhooks|shares|audit|export|import|imports|geocode|map|search|label-match|resources|credentials|vault|service-requests|stock-places|checklist-templates|secret-links|credential-requests|guest-passes|invitations|platform|billing|backups|snapshots)(?:\/|$)/u,
  /^\/api\/organization\//u,
  /^\/api\/(?:clients|properties|items)\/[^/]+\/(?:credentials|access|vault|shares|service-requests|secret-links|credential-requests|imports|guests|snapshots|reports?|pdf|csv|files)(?:[/.]|$)/u,
  // Downloads are documents, never reads a page opens again without a signal.
  /^\/api\/.*\.(?:csv|xlsx|docx|pdf|zip)$/u,
];

/** Whether this request needs the server and must never be kept for replay. */
export function isOnlineOnlyRoute(path: string): boolean {
  const [pathname = ''] = path.split(/[?#]/u);
  return !pathname.startsWith('/api/') || ONLINE_ONLY_ROUTES.some((route) => route.test(pathname));
}
