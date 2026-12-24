// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import * as z from 'zod/mini';
import { SECRET_MAX_LENGTH } from '../constants.ts';
import {
  changedVaultLabels,
  splitVaultInput,
  VAULT_CATEGORIES,
  VAULT_CATEGORY_LABELS,
  type VaultEntryInput,
  vaultEntryInputSchema,
} from './vault.ts';

// The client vault's wire shapes: what a create/replace body must be, how it
// splits into plain metadata and a sealable secret, and how an edit is named
// by field label without ever naming a value.

const valid: VaultEntryInput = {
  label: 'Spectrum portal',
  category: 'isp',
  username: 'ops@acme.example',
  password: 'a-secret',
  totpSeed: 'JBSWY3DPEHPK3PXP',
  notes: 'On the ops mailbox',
};

describe('vaultEntryInputSchema', () => {
  it('accepts a full entry and a blank-secret entry', () => {
    expect(z.safeParse(vaultEntryInputSchema, valid).success).toBe(true);
    expect(
      z.safeParse(vaultEntryInputSchema, {
        ...valid,
        password: '',
        totpSeed: '',
        notes: '',
      }).success,
    ).toBe(true);
  });

  it('trims and requires a label', () => {
    expect(z.safeParse(vaultEntryInputSchema, { ...valid, label: '' }).success).toBe(false);
    const parsed = z.parse(vaultEntryInputSchema, { ...valid, label: '  Padded  ' });
    expect(parsed.label).toBe('Padded');
  });

  it('rejects an unknown category', () => {
    expect(z.safeParse(vaultEntryInputSchema, { ...valid, category: 'bank' }).success).toBe(false);
  });

  it('accepts a base32 seed in any case, with spaces or padding, and rejects other text', () => {
    for (const totpSeed of ['jbswy3dpehpk3pxp', 'JBSW Y3DP EHPK 3PXP', 'MFRGG===', '']) {
      expect(z.safeParse(vaultEntryInputSchema, { ...valid, totpSeed }).success).toBe(true);
    }
    expect(z.safeParse(vaultEntryInputSchema, { ...valid, totpSeed: 'not-base32!' }).success).toBe(
      false,
    );
  });

  it('bounds the password by the shared secret length', () => {
    expect(
      z.safeParse(vaultEntryInputSchema, { ...valid, password: 'x'.repeat(SECRET_MAX_LENGTH + 1) })
        .success,
    ).toBe(false);
  });
});

describe('splitVaultInput', () => {
  it('separates the plain metadata from the sealable secret', () => {
    expect(splitVaultInput(valid)).toEqual({
      meta: { label: 'Spectrum portal', category: 'isp', username: 'ops@acme.example' },
      secret: { password: 'a-secret', totpSeed: 'JBSWY3DPEHPK3PXP', notes: 'On the ops mailbox' },
    });
  });
});

describe('changedVaultLabels', () => {
  const combined = { ...splitVaultInput(valid).meta, ...splitVaultInput(valid).secret };

  it('names each changed field by its label, and nothing for a no-op', () => {
    expect(changedVaultLabels(combined, combined)).toEqual([]);
    expect(changedVaultLabels(combined, { ...combined, label: 'New', password: 'other' })).toEqual([
      'Label',
      'Password',
    ]);
    expect(changedVaultLabels(combined, { ...combined, totpSeed: 'NEWSEED22' })).toEqual([
      'One-time-code seed',
    ]);
  });

  it('never carries a value, only labels', () => {
    const labels = changedVaultLabels(combined, { ...combined, password: 'super-secret-value' });
    expect(labels.join(' ')).not.toContain('super-secret-value');
  });
});

describe('VAULT_CATEGORY_LABELS', () => {
  it('names every category', () => {
    for (const category of VAULT_CATEGORIES) {
      expect(VAULT_CATEGORY_LABELS[category]).toBeTruthy();
    }
  });
});
