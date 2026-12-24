// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { encode } from 'uqr';
import { describe, expect, it } from 'vitest';
import { REPORT_QR_QUIET_MODULES } from '../../shared/constants.ts';
import { nodeQr, nodeUrl, qrSvg } from './qr.ts';

// The report's QR codes: the node's page address, the one its sticker holds,
// drawn as a named inline SVG; nothing at all for a copy given no origin.

const ORIGIN = 'https://map.example.test';
const ID = '00000000-0000-4000-8000-0000000000aa';

describe('report QR codes', () => {
  it('encodes the node’s own page, the address its label sticker holds', () => {
    expect(nodeUrl(ORIGIN, 'room', ID)).toBe(`${ORIGIN}/rooms/${ID}`);
    expect(nodeUrl(ORIGIN, 'rack', ID)).toBe(`${ORIGIN}/racks/${ID}`);
    expect(nodeUrl(ORIGIN, 'item', ID)).toBe(`${ORIGIN}/items/${ID}`);
  });

  it('draws the code as a named SVG with the quiet zone, one unit per module', () => {
    const url = nodeUrl(ORIGIN, 'item', ID);
    const svg = qrSvg(url, 'QR code to open Core <switch>');
    const { size, data } = encode(url, { ecc: 'M', border: REPORT_QR_QUIET_MODULES });
    expect(
      svg.startsWith(
        `<svg class="qr" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${String(size)} ${String(size)}" role="img" aria-label="QR code to open Core &lt;switch&gt;"`,
      ),
    ).toBe(true);
    expect(svg).toContain('<title>QR code to open Core &lt;switch&gt;</title>');
    expect(svg).not.toContain('<switch>');
    // One square per dark module, none in the quiet zone.
    const dark = data.flat().filter(Boolean).length;
    expect(svg.match(/h1v1h-1z/gu)).toHaveLength(dark);
    expect(data[0]?.some(Boolean)).toBe(false);
    expect(svg).not.toContain('M0,0h1');
  });

  it('draws nothing for a copy that is given no origin', () => {
    expect(nodeQr('', 'room', ID, 'Closet')).toBe('');
    expect(nodeQr(ORIGIN, 'room', ID, 'Closet')).toContain('aria-label="QR code to open Closet"');
  });
});
