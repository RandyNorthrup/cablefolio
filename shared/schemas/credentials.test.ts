// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import * as z from 'zod/mini';
import {
  changedCredentialLabels,
  credentialsSchema,
  EMPTY_CREDENTIALS,
  hasAnyCredential,
} from './credentials.ts';

const full = {
  ...EMPTY_CREDENTIALS,
  username: 'admin',
  password: 'pw',
  sshUsername: 'root',
  sshPort: '2222',
};

describe('credentialsSchema', () => {
  it('takes a blank SSH port as the default and refuses one out of range', () => {
    expect(z.safeParse(credentialsSchema, full).success).toBe(true);
    expect(z.safeParse(credentialsSchema, EMPTY_CREDENTIALS).success).toBe(true);
    expect(z.safeParse(credentialsSchema, { ...full, sshPort: '0' }).success).toBe(false);
    expect(z.safeParse(credentialsSchema, { ...full, sshPort: '65536' }).success).toBe(false);
    expect(z.safeParse(credentialsSchema, { ...full, sshPort: 'ssh' }).success).toBe(false);
    expect(z.safeParse(credentialsSchema, { ...full, extra: 'x' }).success).toBe(true);
  });
});

describe('changedCredentialLabels and hasAnyCredential', () => {
  it('names changed fields in form order, never values, and knows an empty record', () => {
    expect(changedCredentialLabels(full, { ...full, password: 'new', sshPort: '' })).toEqual([
      'Password',
      'SSH port',
    ]);
    expect(changedCredentialLabels(full, full)).toEqual([]);
    expect(hasAnyCredential(EMPTY_CREDENTIALS)).toBe(false);
    expect(hasAnyCredential({ ...EMPTY_CREDENTIALS, notes: 'PIN 1234' })).toBe(true);
  });
});
