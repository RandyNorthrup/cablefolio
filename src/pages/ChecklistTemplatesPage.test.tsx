// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { App } from '../App.tsx';
import { CHECKLIST_IDS, checklistTemplates } from '../test-utils/checklists.ts';
import { fakeApi } from '../test-utils/fake-api.ts';
import { signedInEmptyRoutes, signedInSession } from '../test-utils/fixtures.ts';
import type { ChecklistTemplate } from '../../shared/schemas/checklist.ts';

// The checklist templates page: each template with what its steps ask for and
// the steps themselves, a manager's editor for the name and every step's rules,
// and a plain account's read-only view of the same list.

afterEach(() => {
  vi.unstubAllGlobals();
});

async function openPage(
  templates: readonly ChecklistTemplate[] = checklistTemplates,
  session: object = signedInSession,
) {
  const api = fakeApi({
    ...signedInEmptyRoutes(),
    'GET /api/auth/session': { status: HTTP_STATUS.OK, body: session },
    'GET /api/checklist-templates': { status: HTTP_STATUS.OK, body: { templates } },
  });
  render(<App initialPath="/checklist-templates" />);
  await screen.findByRole('heading', { level: 1, name: 'Checklist templates' });
  return api;
}

describe('ChecklistTemplatesPage', () => {
  it('lists each template with what its steps ask for and the steps themselves', async () => {
    await openPage();
    const list = await screen.findByRole('list', { name: 'Checklist templates' });
    const rows = within(list)
      .getAllByRole('listitem')
      .filter((row) => row.parentElement === list);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('Commissioning');
    expect(rows[0]).toHaveTextContent('2 steps · 1 needs a photo');
    expect(rows[0]).not.toHaveTextContent('Last changed by');
    expect(rows[1]).toHaveTextContent('2 steps · 1 allows N/A · 1 asks for an answer');
    expect(rows[1]).toHaveTextContent('Last changed by Randy N');
    const steps = within(list).getByRole('list', { name: 'Steps in Handover' });
    expect(
      within(steps)
        .getAllByRole('listitem')
        .map((step) => step.textContent),
    ).toEqual([
      'Walk the client through the rack',
      'Check UPS runtime — N/A allowed · a number (min)',
    ]);
  });

  it('says so when the account has none yet', async () => {
    await openPage([]);
    expect(await screen.findByText(/No templates yet/u)).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Checklist templates' })).not.toBeInTheDocument();
  });

  it('writes a new template step by step, with each step’s rules, in the order set', async () => {
    const api = await openPage([]);
    fireEvent.click(await screen.findByRole('button', { name: 'Add template' }));
    const form = screen.getByRole('form', { name: 'Add template' });
    fireEvent.change(within(form).getByLabelText('Template name'), {
      target: { value: 'Site survey' },
    });
    const first = within(form).getByRole('group', { name: 'Step 1' });
    fireEvent.change(within(first).getByLabelText('What to do'), {
      target: { value: 'Signal at the mast' },
    });
    fireEvent.change(within(first).getByLabelText('Answer'), { target: { value: 'number' } });
    fireEvent.change(within(first).getByLabelText('Unit'), { target: { value: 'dBm' } });
    fireEvent.change(within(first).getByLabelText('Hint'), { target: { value: 'From the meter' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Add step' }));
    const second = within(form).getByRole('group', { name: 'Step 2' });
    fireEvent.change(within(second).getByLabelText('What to do'), {
      target: { value: 'Photograph the mast' },
    });
    fireEvent.click(within(second).getByLabelText('Needs a photo before it is checked'));
    fireEvent.click(within(second).getByLabelText('Can be marked N/A'));
    // Moved up, the photo step goes first; the first step cannot move higher.
    expect(within(form).getByRole('button', { name: 'Move step 1 up' })).toBeDisabled();
    fireEvent.click(within(form).getByRole('button', { name: 'Move step 2 up' }));
    fireEvent.submit(form);
    await waitFor(() => {
      expect(api.calls.some((call) => call.method === 'POST')).toBe(true);
    });
    expect(api.calls.find((call) => call.method === 'POST')).toMatchObject({
      path: '/api/checklist-templates',
      body: {
        name: 'Site survey',
        steps: [
          {
            text: 'Photograph the mast',
            requiresPhoto: true,
            allowNa: true,
            answerKind: 'none',
            unit: '',
            hint: '',
          },
          {
            text: 'Signal at the mast',
            requiresPhoto: false,
            allowNa: false,
            answerKind: 'number',
            unit: 'dBm',
            hint: 'From the meter',
          },
        ],
      },
    });
  });

  it('refuses a blank step and two steps that say the same thing before sending anything', async () => {
    const api = await openPage([]);
    fireEvent.click(await screen.findByRole('button', { name: 'Add template' }));
    const form = screen.getByRole('form', { name: 'Add template' });
    fireEvent.change(within(form).getByLabelText('Template name'), { target: { value: 'Two' } });
    fireEvent.submit(form);
    expect(
      within(within(form).getByRole('group', { name: 'Step 1' })).getByRole('alert'),
    ).toHaveTextContent('Write the step first');
    fireEvent.change(within(form).getByLabelText('What to do'), { target: { value: 'Same' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Add step' }));
    fireEvent.change(
      within(within(form).getByRole('group', { name: 'Step 2' })).getByLabelText('What to do'),
      { target: { value: 'same' } },
    );
    fireEvent.submit(form);
    expect(await within(form).findByText(/Two steps say the same thing/u)).toBeInTheDocument();
    // Removing the copy leaves one step, which cannot itself be removed.
    fireEvent.click(within(form).getByRole('button', { name: 'Remove step 2' }));
    expect(within(form).getByRole('button', { name: 'Remove step 1' })).toBeDisabled();
    expect(api.calls.some((call) => call.method === 'POST')).toBe(false);
  });

  it('edits a template whole and removes one only after the confirm', async () => {
    const api = await openPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Handover' }));
    const form = screen.getByRole('form', { name: 'Save template' });
    expect(within(form).getByLabelText('Template name')).toHaveValue('Handover');
    const second = within(form).getByRole('group', { name: 'Step 2' });
    expect(within(second).getByLabelText('Unit')).toHaveValue('min');
    // A kind other than a number sheds the unit.
    fireEvent.change(within(second).getByLabelText('Answer'), { target: { value: 'yes-no' } });
    expect(within(second).queryByLabelText('Unit')).not.toBeInTheDocument();
    fireEvent.submit(form);
    await waitFor(() => {
      expect(api.calls.some((call) => call.method === 'PATCH')).toBe(true);
    });
    expect(api.calls.find((call) => call.method === 'PATCH')).toMatchObject({
      path: `/api/checklist-templates/${CHECKLIST_IDS.templateHandover}`,
      body: {
        name: 'Handover',
        steps: [
          { text: 'Walk the client through the rack' },
          { text: 'Check UPS runtime', answerKind: 'yes-no', unit: '', allowNa: true },
        ],
      },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Remove Commissioning' }));
    expect(api.calls.some((call) => call.method === 'DELETE')).toBe(false);
    const confirm = screen.getByRole('dialog', { name: 'Remove checklist template' });
    expect(confirm).toHaveTextContent('keep their steps');
    fireEvent.click(within(confirm).getByRole('button', { name: 'Remove' }));
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'DELETE')?.path).toBe(
        `/api/checklist-templates/${CHECKLIST_IDS.templateCommissioning}`,
      );
    });
  });

  it('shows a plain user the templates without the buttons that change them', async () => {
    await openPage(undefined, { ...signedInSession, role: 'user' });
    expect(await screen.findByRole('list', { name: 'Checklist templates' })).toHaveTextContent(
      'Handover',
    );
    expect(screen.queryByRole('button', { name: 'Add template' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit Handover' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove Handover' })).not.toBeInTheDocument();
  });
});
