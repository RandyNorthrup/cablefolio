// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ColorSwatch } from './ColorSwatch.tsx';

describe('ColorSwatch', () => {
  it('names the color for assistive tech and carries it as a tooltip', () => {
    render(<ColorSwatch color="green" />);
    const swatch = screen.getByRole('img', { name: 'Green link' });
    expect(swatch).toHaveAttribute('data-tooltip', 'Green');
  });
});
