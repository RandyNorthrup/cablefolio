// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { CHECKLIST_IDS, checklistTemplates } from '../../test-utils/checklists.ts';
import { fakeMutation } from '../../test-utils/mutation.ts';
import { ChecklistForm } from './ChecklistForm.tsx';
import type { ChecklistInput } from '../../../shared/schemas/checklist.ts';

// The checklist form: the account's templates in the picker with the chosen
// one's steps and rules previewed, a name that follows the template until
// typed over, a custom list with nothing to preview, and a rename that shows
// the name alone.

describe('ChecklistForm', () => {
  it('starts on the first template with its steps and rules previewed and the name filled in', () => {
    const mutation = fakeMutation<ChecklistInput>();
    render(
      <ChecklistForm
        templates={checklistTemplates}
        mutation={mutation}
        submitLabel="Add checklist"
        onSaved={vi.fn()}
      />,
    );
    expect(screen.getByLabelText('Template')).toHaveValue(CHECKLIST_IDS.templateCommissioning);
    expect(screen.getByLabelText('Checklist name')).toHaveValue('Commissioning');
    const preview = screen.getByRole('list', { name: 'Steps in Commissioning' });
    const steps = within(preview).getAllByRole('listitem');
    expect(steps.map((step) => step.textContent)).toEqual([
      'Label every run at both ends',
      'Photograph the rack front and rear — needs a photo',
    ]);
    fireEvent.submit(screen.getByRole('form', { name: 'Add checklist' }));
    expect(mutation.calls).toEqual([
      { name: 'Commissioning', template: CHECKLIST_IDS.templateCommissioning, dueOn: null },
    ]);
  });

  it('offers every template and a custom list, in the account’s order', () => {
    render(
      <ChecklistForm
        templates={checklistTemplates}
        mutation={fakeMutation<ChecklistInput>()}
        submitLabel="Add checklist"
        onSaved={vi.fn()}
      />,
    );
    const options = within(screen.getByLabelText('Template')).getAllByRole('option');
    expect(options.map((option) => option.textContent)).toEqual([
      'Commissioning',
      'Handover',
      'Custom (write the steps on the list)',
    ]);
  });

  it('follows the template with the name until it is typed over, and previews the new steps', () => {
    const mutation = fakeMutation<ChecklistInput>();
    render(
      <ChecklistForm
        templates={checklistTemplates}
        mutation={mutation}
        submitLabel="Add checklist"
        onSaved={vi.fn()}
      />,
    );
    const template = screen.getByLabelText('Template');
    const name = screen.getByLabelText('Checklist name');
    fireEvent.change(template, { target: { value: CHECKLIST_IDS.templateHandover } });
    expect(name).toHaveValue('Handover');
    expect(screen.getByRole('list', { name: 'Steps in Handover' })).toHaveTextContent(
      'Check UPS runtime — N/A allowed · a number (min)',
    );
    // A custom list starts blank and has nothing to preview.
    fireEvent.change(template, { target: { value: 'custom' } });
    expect(name).toHaveValue('');
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
    expect(screen.getByText(/No steps to start from/u)).toBeInTheDocument();
    // A name of one's own stays put when the template changes.
    fireEvent.change(name, { target: { value: 'Spring visit' } });
    fireEvent.change(template, { target: { value: CHECKLIST_IDS.templateCommissioning } });
    expect(name).toHaveValue('Spring visit');
    fireEvent.submit(screen.getByRole('form', { name: 'Add checklist' }));
    expect(mutation.calls).toEqual([
      { name: 'Spring visit', template: CHECKLIST_IDS.templateCommissioning, dueOn: null },
    ]);
  });

  it('opens on a custom list when the account has no templates', () => {
    const mutation = fakeMutation<ChecklistInput>();
    render(
      <ChecklistForm
        templates={[]}
        mutation={mutation}
        submitLabel="Add checklist"
        onSaved={vi.fn()}
      />,
    );
    expect(screen.getByLabelText('Template')).toHaveValue('custom');
    fireEvent.change(screen.getByLabelText('Checklist name'), { target: { value: 'Punch' } });
    fireEvent.submit(screen.getByRole('form', { name: 'Add checklist' }));
    expect(mutation.calls).toEqual([{ name: 'Punch', template: 'custom', dueOn: null }]);
  });

  it('refuses a blank name before sending anything', () => {
    const mutation = fakeMutation<ChecklistInput>();
    render(
      <ChecklistForm
        templates={checklistTemplates}
        mutation={mutation}
        submitLabel="Add checklist"
        onSaved={vi.fn()}
      />,
    );
    fireEvent.change(screen.getByLabelText('Checklist name'), { target: { value: ' '.repeat(3) } });
    fireEvent.submit(screen.getByRole('form', { name: 'Add checklist' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Required');
    expect(mutation.calls).toEqual([]);
  });

  it('sends a due date when one is picked, and clears it when it is emptied', () => {
    const mutation = fakeMutation<ChecklistInput>();
    render(
      <ChecklistForm
        initial={{ name: 'Survey', dueOn: '2026-12-01' }}
        mutation={mutation}
        submitLabel="Save checklist"
        onSaved={vi.fn()}
      />,
    );
    const due = screen.getByLabelText('Due by');
    expect(due).toHaveValue('2026-12-01');
    fireEvent.change(due, { target: { value: '2027-01-15' } });
    fireEvent.submit(screen.getByRole('form', { name: 'Save checklist' }));
    expect(mutation.calls[0]).toMatchObject({ name: 'Survey', dueOn: '2027-01-15' });
    fireEvent.change(due, { target: { value: '' } });
    fireEvent.submit(screen.getByRole('form', { name: 'Save checklist' }));
    expect(mutation.calls[1]).toMatchObject({ dueOn: null });
  });

  it('renames without a template picker or a preview', () => {
    const mutation = fakeMutation<ChecklistInput>();
    const onSaved = vi.fn();
    render(
      <ChecklistForm
        initial={{ name: 'Commissioning' }}
        mutation={mutation}
        submitLabel="Save checklist"
        onSaved={onSaved}
      />,
    );
    expect(screen.queryByLabelText('Template')).not.toBeInTheDocument();
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
    const name = screen.getByLabelText('Checklist name');
    expect(name).toHaveValue('Commissioning');
    fireEvent.change(name, { target: { value: 'Commissioning, phase 2' } });
    fireEvent.submit(screen.getByRole('form', { name: 'Save checklist' }));
    expect(mutation.calls[0]).toMatchObject({ name: 'Commissioning, phase 2' });
    expect(onSaved).toHaveBeenCalledTimes(1);
  });
});
