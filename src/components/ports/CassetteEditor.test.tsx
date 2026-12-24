// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { CassetteEditor } from './CassetteEditor.tsx';
import type { Cassette } from '../../../shared/item-types.ts';

describe('CassetteEditor', () => {
  const cassettes: Cassette[] = [{ id: 'a', name: 'Voice', portCount: 6, connector: 'RJ45' }];

  it('shows the panel’s cassettes and the ports they add up to', () => {
    render(<CassetteEditor cassettes={cassettes} onSave={vi.fn()} pending={false} />);
    expect(screen.getByLabelText('Cassette 1 name')).toHaveValue('Voice');
    expect(screen.getByLabelText('Cassette 1 ports')).toHaveValue('6');
    // The connector is a field box like the name and ports beside it, not a bare chevron.
    expect(screen.getByLabelText('Cassette 1 connector').className).toContain('input');
    expect(screen.getByText(/1 cassette · 6 ports together/u)).toBeInTheDocument();
    // Nothing to save until something changes.
    expect(screen.getByRole('button', { name: 'Save cassettes' })).toBeDisabled();
  });

  it('adds and removes cassettes and saves the typed list', () => {
    const onSave = vi.fn();
    render(<CassetteEditor cassettes={cassettes} onSave={onSave} pending={false} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add cassette' }));
    fireEvent.change(screen.getByLabelText('Cassette 2 name'), { target: { value: 'Fiber' } });
    fireEvent.change(screen.getByLabelText('Cassette 2 ports'), { target: { value: '12' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save cassettes' }));
    expect(onSave).toHaveBeenCalledTimes(1);
    const saved = onSave.mock.calls[0]?.[0] as readonly Cassette[];
    expect(saved).toHaveLength(2);
    expect(saved[1]).toMatchObject({ name: 'Fiber', portCount: 12 });
    // Removing a cassette leaves a flat panel.
    fireEvent.click(screen.getByRole('button', { name: 'Remove cassette 2' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove cassette 1' }));
    expect(screen.getByText(/add cassettes to build it from modules/u)).toBeInTheDocument();
  });

  it('floors a blank or zero port count to one port', () => {
    const onSave = vi.fn();
    render(<CassetteEditor cassettes={cassettes} onSave={onSave} pending={false} />);
    fireEvent.change(screen.getByLabelText('Cassette 1 ports'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save cassettes' }));
    expect((onSave.mock.calls[0]?.[0] as readonly Cassette[])[0]?.portCount).toBe(1);
  });
});
