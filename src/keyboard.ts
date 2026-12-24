// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

// Where a keystroke landed. Every app-wide shortcut asks the same two
// questions before it acts — is the person typing, and is a sheet in front of
// the page — so the answers live here once rather than in each listener.

/** Whether typing into `target` is what the person is doing. */
export function isEditableTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    (target instanceof HTMLElement && target.isContentEditable)
  );
}

/** Whether a sheet is open: focus belongs to it, not to the page behind. */
export function modalOpen(): boolean {
  return document.querySelector('[role="dialog"][aria-modal="true"]') !== null;
}
