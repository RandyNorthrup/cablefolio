// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { App } from '../App.tsx';
import {
  CHECKLIST_IDS,
  commissioning,
  commissioningSteps,
  step,
} from '../test-utils/checklists.ts';
import { fakeApi, type FakeHandler } from '../test-utils/fake-api.ts';
import { expectNotOffered, expectOffered, fieldSession } from '../test-utils/field-seat.tsx';
import { IDS, propertyPath, signedInSession } from '../test-utils/fixtures.ts';
import { underPropertyRoutes } from '../test-utils/page-routes.ts';
import type { Checklist, ChecklistItem } from '../../shared/schemas/checklist.ts';
import type { Signoff } from '../../shared/schemas/signoff.ts';

// A step's camera resizes the picked photo first; jsdom has no decoder for that.
vi.mock('../photos/prepare.ts', async () => await import('../test-utils/prepare-stub.ts'));

// The checklist page: the list's standing in the header, a row per step
// whose checkbox writes the moment it is touched, the record under a done
// step, notes edited in place, a field for the next step, rename in the page
// actions, and delete behind their More.

const PAGE = `/checklists/${CHECKLIST_IDS.commissioning}`;
const DETAIL = `GET /api/checklists/${CHECKLIST_IDS.commissioning}`;

/**
 * The page's routes over a mutable copy of the fixture, so refetches see
 * each write land. `holdPatch` is awaited before a step write is answered,
 * so a test can look at the page while the write is still on its way.
 */
