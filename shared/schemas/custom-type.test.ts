// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { customFieldsFixture } from '../test-fixtures.ts';
import {
  customFieldsCompatible,
  customTypeInputSchema,
  customValueIssues,
  customValuesSchema,
  customValueText,
} from './custom-type.ts';

const fields = customFieldsFixture();
describe('custom asset contracts', () => {
  it('validates every typed value, including false and negative numbers', () => {
    expect(
      customValueIssues(fields, { provider: 'ISP', enabled: false, speed: '100' }),
      'Custom number fields must reject text',
    ).toContain('Speed: expected number');
    expect(
      customValueIssues(fields, {
        provider: 'ISP',
        speed: -2.5,
        renewal: '2028-02-29',
        tier: 'Pro',
        website: 'https://example.com/path',
        enabled: false,
      }),
    ).toEqual([]);
    expect(
      customValueIssues(fields, {
        provider: '',
        speed: '100',
        renewal: '2027-02-29',
        tier: 'Unknown',
        website: 'javascript:alert(1)',
        enabled: 'false',
        unknown: 'x',
      }),
    ).toEqual([
      'Unknown custom field: unknown',
      'Provider: required',
      'Speed: expected number',
      'Renewal: expected date',
      'Tier: expected choice',
      'Website: expected url',
      'Enabled: expected boolean',
    ]);
    expect(customValueIssues(fields, {})).toEqual(['Provider: required', 'Enabled: required']);
    for (const scheme of ['data:text/html,x', 'file:///tmp/x', 'ftp://example.com'])
      expect(
        customValueIssues(fields, { provider: 'ISP', enabled: true, website: scheme }),
      ).toEqual(['Website: expected url']);
    expect(customValuesSchema.safeParse({ speed: Number.NaN }).success).toBe(false);
    expect(customValuesSchema.safeParse({ speed: Infinity }).success).toBe(false);
  });
  it('refuses ambiguous field definitions and preserves stable keys', () => {
    const valid = { name: 'Internet', target: 'record', fields };
    expect(customTypeInputSchema.safeParse(valid).success).toBe(true);
    for (const changed of [
      [],
      [...fields, fields[0]],
      [{ ...fields[0], key: '__proto__' }],
      [{ ...fields[0], options: ['x'] }],
      [{ ...fields[3], options: ['Pro', 'Pro'] }],
    ])
      expect(customTypeInputSchema.safeParse({ ...valid, fields: changed }).success).toBe(false);
    expect(customTypeInputSchema.safeParse({ ...valid, target: 'credential' }).success).toBe(false);
    for (const key of ['__proto__', 'constructor', 'toString', 'hasOwnProperty']) {
      expect(customValuesSchema.safeParse(Object.fromEntries([[key, 'value']])).success).toBe(
        false,
      );
      expect(
        customTypeInputSchema.safeParse({ ...valid, fields: [{ ...fields[0], key }] }).success,
      ).toBe(false);
    }
  });
  it('allows compatible field extensions and rejects reinterpreting old values', () => {
    expect(
      customFieldsCompatible(
        fields,
        fields.map((field) => ({ ...field, label: `${field.label} label`, required: false })),
      ),
    ).toBe(true);
    expect(
      customFieldsCompatible(fields, [
        ...fields,
        { key: 'notes', label: 'Notes', kind: 'text', required: false, options: [] },
      ]),
    ).toBe(true);
    expect(customFieldsCompatible(fields, fields.slice(1))).toBe(false);
    expect(
      customFieldsCompatible(
        fields,
        fields.map((field) => (field.key === 'speed' ? { ...field, kind: 'text' } : field)),
      ),
    ).toBe(false);
    expect(
      customFieldsCompatible(
        fields,
        fields.map((field) => (field.key === 'speed' ? { ...field, required: true } : field)),
      ),
    ).toBe(false);
    expect(
      customFieldsCompatible(
        fields,
        fields.map((field) => (field.key === 'tier' ? { ...field, options: ['Pro'] } : field)),
      ),
    ).toBe(false);
  });
  it('displays true, false, numbers, and text without losing false or zero', () => {
    expect([true, false, 0, 'WAN'].map((value) => customValueText(value))).toEqual([
      'Yes',
      'No',
      '0',
      'WAN',
    ]);
  });
});
