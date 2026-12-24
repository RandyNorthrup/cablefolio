// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { dropOrigins as origins } from '../../test-utils/drops.ts';
import { IDS } from '../../test-utils/fixtures.ts';
import { fakeMutation } from '../../test-utils/mutation.ts';
import { DropBatchForm } from './DropBatchForm.tsx';
import type { DropBatchInput } from '../../../shared/schemas/drop-batch.ts';
import type { FormMutation } from '../form/use-submit.ts';

function renderForm(mutation: FormMutation<DropBatchInput>) {
  render(
    <DropBatchForm
      origins={origins}
      portsFor={(itemId) => (itemId === IDS.panel ? [5, 6, 7, 8] : [])}
      mutation={mutation}
      submitLabel="Add runs"
      onSaved={vi.fn()}
    />,
  );
}

describe('DropBatchForm', () => {
  it('previews the first labels and the last as the pattern, start, count, and padding change', () => {
    renderForm(fakeMutation<DropBatchInput>());
    const preview = screen.getByTestId('batch-preview');
    expect(preview).toHaveTextContent('Makes PP1-01, PP1-02, PP1-03, … PP1-24');
    fireEvent.change(screen.getByLabelText('Label pattern'), { target: { value: 'Desk-{n}' } });
    fireEvent.change(screen.getByLabelText('Start at'), { target: { value: '9' } });
    fireEvent.change(screen.getByLabelText('How many'), { target: { value: '3' } });
    fireEvent.change(screen.getByLabelText('Pad numbers to'), { target: { value: '0' } });
    expect(preview).toHaveTextContent('Makes Desk-9, Desk-10, Desk-11');
    expect(preview).not.toHaveTextContent('…');
  });

  it('says so instead of previewing when the pattern has nothing that counts', () => {
    const mutation = fakeMutation<DropBatchInput>();
    renderForm(mutation);
    fireEvent.change(screen.getByLabelText('Label pattern'), { target: { value: 'PP1-01' } });
    expect(screen.getByTestId('batch-preview')).toHaveTextContent('Fix the fields above');
    fireEvent.submit(screen.getByRole('form', { name: 'Add runs' }));
    expect(mutation.calls).toHaveLength(0);
    expect(screen.getByRole('alert')).toHaveTextContent('{n} or {port}');
  });

  it('sends the batch with the origin and its first port, and previews the port labels', () => {
    const mutation = fakeMutation<DropBatchInput>();
    renderForm(mutation);
    fireEvent.change(screen.getByLabelText('Label pattern'), { target: { value: 'A-{port}' } });
    fireEvent.change(screen.getByLabelText('How many'), { target: { value: '4' } });
    expect(screen.queryByLabelText('First run lands on port')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Comes from'), {
      target: { value: `item:${IDS.panel}` },
    });
    fireEvent.change(screen.getByLabelText('First run lands on port'), { target: { value: '5' } });
    expect(screen.getByTestId('batch-preview')).toHaveTextContent('Makes A-05, A-06, A-07, … A-08');
    fireEvent.change(screen.getByLabelText('Color on the map'), { target: { value: 'red' } });
    fireEvent.submit(screen.getByRole('form', { name: 'Add runs' }));
    expect(mutation.calls[0]).toEqual({
      pattern: 'A-{port}',
      start: 1,
      count: 4,
      padding: 2,
      cableType: 'cat6',
      terminationType: 'rj45_keystone',
      lengthUnit: 'ft',
      fromNode: { type: 'item', id: IDS.panel, port: 5 },
      color: 'red',
      status: 'active',
    });
    // A room origin has no ports, so the port field goes and the origin is sent without one.
    fireEvent.change(screen.getByLabelText('Comes from'), {
      target: { value: `room:${IDS.room}` },
    });
    fireEvent.change(screen.getByLabelText('Label pattern'), { target: { value: 'R-{n}' } });
    expect(screen.queryByLabelText('First run lands on port')).not.toBeInTheDocument();
    fireEvent.submit(screen.getByRole('form', { name: 'Add runs' }));
    expect(mutation.calls[1]?.fromNode).toEqual({ type: 'room', id: IDS.room, port: null });
  });
});