function checklistApi(
  extra: Record<string, FakeHandler> = {},
  session: Record<string, unknown> = signedInSession,
  holdPatch?: () => Promise<void>,
) {
  let checklist: Checklist = { ...commissioning };
  let items: ChecklistItem[] = commissioningSteps.map((item) => ({ ...item }));
  const api = fakeApi({
    ...underPropertyRoutes(session),
    [DETAIL]: () => ({ status: HTTP_STATUS.OK, body: { checklist, items, path: propertyPath } }),
    ...Object.fromEntries(
      items.map((item) => [
        `PATCH /api/checklist-items/${item.id}`,
        async (body: unknown) => {
          await holdPatch?.();
          const patch = body as Partial<ChecklistItem>;
          items = items.map((entry) =>
            entry.id === item.id
              ? {
                  ...entry,
                  ...patch,
                  ...(patch.done === undefined
                    ? {}
                    : {
                        doneBy: patch.done ? IDS.owner : null,
                        doneByUsername: patch.done ? 'randy' : '',
                        doneByDisplayName: patch.done ? 'Randy N' : '',
                        doneAt: patch.done ? '2026-09-06T17:00:00.000Z' : null,
                      }),
                }
              : entry,
          );
          const updated = items.find((entry) => entry.id === item.id);
          checklist = {
            ...checklist,
            completedAt: items.every((entry) => entry.done) ? '2026-09-06T17:00:00.000Z' : null,
          };
          return { status: HTTP_STATUS.OK, body: { item: updated } };
        },
      ]),
    ),
    [`POST /api/checklists/${CHECKLIST_IDS.commissioning}/items`]: (body: unknown) => {
      const added: ChecklistItem = step(
        'a4a4a4a4-a4a4-4a4a-8a4a-a4a4a4a4a4a4',
        items.length,
        (body as { text: string }).text,
      );
      items = [...items, added];
      return { status: HTTP_STATUS.CREATED, body: { item: added } };
    },
    [`DELETE /api/checklist-items/${CHECKLIST_IDS.stepNoted}`]: () => {
      items = items.filter((entry) => entry.id !== CHECKLIST_IDS.stepNoted);
      return { status: HTTP_STATUS.NO_CONTENT };
    },
    [`PATCH /api/checklists/${CHECKLIST_IDS.commissioning}`]: (body: unknown) => {
      checklist = { ...checklist, name: (body as { name: string }).name };
      return { status: HTTP_STATUS.OK, body: { checklist } };
    },
    [`DELETE /api/checklists/${CHECKLIST_IDS.commissioning}`]: { status: HTTP_STATUS.NO_CONTENT },
    ...extra,
  });
  return api;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('ChecklistPage', () => {
  it('shows the list’s standing, the trail to its property, and each step with its record', async () => {
    checklistApi();
    render(<App initialPath={PAGE} />);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Commissioning' }),
    ).toBeInTheDocument();
    const trail = screen.getByRole('navigation', { name: 'Breadcrumb' });
    expect(within(trail).getByRole('link', { name: 'Clinic' })).toHaveAttribute(
      'href',
      `/properties/${IDS.property}`,
    );
    expect(within(trail).getByText('Commissioning')).toHaveAttribute('aria-current', 'page');
    // Back is to the property's work, the part that lists its checklists.
    expect(screen.getByRole('link', { name: 'Back to Clinic' })).toHaveAttribute(
      'href',
      `/properties/${IDS.property}/work`,
    );
    expect(screen.getByText('Template').nextElementSibling).toHaveTextContent('Commissioning');
    expect(screen.getByText('Progress').nextElementSibling).toHaveTextContent('1 of 3 done');
    expect(screen.getByText('Made by').nextElementSibling).toHaveTextContent(/^Randy N · /u);
    // Who and when read as one phrase, the room of two facts: in one, a phone
    // wrapped it into its left half.
    expect(screen.getByText('Made by').parentElement).toHaveAttribute('data-wide');
    expect(screen.getByText('Progress').parentElement).not.toHaveAttribute('data-wide');
    expect(screen.queryByText('Completed')).not.toBeInTheDocument();

    const steps = screen.getByRole('list', { name: 'Steps' });
    const boxes = within(steps).getAllByRole('checkbox');
    expect(boxes.map((box) => (box as HTMLInputElement).checked)).toEqual([true, false, false]);
    expect(within(steps).getByLabelText('Label every run at both ends')).toBeChecked();
    const done = within(steps).getAllByRole('listitem')[0];
    expect(done).toHaveTextContent('Done by Sam Field');
    expect(done?.querySelector('time')).toHaveAttribute('dateTime', '2026-09-06T15:30:00.000Z');
    expect(within(steps).getByText('Rear is tight')).toBeInTheDocument();
    expect(within(steps).getByRole('button', { name: /^Edit note on Photograph/u })).toBeVisible();
    expect(
      within(steps).getByRole('button', { name: /^Add note to Test every run/u }),
    ).toBeVisible();
  });

  it('goes back to the property’s work, the part it was opened from', async () => {
    checklistApi();
    render(<App initialPath={PAGE} />);
    fireEvent.click(await screen.findByRole('link', { name: 'Back to Clinic' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Clinic' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Work' })).toHaveAttribute('aria-current', 'page');
  });

  it('writes a check the moment it is touched and shows who did it, then completes the list', async () => {
    const api = checklistApi();
    render(<App initialPath={PAGE} />);
    const steps = await screen.findByRole('list', { name: 'Steps' });
    fireEvent.click(within(steps).getByLabelText('Test every run and record the result'));
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'PATCH')).toMatchObject({
        path: `/api/checklist-items/${CHECKLIST_IDS.stepOpen}`,
        body: { done: true },
      });
    });
    await waitFor(() => {
      expect(screen.getByText('Progress').nextElementSibling).toHaveTextContent('2 of 3 done');
    });
    expect(within(steps).getAllByRole('listitem')[1]).toHaveTextContent('Done by Randy N');
    // The last check completes the list, and the header says when.
    fireEvent.click(within(steps).getByLabelText('Photograph the rack front and rear'));
    await waitFor(() => {
      expect(screen.getByText('Completed')).toBeInTheDocument();
    });
    expect(screen.getByText('Progress').nextElementSibling).toHaveTextContent('3 of 3 done');
    // An uncheck goes the same way, and clears the record.
    fireEvent.click(within(steps).getByLabelText('Label every run at both ends'));
    await waitFor(() => {
      expect(api.calls.findLast((call) => call.method === 'PATCH')).toMatchObject({
        path: `/api/checklist-items/${CHECKLIST_IDS.stepDone}`,
        body: { done: false },
      });
    });
    await waitFor(() => {
      expect(screen.queryByText('Completed')).not.toBeInTheDocument();
    });
    expect(within(steps).getAllByRole('listitem')[0]).not.toHaveTextContent('Done by');
  });

  it('checks the box before the server answers, and keeps it checked once it has', async () => {
    const held: { release: (() => void) | null } = { release: null };
    const api = checklistApi({}, signedInSession, async () => {
      await new Promise<void>((resolve) => {
        held.release = resolve;
      });
    });
    render(<App initialPath={PAGE} />);
    const steps = await screen.findByRole('list', { name: 'Steps' });
    const box = within(steps).getByLabelText('Test every run and record the result');
    fireEvent.click(box);
    // The box reflects the tap at once; the write is still on its way.
    expect(box).toBeChecked();
    await waitFor(() => {
      expect(screen.getByText('Progress').nextElementSibling).toHaveTextContent('2 of 3 done');
    });
    await waitFor(() => {
      expect(api.calls.some((call) => call.method === 'PATCH')).toBe(true);
    });
    expect(within(steps).getAllByRole('listitem')[1]).not.toHaveTextContent('Done by');
    await waitFor(() => {
      expect(held.release).not.toBeNull();
    });
    held.release?.();
    // The server's answer brings who and when; the box never flickers back.
    await waitFor(() => {
      expect(within(steps).getAllByRole('listitem')[1]).toHaveTextContent('Done by Randy N');
    });
    expect(box).toBeChecked();
    expect(screen.getByText('Progress').nextElementSibling).toHaveTextContent('2 of 3 done');
  });

  it('toasts a check that the server refused and leaves the box as it was', async () => {
    checklistApi({
      [`PATCH /api/checklist-items/${CHECKLIST_IDS.stepOpen}`]: {
        status: HTTP_STATUS.INTERNAL_SERVER_ERROR,
        body: { error: 'internal_error', message: 'Unexpected server error', requestId: 'r-1' },
      },
    });
    render(<App initialPath={PAGE} />);
    const steps = await screen.findByRole('list', { name: 'Steps' });
    fireEvent.click(within(steps).getByLabelText('Test every run and record the result'));
    expect(await screen.findByText(/Unexpected server error/u)).toBeInTheDocument();
    expect(within(steps).getByLabelText('Test every run and record the result')).not.toBeChecked();
  });

  it('edits a note in place and saves only the note', async () => {
    const api = checklistApi();
    render(<App initialPath={PAGE} />);
    const steps = await screen.findByRole('list', { name: 'Steps' });
    fireEvent.click(within(steps).getByRole('button', { name: /^Add note to Test every run/u }));
    const form = within(steps).getByRole('form', {
      name: 'Note on Test every run and record the result',
    });
    fireEvent.change(within(form).getByLabelText('Note'), {
      target: { value: '  Run 7 failed  ' },
    });
    fireEvent.click(within(form).getByRole('button', { name: 'Save note' }));
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'PATCH')).toMatchObject({
        path: `/api/checklist-items/${CHECKLIST_IDS.stepOpen}`,
        body: { note: 'Run 7 failed' },
      });
    });
    expect(await within(steps).findByText('Run 7 failed')).toBeInTheDocument();
    expect(within(steps).queryByRole('form', { name: /^Note on/u })).not.toBeInTheDocument();
    // Cancel leaves the note as it was and sends nothing.
    fireEvent.click(within(steps).getByRole('button', { name: /^Edit note on Photograph/u }));
    fireEvent.click(within(steps).getByRole('button', { name: 'Cancel' }));
    expect(within(steps).getByText('Rear is tight')).toBeInTheDocument();
    expect(api.calls.filter((call) => call.method === 'PATCH')).toHaveLength(1);
  });

  it('adds a step from the field at the bottom, clears it, and refuses a blank one first', async () => {
    const api = checklistApi();
    render(<App initialPath={PAGE} />);
    await screen.findByRole('list', { name: 'Steps' });
    const form = screen.getByRole('form', { name: 'Add step' });
    fireEvent.click(within(form).getByRole('button', { name: 'Add step' }));
    expect(within(form).getByRole('alert')).toHaveTextContent('Write the step first');
    expect(api.calls.some((call) => call.method === 'POST')).toBe(false);
    const field = within(form).getByLabelText('New step');
    fireEvent.change(field, { target: { value: '  Confirm the UPS alarm contact  ' } });
    fireEvent.submit(form);
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'POST')?.body).toEqual({
        id: expect.any(String),
        text: 'Confirm the UPS alarm contact',
      });
    });
    expect(
      await within(screen.getByRole('list', { name: 'Steps' })).findByLabelText(
        'Confirm the UPS alarm contact',
      ),
    ).not.toBeChecked();
    expect(field).toHaveValue('');
    expect(screen.getByText('Progress').nextElementSibling).toHaveTextContent('1 of 4 done');
  });

  it('removes a step behind a confirm that shows it', async () => {
    const api = checklistApi();
    render(<App initialPath={PAGE} />);
    const steps = await screen.findByRole('list', { name: 'Steps' });
    fireEvent.click(within(steps).getByRole('button', { name: /^Remove step Photograph/u }));
    const confirm = screen.getByRole('group', { name: 'Confirm: Remove step?' });
    expect(confirm).toHaveTextContent('Photograph the rack front and rear');
    fireEvent.click(within(confirm).getByRole('button', { name: 'Cancel' }));
    expect(api.calls.some((call) => call.method === 'DELETE')).toBe(false);
    fireEvent.click(within(steps).getByRole('button', { name: /^Remove step Photograph/u }));
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Confirm: Remove step?' })).getByRole('button', {
        name: 'Remove',
      }),
    );
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'DELETE')?.path).toBe(
        `/api/checklist-items/${CHECKLIST_IDS.stepNoted}`,
      );
    });
    await waitFor(() => {
      expect(within(steps).queryByText('Rear is tight')).not.toBeInTheDocument();
    });
    expect(screen.getByText('Progress').nextElementSibling).toHaveTextContent('1 of 2 done');
  });

  it('renames from the edit sheet, sending the name alone', async () => {
    const api = checklistApi();
    render(<App initialPath={PAGE} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit checklist' }));
    const form = screen.getByRole('form', { name: 'Save checklist' });
    expect(within(form).queryByLabelText('Template')).not.toBeInTheDocument();
    fireEvent.change(within(form).getByLabelText('Checklist name'), {
      target: { value: 'Commissioning, day 2' },
    });
    fireEvent.submit(form);
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'PATCH')).toMatchObject({
        path: `/api/checklists/${CHECKLIST_IDS.commissioning}`,
        body: { name: 'Commissioning, day 2' },
      });
    });
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Commissioning, day 2' }),
    ).toBeInTheDocument();
  });

  it('deletes behind a confirm and goes back to the property', async () => {
    const api = checklistApi();
    render(<App initialPath={PAGE} />);
    const more = await screen.findByRole('button', { name: 'More actions' });
    // Delete waits behind More, out of reach until it is opened.
    expect(screen.queryByRole('button', { name: 'Delete Commissioning' })).toBeNull();
    fireEvent.click(more);
    fireEvent.click(screen.getByRole('button', { name: 'Delete Commissioning' }));
    const confirm = screen.getByRole('group', { name: 'Confirm deleting Commissioning' });
    expect(confirm).toHaveTextContent('and its 3 steps');
    fireEvent.click(within(confirm).getByRole('button', { name: 'Delete' }));
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'DELETE')?.path).toBe(
        `/api/checklists/${CHECKLIST_IDS.commissioning}`,
      );
    });
    expect(await screen.findByRole('heading', { level: 1, name: 'Clinic' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Work' })).toHaveAttribute('aria-current', 'page');
  });

  it('offers Delete only to whoever made the list or a manager', async () => {
    checklistApi(
      {},
      {
        ...signedInSession,
        userId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
        role: 'user',
      },
    );
    render(<App initialPath={PAGE} />);
    await screen.findByRole('heading', { level: 1, name: 'Commissioning' });
    // Delete is all that More would hold, so More is not drawn either.
    expect(screen.queryByRole('button', { name: 'More actions' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete Commissioning' })).not.toBeInTheDocument();
    // Editing and checking are open to everyone signed in.
    expect(screen.getByRole('button', { name: 'Edit checklist' })).toBeInTheDocument();
  });

  it('invites the first step when the list has none', async () => {
    checklistApi({
      [DETAIL]: {
        status: HTTP_STATUS.OK,
        body: { checklist: commissioning, items: [], path: propertyPath },
      },
    });
    render(<App initialPath={PAGE} />);
    expect(await screen.findByText('No steps yet. Write the first one below.')).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Steps' })).toBeNull();
  });

  it('keeps a refused note in its form with the reason', async () => {
    checklistApi({
      [`PATCH /api/checklist-items/${CHECKLIST_IDS.stepNoted}`]: {
        status: HTTP_STATUS.BAD_REQUEST,
        body: { error: 'validation', message: 'Note too long' },
      },
    });
    render(<App initialPath={PAGE} />);
    fireEvent.click(
      await screen.findByRole('button', {
        name: 'Edit note on Photograph the rack front and rear',
      }),
    );
    const form = screen.getByRole('form', { name: 'Note on Photograph the rack front and rear' });
    fireEvent.change(within(form).getByLabelText('Note'), {
      target: { value: 'Rear is very tight' },
    });
    fireEvent.submit(form);
    expect(await within(form).findByRole('alert')).toHaveTextContent('Note too long');
    fireEvent.click(within(form).getByRole('button', { name: 'Cancel' }));
    expect(
      screen.queryByRole('form', { name: 'Note on Photograph the rack front and rear' }),
    ).toBeNull();
  });

  it('says so when the checklist is gone', async () => {
    checklistApi({ [DETAIL]: { status: HTTP_STATUS.NOT_FOUND, body: { error: 'not_found' } } });
    render(<App initialPath={PAGE} />);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'This checklist no longer exists' }),
    ).toBeInTheDocument();
  });
});

