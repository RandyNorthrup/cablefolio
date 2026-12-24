// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { type VaultEntryInput } from '../../../shared/schemas/vault.ts';
import { type FormMutation } from '../form/use-submit.ts';
import { VaultForm } from './VaultForm.tsx';

// The vault entry form in isolation: the category picker, the show/hide
// secrets toggle that unmasks the password and seed fields, local validation,
// and the payload it sends. Vault.test.tsx drives it through the client page;
// this pins the branches that page flow does not reach.

const EMPTY: VaultEntryInput = {
  label: '',
  category: 'other',
  username: '',
  password: '',
  totpSeed: '',
  notes: '',
};

/** A mutation that records what it was asked to save and reports success. */
function fakeMutation(): FormMutation<VaultEntryInput> & { readonly calls: VaultEntryInput[] } {
  const calls: VaultEntryInput[] = [];
  return {
    calls,
    isPending: false,
    mutate(variables, options) {
      calls.push(variables);
      options?.onSuccess?.();
    },
  };
}

function renderForm() {
  const mutation = fakeMutation();
  const onSaved = vi.fn();
  const onCancel = vi.fn();
  render(<VaultForm initial={EMPTY} mutation={mutation} onSaved={onSaved} onCancel={onCancel} />);
  return { mutation, onSaved, onCancel };
}

describe('VaultForm', () => {
  it('shows and hides the sealed secret fields together', () => {
    renderForm();
    const password = screen.getByLabelText('Password');
    const seed = screen.getByLabelText('One-time-code seed');
    // Sealed fields start masked.
    expect(password).toHaveAttribute('type', 'password');
    expect(seed).toHaveAttribute('type', 'password');
    fireEvent.click(screen.getByRole('button', { name: 'Show secrets' }));
    expect(password).toHaveAttribute('type', 'text');
    expect(seed).toHaveAttribute('type', 'text');
    // The toggle flips back.
    fireEvent.click(screen.getByRole('button', { name: 'Hide secrets' }));
    expect(password).toHaveAttribute('type', 'password');
  });

  it('changes the category and saves the whole entry', () => {
    const { mutation, onSaved } = renderForm();
    fireEvent.change(screen.getByLabelText('Label'), { target: { value: 'Registrar login' } });
    fireEvent.change(screen.getByLabelText('Category'), { target: { value: 'registrar' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'a-secret' } });
    fireEvent.submit(screen.getByRole('form', { name: 'Vault entry' }));
    expect(mutation.calls).toHaveLength(1);
    expect(mutation.calls[0]).toMatchObject({
      label: 'Registrar login',
      category: 'registrar',
      password: 'a-secret',
    });
    expect(onSaved).toHaveBeenCalled();
  });

  it('refuses to save without a label', () => {
    const { mutation, onSaved } = renderForm();
    fireEvent.submit(screen.getByRole('form', { name: 'Vault entry' }));
    expect(mutation.calls).toHaveLength(0);
    expect(onSaved).not.toHaveBeenCalled();
    // The empty required label is flagged inline.
    expect(screen.getByRole('alert')).toBeInTheDocument();
  });
});
