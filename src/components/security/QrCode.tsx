// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { renderSVG } from 'uqr';

interface QrCodeProps {
  /** What the code encodes: an otpauth:// link for an authenticator app. */
  readonly value: string;
  /** What a screen reader says instead of the picture. */
  readonly label: string;
  readonly className?: string | undefined;
}

// Pixels per module of the drawn code; 4 keeps a 20-byte secret's code
// readable by a phone camera at the sheet's width.
const PIXEL_SIZE = 4;

/**
 * A QR code drawn on the client as an inline SVG image (a data: URL, which
 * the app's Content-Security-Policy allows for images). The value never
 * leaves the page: nothing is fetched to draw it.
 */
export function QrCode({ value, label, className }: QrCodeProps) {
  const svg = renderSVG(value, { ecc: 'M', pixelSize: PIXEL_SIZE });
  return (
    <img
      className={className}
      alt={label}
      src={`data:image/svg+xml;utf8,${encodeURIComponent(svg)}`}
    />
  );
}
