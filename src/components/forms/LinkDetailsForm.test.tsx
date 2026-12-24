// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { indexClient } from '../../../shared/connections.ts';
import { connection, drop, IDS, tree } from '../../test-utils/fixtures.ts';
import { fakeMutation } from '../../test-utils/mutation.ts';
import { LinkDetailsForm } from './LinkDetailsForm.tsx';
import type { Connection, ConnectionPatch } from '../../../shared/schemas/connection.ts';

// Editing a link's details: a direct patch cord records its own
// cable and verdict; a link carried over a run names the run and leaves the
// cable to it, sending only what the link itself owns.

const index = indexClient(tree);

function renderForm(link: Connection) {
  const mutation = fakeMutation<ConnectionPatch>();
  render(<LinkDetailsForm connection={link} index={index} mutation={mutation} onSaved={vi.fn()} />);
  return mutation;
}

describe('LinkDetailsForm', () => {
  it('opens a direct link with its details, and sends the cable and verdict it owns', () => {
    const mutation = renderForm({ ...connection, label: 'PC-1', linkStatus: 'planned' });
    const form = screen.getByRole('form', { name: 'Save link' });
    expect(within(form).getByLabelText('Label')).toHaveValue('PC-1');
    expect(within(form).getByLabelText('Status')).toHaveValue('planned');
    expect(within(form).getByLabelText('Cable type')).toHaveValue('');
    fireEvent.change(within(form).getByLabelText('Status'), { target: { value: 'connected' } });
    fireEvent.change(within(form).getByLabelText('Cable type'), { target: { value: 'cat6a' } });
    fireEvent.change(within(form).getByLabelText('Length'), { target: { value: '2.5' } });
    fireEvent.change(within(form).getByLabelText('Tested on'), {
      target: { value: '2026-09-10' },
    });
    fireEvent.change(within(form).getByLabelText('Result'), { target: { value: 'pass' } });
    fireEvent.submit(form);
    expect(mutation.calls[0]).toEqual({
      label: 'PC-1',
      linkStatus: 'connected',
      notes: '',
      cableType: 'cat6a',
      color: null,
      lengthValue: 2.5,
      lengthUnit: 'ft',
      testedOn: '2026-09-10',
      testResult: 'pass',
    });
  });

  it('names the run a carried link travels over and sends only label, status, and notes', () => {
    const mutation = renderForm({ ...connection, dropId: IDS.drop });
    const form = screen.getByRole('form', { name: 'Save link' });
    expect(within(form).queryByLabelText('Cable type')).not.toBeInTheDocument();
    expect(within(form).queryByLabelText('Tested on')).not.toBeInTheDocument();
    expect(within(form).getByRole('link', { name: drop.label })).toHaveAttribute(
      'href',
      `/drops/${drop.id}`,
    );
    expect(form).toHaveTextContent('Cable, color, length, and test come from the run D-01');
    fireEvent.change(within(form).getByLabelText('Notes'), { target: { value: 'Patched Monday' } });
    fireEvent.submit(form);
    expect(mutation.calls[0]).toEqual({
      label: '',
      linkStatus: 'connected',
      notes: 'Patched Monday',
    });
  });
});
