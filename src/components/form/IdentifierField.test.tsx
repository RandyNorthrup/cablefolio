// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { IdentifierField } from './IdentifierField.tsx';
import type { NamingType } from '../../../shared/naming.ts';

describe('IdentifierField', () => {
  it.each<[NamingType, string]>([
    ['client', 'CL01'],
    ['room', 'RM01'],
    ['rack', 'RK01'],
    ['switch', 'SW01'],
    ['drop', 'DR01'],
  ])('gives a %s an example of its own kind', (type, example) => {
    render(<IdentifierField type={type} value="" onChange={vi.fn()} />);
    expect(screen.getByLabelText('Short ID')).toHaveAccessibleDescription(
      `Leave blank and the next one is made for you. Short, with no spaces or slashes: ${example}.`,
    );
  });
});
