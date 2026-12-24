// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { CABLE_TYPE_LABELS, CABLE_TYPES } from '../../shared/cable.ts';
import {
  HTTP_STATUS,
  ATTACHMENT_MAX_BYTES,
  NOTE_MAX_LENGTH,
  PHOTO_CAPTION_MAX_LENGTH,
  PHOTO_MAX_BYTES,
} from '../../shared/constants.ts';
import { formatFileSize } from '../../shared/schemas/attachment.ts';
import {
  GUEST_ALLOWED_ATTACHMENT_KINDS,
  GUEST_PASS_PERMISSION_LABELS,
  type GuestPass,
} from '../../shared/schemas/guest-pass.ts';
import { escapeHtml } from '../report/escape.ts';
import { formatGeneratedAt } from '../report/html.ts';
import type { ContentfulStatusCode } from 'hono/utils/http-status';

// Script-free, hash-pinned standalone HTML portal for a time-limited guest
// contributor pass (`/share/guest/:secret`).
//
// Security properties:
//   * Zero JavaScript (`default-src 'none'`, stylesheet authorized by SHA-256)
//   * Forms may only POST back to `'self'` (same-origin checked on the Worker)
//   * `Cache-Control: no-store`, `X-Robots-Tag: noindex, nofollow`, no framing
//   * Shows ONLY safe node labels (names & kinds) for the ONE scoped property —
//     never credentials, vault entries, access codes, internal notes, IPs, MACs,
//     invoices, or any other property or client.

export interface GuestNodeOption {
  /** `<nodeType>:<nodeId>` encoded for native HTML `<select>`. */
  readonly value: string;
  readonly label: string;
}

export interface GuestRoomOption {
  readonly id: string;
  readonly label: string;
}

export interface GuestPortalModel {
  readonly brand: string;
  readonly propertyName: string;
  readonly pass: GuestPass;
  readonly actionBase: string;
  readonly nodes: readonly GuestNodeOption[];
  readonly rooms: readonly GuestRoomOption[];
  readonly saved: string;
  readonly error: string;
}

const ATTACHMENT_KIND_NAMES: Readonly<
  Record<(typeof GUEST_ALLOWED_ATTACHMENT_KINDS)[number], string>
> = {
  test: 'Test result',
  plan: 'Floor plan / drawing',
  other: 'Other document',
};

const STYLE = [
  ':root{color-scheme:light;--bg:#fff;--page:#f3f5f8;--surface:#fff;--surface-2:#f7f8fa;--text:#1c2430;--muted:#4b5563;--line:#c9d0da;--accent:#1d47b3;--accent-ink:#fff;--ok-bg:#e7f6ec;--ok-line:#1b7f3b;--ok-text:#114f25;--err-bg:#fdecec;--err-line:#c62828;--err-text:#7f1d1d}',
  '@media (prefers-color-scheme:dark){:root{color-scheme:dark;--bg:#0b1016;--page:#0b1016;--surface:#151c26;--surface-2:#19212c;--text:#e8ecf2;--muted:#9ba6b6;--line:#2f3a48;--accent:#6ea8fe;--accent-ink:#0b1016;--ok-bg:#122b1b;--ok-line:#6fd48f;--ok-text:#b7f0c8;--err-bg:#3a1d1d;--err-line:#ff8a80;--err-text:#ffd1cc}}',
  '*{box-sizing:border-box}',
  'body{margin:0;padding:24px 16px 48px;font:16px/1.5 system-ui,-apple-system,sans-serif;color:var(--text);background:var(--page)}',
  'main{max-inline-size:52rem;margin-inline:auto;display:grid;gap:20px}',
  'header,section{background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:20px}',
  '.brand{margin:0 0 6px;font-size:13px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:var(--muted)}',
  'h1{margin:0 0 8px;font-size:26px;line-height:1.2}',
  'h2{margin:0 0 12px;font-size:18px;line-height:1.3}',
  '.meta{display:flex;flex-wrap:wrap;gap:8px 18px;margin:0;color:var(--muted);font-size:14px}',
  '.scope{margin:12px 0 0;padding:10px 12px;border-radius:8px;background:var(--surface-2);border:1px solid var(--line);font-size:14px}',
  '.notice{padding:12px 14px;border-radius:8px;border-inline-start:4px solid var(--ok-line);background:var(--ok-bg);color:var(--ok-text);font-size:15px}',
  '.notice-error{border-inline-start-color:var(--err-line);background:var(--err-bg);color:var(--err-text)}',
  'form{display:grid;gap:14px}',
  '.grid{display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(min(100%,14rem),1fr))}',
  '.field{display:grid;gap:5px}',
  'label{font-size:14px;font-weight:600}',
  'input,select,textarea{inline-size:100%;min-block-size:44px;padding:9px 11px;border:1px solid var(--line);border-radius:8px;background:var(--bg);color:var(--text);font:inherit}',
  'textarea{min-block-size:96px;resize:vertical}',
  'input:focus-visible,select:focus-visible,textarea:focus-visible,button:focus-visible,a:focus-visible{outline:3px solid var(--accent);outline-offset:2px}',
  '.hint{margin:0;font-size:13px;color:var(--muted)}',
  'button{justify-self:start;min-block-size:44px;padding:0 18px;border:0;border-radius:8px;background:var(--accent);color:var(--accent-ink);font:inherit;font-weight:600;cursor:pointer}',
  'footer{font-size:13px;color:var(--muted);display:flex;flex-wrap:wrap;gap:8px 16px}',
  'a{color:var(--accent);text-underline-offset:2px}',
].join('');