/** Where a patch leaves a step, the way the Worker settles it. */
function resolved(patch: Partial<ChecklistItem>): Partial<ChecklistItem> {
  if (patch.na === true) {
    return { done: true, na: true };
  }
  if (patch.done !== undefined) {
    return { done: patch.done, na: false };
  }
  return patch.na === false ? { done: false, na: false } : {};
}

/** The row of the step whose checkbox is labeled `text`. */
function stepRow(text: string): HTMLElement {
  const box = within(screen.getByRole('list', { name: 'Steps' })).getByLabelText(text);
  const row = box.closest('li');
  if (row === null) {
    throw new Error(`no row for ${text}`);
  }
  return row;
}

describe('ChecklistPage step rules', () => {
  const PHOTO_STEP = 'b1b1b1b1-b1b1-4b1b-8b1b-000000000001';
  const YES_NO_STEP = 'b1b1b1b1-b1b1-4b1b-8b1b-000000000002';
  const NUMBER_STEP = 'b1b1b1b1-b1b1-4b1b-8b1b-000000000003';
  const NA_STEP = 'b1b1b1b1-b1b1-4b1b-8b1b-000000000004';
  const ANSWERED_STEP = 'b1b1b1b1-b1b1-4b1b-8b1b-000000000005';
  const PHOTO_ID = 'b2b2b2b2-b2b2-4b2b-8b2b-b2b2b2b2b2b2';

  /** A list whose steps carry every rule, over a store the PATCHes write into. */
  function ruledApi() {
    let items: ChecklistItem[] = [
      { ...step(PHOTO_STEP, 0, 'Photograph the rack'), requiresPhoto: true },
      { ...step(YES_NO_STEP, 1, 'Is the UPS on mains?'), answerKind: 'yes-no' },
      {
        ...step(NUMBER_STEP, 2, 'UPS runtime'),
        answerKind: 'number',
        unit: 'min',
        hint: 'As the UPS display shows it',
        allowNa: true,
      },
      {
        ...step(NA_STEP, 3, 'Check the cameras'),
        allowNa: true,
        done: true,
        na: true,
        doneByUsername: 'sam',
        doneAt: '2026-09-06T15:30:00.000Z',
      },
      {
        ...step(ANSWERED_STEP, 4, 'Battery runtime'),
        answerKind: 'number',
        unit: 'min',
        answer: '45',
        done: true,
        doneByUsername: 'sam',
        doneAt: '2026-09-06T15:30:00.000Z',
      },
    ];
    const patchRoutes = Object.fromEntries(
      items.map((item) => [
        `PATCH /api/checklist-items/${item.id}`,
        (body: unknown) => {
          const patch = body as Partial<ChecklistItem>;
          items = items.map((entry) =>
            entry.id === item.id ? { ...entry, ...patch, ...resolved(patch) } : entry,
          );
          return {
            status: HTTP_STATUS.OK,
            body: { item: items.find((entry) => entry.id === item.id) },
          };
        },
      ]),
    );
    return fakeApi({
      ...underPropertyRoutes(signedInSession),
      [DETAIL]: () => ({
        status: HTTP_STATUS.OK,
        body: { checklist: commissioning, items, path: propertyPath },
      }),
      ...patchRoutes,
      [`POST /api/properties/${IDS.property}/photos`]: {
        status: HTTP_STATUS.CREATED,
        body: {
          photo: {
            id: PHOTO_ID,
            nodeType: 'property',
            nodeId: IDS.property,
            contentType: 'image/jpeg',
            sizeBytes: 4,
            width: 2048,
            height: 1536,
            caption: 'Photograph the rack',
            takenAt: null,
            tags: [],
            point: null,
            createdAt: '2026-09-06T17:00:00.000Z',
            archivedAt: null,
            archivedBy: null,
            archivedByUsername: '',
            archiveReason: '',
            nodeName: '',
            path: [],
          },
        },
      },
    });
  }

  it('holds a photo step’s check until the camera has filed one on the property, then attaches it', async () => {
    const api = ruledApi();
    render(<App initialPath={PAGE} />);
    await screen.findByRole('list', { name: 'Steps' });
    const row = stepRow('Photograph the rack');
    const box = within(row).getByRole('checkbox');
    expect(box).toBeDisabled();
    expect(box).toHaveAccessibleDescription('Take a photo first');
    expect(row).toHaveTextContent('Needs a photo');
    // The checked step with nothing outstanding has no reason under it.
    expect(within(stepRow('Battery runtime')).getByRole('checkbox')).toHaveAccessibleDescription(
      '',
    );

    fireEvent.change(within(row).getByLabelText('Take a photo of Photograph the rack'), {
      target: { files: [new File(['picture'], 'IMG_1.jpg', { type: 'image/jpeg' })] },
    });
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'PATCH')).toMatchObject({
        path: `/api/checklist-items/${PHOTO_STEP}`,
        body: { photoId: PHOTO_ID },
      });
    });
    expect(
      api.calls
        .find((call) => call.method === 'POST')
        ?.path.startsWith(`/api/properties/${IDS.property}/photos`),
    ).toBe(true);
    const photo = await within(stepRow('Photograph the rack')).findByRole('img', {
      name: 'Taken for: Photograph the rack',
    });
    expect(photo).toHaveAttribute('src', `/api/photos/${PHOTO_ID}/thumb`);
    expect(within(stepRow('Photograph the rack')).getByRole('checkbox')).toBeEnabled();
  });

  it('answers yes or no with one tap, and holds the check until it is answered', async () => {
    const api = ruledApi();
    render(<App initialPath={PAGE} />);
    await screen.findByRole('list', { name: 'Steps' });
    const row = stepRow('Is the UPS on mains?');
    expect(within(row).getByRole('checkbox')).toHaveAccessibleDescription('Answer the step first');
    const answer = within(row).getByRole('group', { name: 'Answer to Is the UPS on mains?' });
    expect(within(answer).getByRole('button', { name: 'Yes' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    fireEvent.click(within(answer).getByRole('button', { name: 'Yes' }));
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'PATCH')).toMatchObject({
        path: `/api/checklist-items/${YES_NO_STEP}`,
        body: { answer: 'yes' },
      });
    });
    await waitFor(() => {
      expect(within(stepRow('Is the UPS on mains?')).getByRole('checkbox')).toBeEnabled();
    });
  });

  it('checks a number answer before sending it, then saves it, and offers N/A where allowed', async () => {
    const api = ruledApi();
    render(<App initialPath={PAGE} />);
    await screen.findByRole('list', { name: 'Steps' });
    const form = within(stepRow('UPS runtime')).getByRole('form', {
      name: 'Answer to UPS runtime',
    });
    expect(form).toHaveTextContent('As the UPS display shows it');
    const field = within(form).getByLabelText('Answer (min)');
    fireEvent.change(field, { target: { value: '4o' } });
    fireEvent.submit(form);
    expect(within(form).getByRole('alert')).toHaveTextContent(
      'Answer this step with a number, such as 42 or 3.5',
    );
    expect(api.calls.some((call) => call.method === 'PATCH')).toBe(false);
    fireEvent.change(field, { target: { value: ' 42.5 ' } });
    fireEvent.submit(form);
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'PATCH')).toMatchObject({
        path: `/api/checklist-items/${NUMBER_STEP}`,
        body: { answer: '42.5' },
      });
    });
    // A step that allows N/A says so; one that does not offers nothing.
    expect(
      within(stepRow('Is the UPS on mains?')).queryByRole('button', {
        name: /^Mark N\/A: /u,
      }),
    ).toBeNull();
    fireEvent.click(
      within(stepRow('UPS runtime')).getByRole('button', {
        name: 'Mark N/A: UPS runtime',
      }),
    );
    await waitFor(() => {
      expect(api.calls.findLast((call) => call.method === 'PATCH')).toMatchObject({
        path: `/api/checklist-items/${NUMBER_STEP}`,
        body: { na: true },
      });
    });
  });

  it('shows an N/A step as set aside, takes the N/A back, and keeps it out of the count', async () => {
    const api = ruledApi();
    render(<App initialPath={PAGE} />);
    await screen.findByRole('list', { name: 'Steps' });
    // One of the four steps that apply is done; the N/A one is out of the figure.
    expect(screen.getByText('Progress').nextElementSibling).toHaveTextContent(
      '1 of 4 done · 1 N/A (25%)',
    );
    const row = stepRow('Check the cameras');
    expect(row).toHaveTextContent('Not applicable');
    expect(row).toHaveTextContent('Marked N/A by sam');
    expect(within(row).getByRole('checkbox')).not.toBeChecked();
    fireEvent.click(within(row).getByRole('button', { name: 'Undo N/A on Check the cameras' }));
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'PATCH')).toMatchObject({
        path: `/api/checklist-items/${NA_STEP}`,
        body: { na: false },
      });
    });
    await waitFor(() => {
      expect(screen.getByText('Progress').nextElementSibling).toHaveTextContent('1 of 5 done');
    });
  });

  it('shows a checked step’s answer as text, with nothing left to answer', async () => {
    ruledApi();
    render(<App initialPath={PAGE} />);
    await screen.findByRole('list', { name: 'Steps' });
    const row = stepRow('Battery runtime');
    expect(row).toHaveTextContent('Answer: 45 min');
    expect(within(row).queryByRole('form')).toBeNull();
  });
});

