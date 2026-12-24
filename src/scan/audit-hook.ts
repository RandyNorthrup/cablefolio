// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

// The audit walk's ear for scanned labels. While an audit page is open it
// listens here; a reader that has turned a label into one of this app's node
// paths (`/items/<id>`, through `nodePathFromScan`) hands the path over, and
// the page stamps the node seen. The camera on the audit page uses this door,
// and a tag reader (an NFC tap) plugs in the same way: it calls
// `deliverScanToAudit` first, and when that answers false — no audit page is
// listening, or the node is not one of its property — it does what it would
// have done anyway, such as opening the node's page.

/** Takes a node path; answers whether the audit page took it as one of its own. */
type AuditScanListener = (path: string) => boolean;

let listener: AuditScanListener | null = null;

/** Listen for scans while an audit page is open; the function returned stops listening. */
export function listenForAuditScans(next: AuditScanListener): () => void {
  listener = next;
  return () => {
    if (listener === next) {
      listener = null;
    }
  };
}

/** Hand a scanned node path to the open audit page; false when none took it. */
export function deliverScanToAudit(path: string): boolean {
  return listener?.(path) ?? false;
}
