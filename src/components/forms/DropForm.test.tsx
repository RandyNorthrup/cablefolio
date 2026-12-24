// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { formatDay } from '../../../shared/date-format.ts';
import { dropOrigins as origins } from '../../test-utils/drops.ts';
import { drop, IDS } from '../../test-utils/fixtures.ts';
import { fakeMutation } from '../../test-utils/mutation.ts';
import { DropForm } from './DropForm.tsx';
import type { CableDropInput } from '../../../shared/schemas/cable-drop.ts';
import type { CableReading } from '../../../shared/schemas/cable-reading.ts';
import type { FormMutation } from '../form/use-submit.ts';

const destinations = [
  { type: 'item' as const, id: IDS.ap, label: 'Access point: AP Front' },
  { type: 'item' as const, id: IDS.switchItem, label: 'Switch: Core (Rack 1)' },
];

function renderForm(
  mutation: FormMutation<CableDropInput>,
  portsFor?: (itemId: string) => readonly number[],
  reachable: typeof destinations = destinations,
) {
  render(
    <DropForm
      origins={origins}
      destinations={reachable}
      portsFor={portsFor}
      mutation={mutation}
      submitLabel="Add cable run"
      onSaved={vi.fn()}
    />,
  );
}

describe('DropForm', () => {
  it('offers the free landing ports of a panel or switch the run comes from', () => {
    const mutation = fakeMutation<CableDropInput>();
    renderForm(mutation, (itemId) => (itemId === IDS.panel ? [1, 2] : []));
    fireEvent.change(screen.getByLabelText('Label'), { target: { value: 'D-02' } });
    expect(screen.queryByLabelText('Lands on port')).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Comes from'), {
      target: { value: `item:${IDS.panel}` },
    });
    const port = screen.getByLabelText('Lands on port');
    expect(
      within(port)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['No port', 'Port 1', 'Port 2']);
    expect(port).toHaveValue('');
    fireEvent.change(port, { target: { value: '2' } });
    fireEvent.submit(screen.getByRole('form', { name: 'Add cable run' }));
    expect(mutation.calls[0]?.fromNode).toEqual({ type: 'item', id: IDS.panel, port: 2 });

    // Another origin forgets the port; a room has none to land on.
    fireEvent.change(screen.getByLabelText('Comes from'), {
      target: { value: `room:${IDS.room}` },
    });
    expect(screen.queryByLabelText('Lands on port')).not.toBeInTheDocument();
    fireEvent.submit(screen.getByRole('form', { name: 'Add cable run' }));
    expect(mutation.calls[1]?.fromNode).toEqual({ type: 'room', id: IDS.room, port: null });
  });

  it('shows no port choice without a lookup, and keeps a drop with no origin', () => {
    const mutation = fakeMutation<CableDropInput>();
    renderForm(mutation, undefined, []);
    fireEvent.change(screen.getByLabelText('Label'), { target: { value: 'D-03' } });
    fireEvent.change(screen.getByLabelText('Comes from'), {
      target: { value: `item:${IDS.panel}` },
    });
    expect(screen.queryByLabelText('Lands on port')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Comes from'), { target: { value: '' } });
    fireEvent.submit(screen.getByRole('form', { name: 'Add cable run' }));
    expect(mutation.calls[0]?.fromNode).toBeNull();
    expect(mutation.calls[0]?.toNode).toBeNull();
  });

  it('offers a status and a color, keeping active and the default blue unless chosen', () => {
    const mutation = fakeMutation<CableDropInput>();
    renderForm(mutation, undefined, []);
    fireEvent.change(screen.getByLabelText('Label'), { target: { value: 'D-05' } });
    expect(screen.getByLabelText('Status')).toHaveValue('active');
    expect(screen.getByLabelText('Color on the map')).toHaveValue('');
    fireEvent.submit(screen.getByRole('form', { name: 'Add cable run' }));
    expect(mutation.calls[0]).toMatchObject({ status: 'active', color: null });

    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'spare' } });
    fireEvent.change(screen.getByLabelText('Color on the map'), { target: { value: 'red' } });
    fireEvent.submit(screen.getByRole('form', { name: 'Add cable run' }));
    expect(mutation.calls[1]).toMatchObject({ status: 'spare', color: 'red' });
  });

  it('offers the devices in the landing room as where the run goes, with their free ports', () => {
    const mutation = fakeMutation<CableDropInput>();
    renderForm(mutation, (itemId) => (itemId === IDS.switchItem ? [3, 4] : []));
    fireEvent.change(screen.getByLabelText('Label'), { target: { value: 'D-04' } });
    const goesTo = screen.getByLabelText('Goes to');
    expect(goesTo).toHaveValue('');
    expect(
      within(goesTo)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['Not linked', 'Access point: AP Front', 'Switch: Core (Rack 1)']);
    expect(screen.queryByLabelText('Reaches port')).not.toBeInTheDocument();

    fireEvent.change(goesTo, { target: { value: `item:${IDS.switchItem}` } });
    const port = screen.getByLabelText('Reaches port');
    expect(port).toHaveValue('');
    fireEvent.change(port, { target: { value: '4' } });
    fireEvent.submit(screen.getByRole('form', { name: 'Add cable run' }));
    expect(mutation.calls[0]?.toNode).toEqual({ type: 'item', id: IDS.switchItem, port: 4 });

    // A device without ports lands with no port
    fireEvent.change(goesTo, { target: { value: `item:${IDS.ap}` } });
    expect(screen.queryByLabelText('Reaches port')).not.toBeInTheDocument();
    fireEvent.submit(screen.getByRole('form', { name: 'Add cable run' }));
    expect(mutation.calls[1]?.toNode).toEqual({ type: 'item', id: IDS.ap, port: null });
  });

  it('records the tester’s day, result, and measured length in the run’s unit, or none', () => {
    const mutation = fakeMutation<CableDropInput>();
    renderForm(mutation, undefined, []);
    fireEvent.change(screen.getByLabelText('Label'), { target: { value: 'D-06' } });
    const group = screen.getByRole('group', { name: 'Test' });
    const testedOn = within(group).getByLabelText('Tested on');
    expect(testedOn).toHaveAttribute('type', 'date');
    expect(testedOn).toHaveValue('');
    expect(within(group).getByLabelText('Result')).toHaveValue('');
    expect(within(group).getByLabelText('Measured length')).toHaveAccessibleDescription(
      'As the tester reported it, in feet',
    );
    fireEvent.submit(screen.getByRole('form', { name: 'Add cable run' }));
    expect(mutation.calls[0]).toMatchObject({
      testedOn: null,
      testResult: '',
      measuredLength: null,
    });

    fireEvent.change(screen.getByLabelText('Length unit'), { target: { value: 'm' } });
    expect(within(group).getByLabelText('Measured length')).toHaveAccessibleDescription(
      'As the tester reported it, in meters',
    );
    fireEvent.change(testedOn, { target: { value: '2026-09-01' } });
    fireEvent.change(within(group).getByLabelText('Result'), { target: { value: 'fail' } });
    fireEvent.change(within(group).getByLabelText('Measured length'), {
      target: { value: '42.5' },
    });
    fireEvent.submit(screen.getByRole('form', { name: 'Add cable run' }));
    expect(mutation.calls[1]).toMatchObject({
      testedOn: '2026-09-01',
      testResult: 'fail',
      measuredLength: 42.5,
    });
  });

  it('sends a typed cable ID, or blank to have one generated', () => {
    const mutation = fakeMutation<CableDropInput>();
    renderForm(mutation, undefined, []);
    fireEvent.change(screen.getByLabelText('Label'), { target: { value: 'D-07' } });
    // Left blank, the field submits '' so the server generates the ID.
    fireEvent.submit(screen.getByRole('form', { name: 'Add cable run' }));
    expect(mutation.calls[0]).toMatchObject({ cableId: '' });
    // A typed ID is carried through.
    fireEvent.change(screen.getByLabelText('Cable ID'), { target: { value: 'JACK-9' } });
    fireEvent.submit(screen.getByRole('form', { name: 'Add cable run' }));
    expect(mutation.calls[1]).toMatchObject({ cableId: 'JACK-9' });
  });

  it('opens an existing run with its cable ID filled in', () => {
    const mutation = fakeMutation<CableDropInput>();
    render(
      <DropForm
        drop={{ ...drop, cableId: 'CBL-0042' }}
        origins={origins}
        destinations={destinations}
        mutation={mutation}
        submitLabel="Save cable run"
        onSaved={vi.fn()}
      />,
    );
    expect(screen.getByLabelText('Cable ID')).toHaveValue('CBL-0042');
  });

  it('opens an existing run with its test filled in', () => {
    const mutation = fakeMutation<CableDropInput>();
    render(
      <DropForm
        drop={{
          ...drop,
          testedOn: '2026-08-30',
          testResult: 'marginal',
          measuredLength: 80,
        }}
        origins={origins}
        destinations={destinations}
        mutation={mutation}
        submitLabel="Save cable run"
        onSaved={vi.fn()}
      />,
    );
    expect(screen.getByLabelText('Tested on')).toHaveValue('2026-08-30');
    expect(screen.getByLabelText('Result')).toHaveValue('marginal');
    expect(screen.getByLabelText('Measured length')).toHaveValue('80');
  });

  it('shows the verdict the readings give a run instead of offering the fields', () => {
    const mutation = fakeMutation<CableDropInput>();
    const reading: CableReading = {
      id: 'reading-1',
      dropId: IDS.drop,
      testedOn: '2026-09-01',
      testedAt: null,
      result: 'pass',
      wiremap: '',
      lengthValue: 42,
      lengthUnit: 'ft',
      nextDb: null,
      attenuationDb: null,
      tester: '',
      calibratedOn: null,
      notes: '',
      createdAt: drop.createdAt,
    };
    render(
      <DropForm
        drop={{ ...drop, testedOn: '2026-09-01', testResult: 'pass', measuredLength: 42 }}
        origins={origins}
        destinations={destinations}
        readings={[reading]}
        mutation={mutation}
        submitLabel="Save cable run"
        onSaved={vi.fn()}
      />,
    );
    const group = screen.getByRole('group', { name: 'Test' });
    expect(within(group).queryByLabelText('Tested on')).not.toBeInTheDocument();
    expect(within(group).queryByLabelText('Result')).not.toBeInTheDocument();
    expect(group).toHaveTextContent(
      `Verdict from the latest of 1 tester reading: Tested ${formatDay('2026-09-01')} · Pass · measured 42 ft. Record a reading to change it.`,
    );
    // A save sends the verdict back as it stands, never blank.
    fireEvent.change(screen.getByLabelText('Label'), { target: { value: 'D-01b' } });
    fireEvent.submit(screen.getByRole('form', { name: 'Save cable run' }));
    expect(mutation.calls[0]).toMatchObject({
      label: 'D-01b',
      testedOn: '2026-09-01',
      testResult: 'pass',
      measuredLength: 42,
    });
  });
});