const SIGNOFF_ID = 'c3c3c3c3-c3c3-4c3c-8c3c-c3c3c3c3c3c3';

/** A sign-off as the Worker answers it: Ana signed by hand, captured by Randy. */
function signoffOf(overrides: Partial<Signoff> = {}): Signoff {
  return {
    id: SIGNOFF_ID,
    checklistId: CHECKLIST_IDS.commissioning,
    workOrderId: null,
    signerName: 'Ana Ruiz',
    signerRole: 'Site manager',
    method: 'drawn',
    contentType: 'image/png',
    width: 900,
    height: 300,
    signedAt: '2026-09-06T18:00:00.000Z',
    userId: IDS.owner,
    username: 'randy',
    displayName: 'Randy N',
    reopenedAt: null,
    reopenedBy: null,
    reopenedByUsername: '',
    reopenedByDisplayName: '',
    reopenReason: '',
    ...overrides,
  };
}

/** The checklist with these sign-offs, and the sign and re-open routes over a mutable store. */
function signedApi(
  initial: readonly Signoff[],
  session: Record<string, unknown> = signedInSession,
) {
  let signoffs: Signoff[] = [...initial];
  return fakeApi({
    ...underPropertyRoutes(session),
    [DETAIL]: () => ({
      status: HTTP_STATUS.OK,
      body: { checklist: commissioning, items: commissioningSteps, signoffs, path: propertyPath },
    }),
    [`POST /api/checklists/${CHECKLIST_IDS.commissioning}/signoff`]: () => {
      const made = signoffOf({ method: 'typed', contentType: null, width: null, height: null });
      signoffs = [made];
      return { status: HTTP_STATUS.CREATED, body: { signoff: made } };
    },
    [`POST /api/signoffs/${SIGNOFF_ID}/reopen`]: (body: unknown) => {
      const reopened = signoffOf({
        reopenedAt: '2026-09-07T09:00:00.000Z',
        reopenedBy: IDS.owner,
        reopenedByUsername: 'randy',
        // The header names this account "Randy N"; so does the sign-off.
        reopenedByDisplayName: 'Randy N',
        reopenReason: (body as { reason: string }).reason,
      });
      signoffs = [reopened];
      return { status: HTTP_STATUS.OK, body: { signoff: reopened } };
    },
  });
}

