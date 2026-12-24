// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { displayPortName, normalizePortName, portNameProblem } from './port-names.ts';

describe('port name rules', () => {
  it('normalizes a name to trimmed upper-case', () => {
    expect(normalizePortName('  sw1 ')).toBe('SW1');
    expect(normalizePortName('Gi0/1')).toBe('GI0/1');
  });

  it('accepts a good name and refuses a blank, long, lower-case, or duplicate one', () => {
    expect(portNameProblem('SW1', ['SW2'])).toBeNull();
    expect(portNameProblem('', [])).toMatch(/required/iu);
    expect(portNameProblem('SW123456789', [])).toMatch(/at most/iu);
    expect(portNameProblem('sw1', [])).toMatch(/upper-case/iu);
    // Uniqueness ignores case, so a lower-case duplicate is still a clash.
    expect(portNameProblem('SW1', ['SW2', 'sw1'])).toMatch(/already named/iu);
  });

  it('shows a short name in full and a long one with an ellipsis', () => {
    expect(displayPortName('SW1')).toBe('SW1');
    expect(displayPortName('SWITCH')).toBe('SWIT…');
  });
});
