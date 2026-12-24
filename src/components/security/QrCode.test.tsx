// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { QrCode } from './QrCode.tsx';

describe('QrCode', () => {
  it('draws the value as an inline SVG image with an accessible name', () => {
    render(<QrCode value="otpauth://totp/Project%20Map:randy?secret=ABC" label="Scan this" />);
    const image = screen.getByRole('img', { name: 'Scan this' });
    const src = image.getAttribute('src') ?? '';
    expect(src.startsWith('data:image/svg+xml;utf8,')).toBe(true);
    const svg = decodeURIComponent(src.slice('data:image/svg+xml;utf8,'.length));
    expect(svg).toContain('<svg');
    expect(svg).not.toContain('<script');
    expect(svg).not.toContain('href');
  });

  it('draws a different picture for a different value', () => {
    const { unmount } = render(<QrCode value="one" label="A" />);
    const first = screen.getByRole('img', { name: 'A' }).getAttribute('src');
    unmount();
    render(<QrCode value="two" label="B" />);
    expect(screen.getByRole('img', { name: 'B' }).getAttribute('src')).not.toBe(first);
  });
});
