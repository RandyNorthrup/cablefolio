// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

// Handing bytes the page already holds to the browser to save, as a link with
// `download` would: the topology map's drawings, and a download the page
// fetched itself so it could say why one was refused (the audit log's CSV, the
// credential exposure report).

/** Save `blob` under `name` through a link the page clicks and lets go of. */
export function saveBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  URL.revokeObjectURL(url);
}
