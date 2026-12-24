// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { encode } from 'uqr';
import { REPORT_QR_QUIET_MODULES } from '../../shared/constants.ts';
import { nodeHref } from '../../shared/navigation.ts';
import { escapeHtml } from './escape.ts';
import type { NodeType } from '../../shared/schemas/common.ts';

// A QR code beside each room, rack, and device heading of the printed report,
// so the binder left in the telecom room opens the live record with a phone: the
// code holds the node's page address, the same address its sticker on the
// labels page holds (worker/routes/csv.ts, the labels CSV). It is drawn here as
// inline SVG from the encoded modules — no image to fetch, no script, nothing
// the report's Content-Security-Policy does not already allow — with a role and
// a name so a screen reader says what it is, and sized for print by the
// stylesheet. Only the team's own copy carries codes: a share link's or a
// portal account's copy is read by someone who cannot open the team's pages, so
// the report builder is given no address to encode for them.

/** The page address a node's code opens: the app's origin and the node's own path. */
export function nodeUrl(origin: string, type: NodeType, id: string): string {
  return `${origin}${nodeHref(type, id)}`;
}

/**
 * The code as an SVG element: one dark square per set module on a white
 * ground with the standard quiet zone, one unit per module, so it scales to
 * whatever size the stylesheet prints it at without blurring.
 */
export function qrSvg(url: string, label: string): string {
  const code = encode(url, { ecc: 'M', border: REPORT_QR_QUIET_MODULES });
  const squares = code.data
    .flatMap((row, y) => row.map((dark, x) => (dark ? `M${String(x)},${String(y)}h1v1h-1z` : '')))
    .join('');
  const size = String(code.size);
  const name = escapeHtml(label);
  return `<svg class="qr" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" role="img" aria-label="${name}" shape-rendering="crispEdges"><title>${name}</title><rect width="${size}" height="${size}" fill="#fff"/><path fill="#000" d="${squares}"/></svg>`;
}

/** The code for one node's heading, or nothing when this copy carries no codes ('' origin). */
export function nodeQr(origin: string, type: NodeType, id: string, name: string): string {
  return origin === '' ? '' : qrSvg(nodeUrl(origin, type, id), `QR code to open ${name}`);
}
