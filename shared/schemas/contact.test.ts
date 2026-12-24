// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import * as z from 'zod/mini';
import {
  CONTACT_NAME_MAX_LENGTH,
  CONTACT_ROLE_MAX_LENGTH,
  PHONE_MAX_LENGTH,
} from '../constants.ts';
import { contactInputSchema, contactPatchSchema } from './contact.ts';

const input = { name: 'Ana Ruiz', role: 'Owner', phone: '555-0100', email: 'ana@x.test' };

/** One character past a limit. */
function over(length: number): string {
  return 'x'.repeat(length + 1);
}

describe('contactInputSchema', () => {
  it('trims the name and role, needs a name, and defaults preferred to off', () => {
    expect(z.parse(contactInputSchema, { ...input, name: '  Ana  ', role: ' Owner ' })).toEqual({
      ...input,
      name: 'Ana',
      preferred: false,
    });
    expect(z.parse(contactInputSchema, { ...input, preferred: true }).preferred).toBe(true);
    expect(z.safeParse(contactInputSchema, { ...input, name: ' '.repeat(3) }).success).toBe(false);
    expect(
      z.safeParse(contactInputSchema, { ...input, role: '', phone: '', email: '' }).success,
    ).toBe(true);
  });

  it('bounds the name, role, and phone, and takes only a blank or a real email', () => {
    expect(
      z.safeParse(contactInputSchema, { ...input, name: over(CONTACT_NAME_MAX_LENGTH) }).success,
    ).toBe(false);
    expect(
      z.safeParse(contactInputSchema, { ...input, role: over(CONTACT_ROLE_MAX_LENGTH) }).success,
    ).toBe(false);
    expect(
      z.safeParse(contactInputSchema, { ...input, phone: over(PHONE_MAX_LENGTH) }).success,
    ).toBe(false);
    expect(z.safeParse(contactInputSchema, { ...input, email: 'not-an-address' }).success).toBe(
      false,
    );
  });
});

describe('contactPatchSchema', () => {
  it('takes any subset and leaves the rest alone, never filling the preferred default in', () => {
    expect(z.parse(contactPatchSchema, {})).toEqual({});
    expect(z.parse(contactPatchSchema, { phone: '555-0199' })).toEqual({ phone: '555-0199' });
    expect(z.safeParse(contactPatchSchema, { name: '' }).success).toBe(false);
    expect(z.safeParse(contactPatchSchema, { preferred: 'yes' }).success).toBe(false);
  });
});