let styleHash: Promise<string> | null = null;

async function styleSrc(): Promise<string> {
  styleHash ??= crypto.subtle.digest('SHA-256', new TextEncoder().encode(STYLE)).then((digest) => {
    const bytes = new Uint8Array(digest);
    let binary = '';
    for (const byte of bytes) {
      binary += String.fromCodePoint(byte);
    }
    return `'sha256-${btoa(binary)}'`;
  });
  return await styleHash;
}

const SAVED_COPY: Readonly<Record<string, string>> = {
  note: 'Field note added to the property record.',
  photo: 'Photo uploaded and attached to the property record.',
  drop: 'Cable run recorded.',
  file: 'File uploaded and attached to the property record.',
};

function optionsHtml(
  options: readonly { readonly value: string; readonly label: string }[],
): string {
  return options
    .map(
      (option) =>
        `<option value="${escapeHtml(option.value)}">${escapeHtml(option.label)}</option>`,
    )
    .join('');
}

/** Respond with a script-free, hash-pinned guest page or error page. */
export async function guestHtmlResponse(
  title: string,
  body: string,
  status: ContentfulStatusCode = HTTP_STATUS.OK,
): Promise<Response> {
  const hash = await styleSrc();
  const html =
    `<!doctype html><html lang="en"><head>` +
    `<meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width, initial-scale=1">` +
    `<meta name="robots" content="noindex, nofollow">` +
    `<title>${escapeHtml(title)}</title>` +
    `<style>${STYLE}</style>` +
    `</head><body><main>${body}</main></body></html>`;
  return new Response(html, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': `default-src 'none'; style-src ${hash}; form-action 'self'; frame-ancestors 'none'; base-uri 'none'`,
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Robots-Tag': 'noindex, nofollow',
    },
  });
}

export function renderGuestRefusedBody(title: string, message: string): string {
  return (
    `<header>` +
    `<h1>${escapeHtml(title)}</h1>` +
    `<p class="hint">${escapeHtml(message)}</p>` +
    `</header>` +
    `<footer><a href="/privacy">Privacy notice</a><a href="/accessibility">Accessibility</a></footer>`
  );
}

export function renderGuestPortalBody(model: GuestPortalModel): string {
  const { brand, propertyName, pass, actionBase, nodes, rooms, saved, error } = model;
  const savedMessage = SAVED_COPY[saved] ?? '';
  const nodeSelect = optionsHtml(nodes);
  const captureForms =
    pass.permissions === 'capture'
      ? renderDropForm(actionBase, rooms) + renderFileForm(actionBase, nodeSelect)
      : '';
  const scopeBlock =
    pass.scopeNote === ''
      ? ''
      : `<p class="scope"><strong>Scope:</strong> ${escapeHtml(pass.scopeNote)}</p>`;
  const countText =
    pass.contributionCount === 1
      ? '1 contribution recorded'
      : `${String(pass.contributionCount)} contributions recorded`;

  return (
    `<header>` +
    `<p class="brand">${escapeHtml(brand)} · Guest contributor pass</p>` +
    `<h1>${escapeHtml(propertyName)}</h1>` +
    `<p class="meta">` +
    `<span>Guest: <strong>${escapeHtml(pass.guestName)}</strong> (<code>${escapeHtml(pass.prefix)}</code>)</span>` +
    `<span>Access: ${escapeHtml(GUEST_PASS_PERMISSION_LABELS[pass.permissions])}</span>` +
    `<span>Expires ${escapeHtml(formatGeneratedAt(pass.expiresAt))}</span>` +
    `<span>${escapeHtml(countText)}</span>` +
    `</p>` +
    scopeBlock +
    `<p class="hint">Submissions are tagged with your guest pass name in the property history. Existing records, passwords, and other properties are not accessible from this link.</p>` +
    `</header>` +
    (savedMessage === ''
      ? ''
      : `<div class="notice" role="status">${escapeHtml(savedMessage)}</div>`) +
    (error === ''
      ? ''
      : `<div class="notice notice-error" role="alert">${escapeHtml(error)}</div>`) +
    `<section aria-labelledby="note-h">` +
    `<h2 id="note-h">Add a field note</h2>` +
    `<form method="post" action="${escapeHtml(`${actionBase}/note`)}">` +
    `<div class="field"><label for="note-target">Attach to</label><select id="note-target" name="target">${nodeSelect}</select></div>` +
    `<div class="field"><label for="note-body">Note</label><textarea id="note-body" name="body" required maxlength="${String(NOTE_MAX_LENGTH)}" placeholder="Document cable routing, wall penetrations, jack labeling, or observations…"></textarea></div>` +
    `<button type="submit">Add field note</button>` +
    `</form>` +
    `</section>` +
    `<section aria-labelledby="photo-h">` +
    `<h2 id="photo-h">Upload a site photo</h2>` +
    `<form method="post" enctype="multipart/form-data" action="${escapeHtml(`${actionBase}/photo`)}">` +
    `<div class="field"><label for="photo-target">Attach to</label><select id="photo-target" name="target">${nodeSelect}</select></div>` +
    `<div class="grid">` +
    `<div class="field"><label for="photo-file">Photo (JPEG, PNG, or WebP, max ${escapeHtml(formatFileSize(PHOTO_MAX_BYTES))})</label><input id="photo-file" name="file" type="file" accept="image/jpeg,image/png,image/webp" required></div>` +
    `<div class="field"><label for="photo-caption">Caption (optional)</label><input id="photo-caption" name="caption" type="text" maxlength="${String(PHOTO_CAPTION_MAX_LENGTH)}" placeholder="e.g., IDF 2B patch panel dressed"></div>` +
    `</div>` +
    `<button type="submit">Upload photo</button>` +
    `</form>` +
    `</section>` +
    captureForms +
    `<footer>` +
    `<span>Temporary link scoped only to ${escapeHtml(propertyName)}.</span>` +
    `<a href="/privacy">Privacy notice</a>` +
    `<a href="/accessibility">Accessibility</a>` +
    `</footer>`
  );
}