/** The form the sign-off request carried: what the browser put in the multipart body. */
function sentForm(path: string): FormData {
  const call = vi
    .mocked(fetch)
    .mock.calls.find(([input, init]) => input === path && init?.method === 'POST');
  const body = call?.[1]?.body;
  if (!(body instanceof FormData)) {
    throw new TypeError(`no form was sent to ${path}`);
  }
  return body;
}

describe('ChecklistPage customer sign-off', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('signs with a typed name where the browser cannot draw, and says what is still open', async () => {
    // jsdom draws nothing: the pad's canvas has no 2D context, so typing is the way.
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    signedApi([]);
    render(<App initialPath={PAGE} />);
    const section = await screen.findByRole('region', { name: 'Customer sign-off' });
    expect(section).toHaveTextContent('Not signed off yet');
    fireEvent.click(within(section).getByRole('button', { name: 'Sign off' }));
    const form = screen.getByRole('form', { name: 'Sign off' });
    expect(form).toHaveTextContent('2 steps are still open');
    expect(form).toHaveTextContent('This browser cannot draw a signature here.');
    const how = within(form).getByRole('group', { name: 'How they sign' });
    expect(within(how).getByRole('button', { name: 'Type the name' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(within(how).queryByRole('button', { name: 'Draw' })).toBeNull();
    // A name is needed before anything is sent.
    fireEvent.submit(form);
    expect(await within(form).findByRole('alert')).toHaveTextContent(
      'Write the name of whoever is signing',
    );
    expect(vi.mocked(fetch).mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
    fireEvent.change(within(form).getByLabelText('Signer’s name'), {
      target: { value: '  Ben Okafor ' },
    });
    fireEvent.submit(form);
    await waitFor(() => {
      expect(screen.queryByRole('form', { name: 'Sign off' })).not.toBeInTheDocument();
    });
    const sent = sentForm(`/api/checklists/${CHECKLIST_IDS.commissioning}/signoff`);
    expect(sent.get('signerName')).toBe('Ben Okafor');
    expect(sent.get('method')).toBe('typed');
    expect(sent.get('file')).toBeNull();
  });

  it('signs with a drawn signature, sent as a PNG from the pad', async () => {
    const strokes: string[] = [];
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      save: vi.fn(),
      restore: vi.fn(),
      fillRect: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      stroke: vi.fn(() => strokes.push('ink')),
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 0, 300, 100),
    );
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback) => {
      callback(new Blob(['png'], { type: 'image/png' }));
    });
    signedApi([]);
    render(<App initialPath={PAGE} />);
    const section = await screen.findByRole('region', { name: 'Customer sign-off' });
    fireEvent.click(within(section).getByRole('button', { name: 'Sign off' }));
    const form = screen.getByRole('form', { name: 'Sign off' });
    fireEvent.change(within(form).getByLabelText('Signer’s name'), {
      target: { value: 'Ana Ruiz' },
    });
    fireEvent.change(within(form).getByLabelText('Role'), { target: { value: 'Site manager' } });
    const pad = within(form).getByLabelText('Signature pad: empty');
    // Nothing drawn yet: the pad says so rather than sending a blank signature.
    fireEvent.submit(form);
    expect(await within(form).findByRole('alert')).toHaveTextContent(
      'Sign on the pad, or type the name instead',
    );
    fireEvent.pointerDown(pad, { clientX: 10, clientY: 50, pointerId: 1 });
    fireEvent.pointerMove(pad, { clientX: 150, clientY: 60, pointerId: 1 });
    fireEvent.pointerUp(pad, { clientX: 150, clientY: 60, pointerId: 1 });
    expect(within(form).getByLabelText('Signature pad: signed')).toBeInTheDocument();
    expect(strokes.length).toBeGreaterThan(0);
    fireEvent.submit(form);
    await waitFor(() => {
      expect(screen.queryByRole('form', { name: 'Sign off' })).not.toBeInTheDocument();
    });
    const sent = sentForm(`/api/checklists/${CHECKLIST_IDS.commissioning}/signoff`);
    expect(sent.get('method')).toBe('drawn');
    expect(sent.get('signerRole')).toBe('Site manager');
    expect(sent.get('file')).toBeInstanceOf(File);
  });

  it('shows a signed list locked: the signature, who and when, and nothing to change', async () => {
    signedApi([signoffOf()], { ...signedInSession, role: 'user' });
    render(<App initialPath={PAGE} />);
    const section = await screen.findByRole('region', { name: 'Customer sign-off' });
    expect(within(section).getByRole('img', { name: 'Signature of Ana Ruiz' })).toHaveAttribute(
      'src',
      `/api/signoffs/${SIGNOFF_ID}/image`,
    );
    expect(section).toHaveTextContent(
      'Signed by hand: Ana Ruiz, Site manager · captured by Randy N',
    );
    expect(section).toHaveTextContent('A manager can re-open it');
    expect(within(section).queryByRole('button', { name: 'Re-open' })).toBeNull();
    expect(screen.getByText('Signed off', { selector: 'dt' }).nextElementSibling).toHaveTextContent(
      /^Ana Ruiz, Site manager · /u,
    );
    // Locked: no Edit, no Delete, no checks, no notes, no new step.
    expect(screen.queryByRole('button', { name: 'Edit checklist' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'More actions' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete Commissioning' })).toBeNull();
    const steps = screen.getByRole('list', { name: 'Steps' });
    expect(
      within(steps)
        .getAllByRole('checkbox')
        .every((box) => box.hasAttribute('disabled')),
    ).toBe(true);
    expect(within(steps).queryByRole('button', { name: /note/u })).toBeNull();
    expect(screen.queryByRole('form', { name: 'Add step' })).toBeNull();
  });

  it('lets a manager re-open a signed list with a reason, and keeps the earlier signature listed', async () => {
    const api = signedApi([signoffOf()]);
    render(<App initialPath={PAGE} />);
    const section = await screen.findByRole('region', { name: 'Customer sign-off' });
    fireEvent.click(within(section).getByRole('button', { name: 'Re-open' }));
    const form = screen.getByRole('form', { name: 'Re-open' });
    fireEvent.submit(form);
    expect(await within(form).findByRole('alert')).toHaveTextContent(
      'Say why it is being re-opened',
    );
    fireEvent.change(within(form).getByLabelText('Why it is being re-opened'), {
      target: { value: 'One more access point' },
    });
    fireEvent.submit(form);
    await waitFor(() => {
      expect(
        api.calls.find((call) => call.path === `/api/signoffs/${SIGNOFF_ID}/reopen`),
      ).toMatchObject({
        body: { reason: 'One more access point' },
      });
    });
    expect(
      await within(section).findByText('Not signed off yet — the customer signs here at handover.'),
    ).toBeInTheDocument();
    const earlier = within(section).getByRole('list', { name: 'Earlier sign-offs' });
    expect(earlier).toHaveTextContent('Re-opened by Randy N');
    expect(earlier).toHaveTextContent('One more access point');
    expect(await screen.findByRole('button', { name: 'Edit checklist' })).toBeInTheDocument();
  });
});

describe('ChecklistPage for a field seat', () => {
  it('lets a field seat step and sign the list, and not rename, delete, or unwrite a step', async () => {
    checklistApi({}, fieldSession);
    render(<App initialPath={PAGE} />);
    await screen.findByRole('heading', { level: 1, name: 'Commissioning' });
    const steps = screen.getByRole('list', { name: 'Steps' });
    for (const box of within(steps).getAllByRole('checkbox')) {
      expect(box).toBeEnabled();
    }
    expectOffered(['Add step', 'Sign off']);
    // More is where Delete would be: nothing in it, so not drawn.
    expectNotOffered(['Edit checklist', 'More actions', 'Delete Commissioning', /^Remove step /u]);
  });

  it('still offers its maker the rename, the delete, and each step’s removal', async () => {
    checklistApi();
    render(<App initialPath={PAGE} />);
    await screen.findByRole('heading', { level: 1, name: 'Commissioning' });
    fireEvent.click(screen.getByRole('button', { name: 'More actions' }));
    expectOffered(['Edit checklist', 'Delete Commissioning', 'Add step', 'Sign off']);
    expect(screen.getAllByRole('button', { name: /^Remove step /u }).length).toBeGreaterThan(0);
  });
});