function renderDropForm(actionBase: string, rooms: readonly GuestRoomOption[]): string {
  if (rooms.length === 0) {
    return (
      `<section aria-labelledby="drop-h">` +
      `<h2 id="drop-h">Record a cable run</h2>` +
      `<p class="hint">This property has no rooms yet, so a cable run has nowhere to go. Ask whoever sent you this link to add its rooms.</p>` +
      `</section>`
    );
  }
  const roomSelect = optionsHtml(rooms.map((room) => ({ value: room.id, label: room.label })));
  const cableSelect = optionsHtml(
    CABLE_TYPES.map((type) => ({ value: type, label: CABLE_TYPE_LABELS[type] })),
  );
  return (
    `<section aria-labelledby="drop-h">` +
    `<h2 id="drop-h">Record a cable run</h2>` +
    `<form method="post" action="${escapeHtml(`${actionBase}/drop`)}">` +
    `<div class="grid">` +
    `<div class="field"><label for="drop-room">Room</label><select id="drop-room" name="roomId">${roomSelect}</select></div>` +
    `<div class="field"><label for="drop-label">Run label</label><input id="drop-label" name="label" type="text" required maxlength="100" placeholder="e.g., PP1-014"></div>` +
    `<div class="field"><label for="drop-cable">Cable type</label><select id="drop-cable" name="cableType">${cableSelect}</select></div>` +
    `<div class="field"><label for="drop-end">Destination / faceplate</label><input id="drop-end" name="toLabel" type="text" maxlength="120" placeholder="e.g., Exam 4 wall jack A"></div>` +
    `</div>` +
    `<div class="field"><label for="drop-notes">Notes (optional)</label><input id="drop-notes" name="notes" type="text" maxlength="400" placeholder="Slack loop, pathway, or pull notes"></div>` +
    `<button type="submit">Record cable run</button>` +
    `</form>` +
    `</section>`
  );
}

function renderFileForm(actionBase: string, nodeSelect: string): string {
  const kindSelect = optionsHtml(
    GUEST_ALLOWED_ATTACHMENT_KINDS.map((kind) => ({
      value: kind,
      label: ATTACHMENT_KIND_NAMES[kind],
    })),
  );
  return (
    `<section aria-labelledby="file-h">` +
    `<h2 id="file-h">Upload a test result or plan file</h2>` +
    `<form method="post" enctype="multipart/form-data" action="${escapeHtml(`${actionBase}/file`)}">` +
    `<div class="grid">` +
    `<div class="field"><label for="file-target">Attach to</label><select id="file-target" name="target">${nodeSelect}</select></div>` +
    `<div class="field"><label for="file-kind">File kind</label><select id="file-kind" name="kind">${kindSelect}</select></div>` +
    `</div>` +
    `<div class="grid">` +
    `<div class="field"><label for="file-input">File (PDF, CSV, FLW, TXT, JSON, image — max ${escapeHtml(formatFileSize(ATTACHMENT_MAX_BYTES))})</label><input id="file-input" name="file" type="file" required></div>` +
    `<div class="field"><label for="file-title">Title (optional)</label><input id="file-title" name="title" type="text" maxlength="120" placeholder="e.g., Fluke DSX Level 2 report"></div>` +
    `</div>` +
    `<button type="submit">Upload file</button>` +
    `</form>` +
    `</section>`
  );
}
