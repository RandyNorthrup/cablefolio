// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { formatDay } from '../../shared/date-format.ts';
import { App } from '../App.tsx';
import { CHECKLIST_IDS } from '../test-utils/checklists.ts';
import { fakeApi } from '../test-utils/fake-api.ts';
import { expectNotOffered, expectOffered, fieldSession } from '../test-utils/field-seat.tsx';
import { drop, IDS, propertyPath, signedInSession, switchItem } from '../test-utils/fixtures.ts';
import { underPropertyRoutes } from '../test-utils/page-routes.ts';
import type { Signoff } from '../../shared/schemas/signoff.ts';
import type {
  WorkOrder,
  WorkOrderDetail,
  WorkOrderLineView,
} from '../../shared/schemas/work-order.ts';

// The work order page: the order's standing in the header, a row per line (a
// task, on the page) whose box writes the moment it is touched, the material
// list, a sheet that adds a task from the property's own devices, and Complete
// behind a confirm that says what it will install.

const ORDER_ID = 'f0f0f0f0-f0f0-4f0f-8f0f-f0f0f0f0f0f0';
const LINE_ID = 'f1f1f1f1-f1f1-4f1f-8f1f-f1f1f1f1f1f1';
const AT = '2026-09-15T09:00:00.000Z';
const PAGE = `/work-orders/${ORDER_ID}`;

const order: WorkOrder = {
  id: ORDER_ID,
  propertyId: IDS.property,
  title: 'Second-floor fit-out',
  state: 'planned',
  scheduledOn: '2026-10-01',
  assignee: 'Ana',
  notes: 'Bring the long ladder.',
  userId: IDS.owner,
  username: 'randy',
  displayName: '',
  createdAt: AT,
  updatedAt: AT,
  completedAt: null,
  closeReason: '',
  ticketRef: '',
  ticketUrl: '',
};

const switchLine: WorkOrderLineView = {
  id: LINE_ID,
  workOrderId: ORDER_ID,
  position: 0,
  kind: 'item',
  subjectId: switchItem.id,
  note: 'Rack 1, U12',
  done: false,
  createdAt: AT,
  subject: {
    kind: 'item',
    id: switchItem.id,
    name: switchItem.name,
    status: 'planned',
    item: { type: 'switch', make: 'Ubiquiti', model: 'USW-24-PoE' },
  },
};

const RUN_LINE_ID = 'f2f2f2f2-f2f2-4f2f-8f2f-f2f2f2f2f2f2';
const SHORT_RUN_LINE_ID = 'f3f3f3f3-f3f3-4f3f-8f3f-f3f3f3f3f3f3';
const LIST_LINE_ID = 'f4f4f4f4-f4f4-4f4f-8f4f-f4f4f4f4f4f4';

/** The cat6 run under the desk, on the order with its length. */
const runLine: WorkOrderLineView = {
  ...switchLine,
  id: RUN_LINE_ID,
  position: 1,
  kind: 'drop',
  subjectId: drop.id,
  note: '',
  subject: {
    kind: 'drop',
    id: drop.id,
    name: drop.label,
    status: 'active',
    drop: { cableType: 'cat6', lengthValue: 75, lengthUnit: 'ft' },
  },
};

/** The commissioning checklist, part way through. */
const listLine: WorkOrderLineView = {
  ...switchLine,
  id: LIST_LINE_ID,
  position: 3,
  kind: 'checklist',
  subjectId: CHECKLIST_IDS.commissioning,
  note: '',
  subject: {
    kind: 'checklist',
    id: CHECKLIST_IDS.commissioning,
    name: 'Commissioning',
    status: '',
    checklist: { done: 1, na: 0, total: 3 },
  },
};

function workOrderApi(
  lines: readonly WorkOrderLineView[] = [switchLine],
  overrides: Partial<WorkOrder> = {},
  session: Record<string, unknown> = signedInSession,
  signoffs: readonly Signoff[] = [],
) {
  let detail: WorkOrderDetail = {
    workOrder: { ...order, ...overrides },
    lines: [...lines],
    materials:
      lines.length === 0 ? [] : [{ label: 'Ubiquiti USW-24-PoE', count: 1, detail: 'Switch' }],
    signoffs: [...signoffs],
    path: propertyPath,
  };
  return fakeApi({
    ...underPropertyRoutes(session),
    [`DELETE /api/work-orders/${ORDER_ID}`]: { status: HTTP_STATUS.NO_CONTENT },
    [`GET /api/properties/${IDS.property}/inventory`]: {
      status: HTTP_STATUS.OK,
      body: { items: [switchItem, { ...switchItem, id: IDS.owner, name: 'Spare switch' }] },
    },
    [`GET /api/properties/${IDS.property}/checklists`]: {
      status: HTTP_STATUS.OK,
      body: { checklists: [] },
    },
    [`GET /api/work-orders/${ORDER_ID}`]: () => ({ status: HTTP_STATUS.OK, body: detail }),
    [`PATCH /api/work-orders/${ORDER_ID}`]: (body: unknown) => {
      const updated: WorkOrder = { ...detail.workOrder, ...(body as Partial<WorkOrder>) };
      detail = { ...detail, workOrder: updated };
      return { status: HTTP_STATUS.OK, body: { workOrder: updated } };
    },
    [`PATCH /api/work-order-lines/${LINE_ID}`]: (body: unknown) => {
      const patch = body as { done?: boolean };
      const line = { ...switchLine, done: patch.done ?? switchLine.done };
      detail = { ...detail, lines: [line] };
      return { status: HTTP_STATUS.OK, body: { line } };
    },
    [`DELETE /api/work-order-lines/${LINE_ID}`]: () => {
      detail = { ...detail, lines: detail.lines.filter((line) => line.id !== LINE_ID) };
      return { status: HTTP_STATUS.NO_CONTENT };
    },
    [`POST /api/work-orders/${ORDER_ID}/complete`]: (body: unknown) => {
      const payload = (body as { verifyLineIds?: string[]; reason?: string } | undefined) ?? {};
      const done: WorkOrder = {
        ...order,
        state: 'done',
        completedAt: AT,
        closeReason: payload.reason ?? '',
      };
      detail = { ...detail, workOrder: done, lines: [{ ...switchLine, done: true }] };
      return {
        status: HTTP_STATUS.OK,
        body: {
          workOrder: done,
          installed: [switchItem.id],
          verified: payload.verifyLineIds ?? [],
        },
      };
    },
    [`POST /api/work-orders/${ORDER_ID}/lines`]: (body: unknown) => {
      const input = body as { kind: string; subjectId: string; note: string };
      const line: WorkOrderLineView = {
        ...switchLine,
        id: IDS.owner,
        position: 1,
        subjectId: input.subjectId,
        note: input.note,
        subject: { ...switchLine.subject, id: input.subjectId, name: 'Spare switch' },
      };
      detail = { ...detail, lines: [...detail.lines, line] };
      return { status: HTTP_STATUS.CREATED, body: { line } };
    },
  });
}

/** Opens the sheet behind Add task and returns the form in it. */
function openAddTask(): HTMLElement {
  fireEvent.click(screen.getByRole('button', { name: 'Add task' }));
  return screen.getByRole('form', { name: 'Add to the work order' });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('WorkOrderPage', () => {
  it('shows the order, its lines, and the materials, and checks a line the moment it is touched', async () => {
    const api = workOrderApi();
    render(<App initialPath={PAGE} />);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Second-floor fit-out' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Planned')).toBeInTheDocument();
    // The day reads as the locale writes a date, as every other date here does.
    const day = formatDay('2026-10-01');
    expect(screen.getByText(day)).toBeInTheDocument();
    expect(screen.queryByText('2026-10-01')).not.toBeInTheDocument();
    expect(screen.getByText('0 of 1 done')).toBeInTheDocument();
    // Who made it and when read as one phrase, the room of two facts: in one it
    // wrapped and left "PM" alone on a line.
    expect(screen.getByText('Made by').parentElement).toHaveAttribute('data-wide');
    expect(screen.getByText('Progress').parentElement).not.toHaveAttribute('data-wide');
    expect(screen.getByText('Bring the long ladder.')).toBeInTheDocument();
    const lines = screen.getByRole('list', { name: 'Work order tasks' });
    expect(within(lines).getByRole('link', { name: switchItem.name })).toHaveAttribute(
      'href',
      `/items/${switchItem.id}`,
    );
    // The note ends the line that says what the device is.
    expect(
      within(lines).getByText('Switch · Ubiquiti USW-24-PoE · Planned · Rack 1, U12'),
    ).toBeInTheDocument();
    const materials = screen.getByRole('table', { name: 'Materials' });
    // In its own sideways-scrolling box, like every table in the app.
    expect(materials.parentElement?.className).toContain('scroll');
    expect(within(materials).getByText('Ubiquiti USW-24-PoE')).toBeInTheDocument();
    // The count leads, beside what it counts.
    expect(
      within(materials)
        .getAllByRole('columnheader')
        .map((header) => header.textContent),
    ).toEqual(['How many', 'Bring', 'Detail']);
    fireEvent.click(within(lines).getByRole('checkbox', { name: `Done: ${switchItem.name}` }));
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'PATCH')?.body).toEqual({ done: true });
    });
    expect(await screen.findByText('1 of 1 done')).toBeInTheDocument();
  });

  it('keeps the add-a-task form in a sheet behind Add task, and gives each task the shared checkbox', async () => {
    const api = workOrderApi();
    render(<App initialPath={PAGE} />);
    await screen.findByRole('heading', { level: 1, name: 'Second-floor fit-out' });
    // Nothing stands under the tasks until it is asked for.
    expect(screen.queryByRole('form', { name: 'Add to the work order' })).toBeNull();
    const form = openAddTask();
    expect(form.closest('[role="dialog"]')).toBe(screen.getByRole('dialog', { name: 'Add task' }));
    // It is stacked as every other form in a sheet is.
    expect(form.className).toContain('stack-form');
    fireEvent.click(within(form).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(api.calls.some((call) => call.method === 'POST')).toBe(false);
    // Each line's check wears the shared checkbox, not a bare native box.
    const lines = screen.getByRole('list', { name: 'Work order tasks' });
    const tick = within(lines).getByRole('checkbox', { name: `Done: ${switchItem.name}` });
    expect(tick.closest('label')?.className).toContain('checkbox');
  });

  it('leaves closing the order to Complete, which checks its records first', async () => {
    workOrderApi();
    render(<App initialPath={PAGE} />);
    await screen.findByRole('heading', { level: 1, name: 'Second-floor fit-out' });
    fireEvent.click(screen.getByRole('button', { name: 'Edit work order' }));
    const sheet = await screen.findByRole('form', { name: 'Save work order' });
    const state = within(sheet).getByLabelText<HTMLSelectElement>('State');
    expect([...state.options].map((option) => option.value)).not.toContain('done');
    expect(state).toHaveAccessibleDescription('To close the order, choose Complete on its page');
  });

  it('adds a task from the property’s own devices, leaving out what is already listed', async () => {
    const api = workOrderApi();
    render(<App initialPath={PAGE} />);
    await screen.findByRole('heading', { level: 1, name: 'Second-floor fit-out' });
    const form = openAddTask();
    const device = within(form).getByLabelText<HTMLSelectElement>('Device');
    // The property's inventory arrives a moment after the order does.
    await waitFor(() => {
      expect([...device.options].some((option) => option.label.startsWith('Spare switch'))).toBe(
        true,
      );
    });
    const offered = [...device.options].map((option) => option.label);
    // The switch already on the order is not offered twice.
    expect(offered.some((label) => label.startsWith(switchItem.name))).toBe(false);
    fireEvent.change(device, { target: { value: IDS.owner } });
    fireEvent.change(within(form).getByLabelText('Note'), { target: { value: 'From the van' } });
    fireEvent.submit(form);
    await waitFor(() => {
      expect(api.calls.find((call) => call.path.endsWith('/lines'))?.body).toEqual({
        kind: 'item',
        subjectId: IDS.owner,
        note: 'From the van',
      });
    });
    const lines = screen.getByRole('list', { name: 'Work order tasks' });
    expect(await within(lines).findByRole('link', { name: 'Spare switch' })).toBeInTheDocument();
    // Saved, the sheet closes over the longer list.
    expect(screen.queryByRole('dialog', { name: 'Add task' })).toBeNull();
    expect(within(lines).getAllByRole('listitem')).toHaveLength(2);
  });

  it('goes back to the property’s work, the part it was opened from', async () => {
    workOrderApi();
    render(<App initialPath={PAGE} />);
    const back = await screen.findByRole('link', { name: 'Back to Clinic' });
    expect(back).toHaveAttribute('href', `/properties/${IDS.property}/work`);
    fireEvent.click(back);
    expect(await screen.findByRole('heading', { level: 1, name: 'Clinic' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Work' })).toHaveAttribute('aria-current', 'page');
  });

  it('completes the order behind a close gate requiring verification or a reason, then offers no Complete', async () => {
    const api = workOrderApi();
    render(<App initialPath={PAGE} />);
    await screen.findByRole('heading', { level: 1, name: 'Second-floor fit-out' });
    fireEvent.click(screen.getByRole('button', { name: 'Complete' }));
    const sheet = screen.getByRole('group', { name: 'Confirm completing Second-floor fit-out' });
    expect(sheet).toHaveTextContent('1 planned device on it becomes installed');
    const confirmButton = within(sheet).getByRole('button', { name: 'Complete' });
    // Blocked while the unaddressed device is neither verified nor explained.
    expect(confirmButton).toBeDisabled();
    fireEvent.click(within(sheet).getByRole('checkbox', { name: `Verify ${switchItem.name}` }));
    expect(confirmButton).toBeEnabled();
    fireEvent.click(confirmButton);
    await waitFor(() => {
      expect(api.calls.some((call) => call.path.endsWith('/complete'))).toBe(true);
    });
    const post = api.calls.find((call) => call.path.endsWith('/complete'));
    expect(post?.body).toEqual({ verifyLineIds: [LINE_ID], reason: '' });
    expect(await screen.findByText('Done')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Complete' })).not.toBeInTheDocument();
  });

  it('supports Verify all and closing with a recorded reason when an open checklist stays unaddressed', async () => {
    const api = workOrderApi([switchLine, runLine, listLine]);
    render(<App initialPath={PAGE} />);
    await screen.findByRole('heading', { level: 1, name: 'Second-floor fit-out' });
    fireEvent.click(screen.getByRole('button', { name: 'Complete' }));
    const sheet = screen.getByRole('group', { name: 'Confirm completing Second-floor fit-out' });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Verify all' }));
    // Still disabled because the open checklist has unresolved steps.
    const confirmButton = within(sheet).getByRole('button', { name: 'Complete' });
    expect(confirmButton).toBeDisabled();
    fireEvent.change(
      within(sheet).getByLabelText('Reason for closing without updating or verifying'),
      { target: { value: 'Customer deferred final checklist' } },
    );
    expect(confirmButton).toBeEnabled();
    fireEvent.click(confirmButton);
    await waitFor(() => {
      expect(api.calls.some((call) => call.path.endsWith('/complete'))).toBe(true);
    });
    const post = api.calls.find((call) => call.path.endsWith('/complete'));
    expect(post?.body).toEqual({
      verifyLineIds: [LINE_ID, RUN_LINE_ID],
      reason: 'Customer deferred final checklist',
    });
    expect(await screen.findByText('Customer deferred final checklist')).toBeInTheDocument();
  });

  it('names a run by its cable and length and a checklist by its progress, and removes a line behind a confirm', async () => {
    const shortRun: WorkOrderLineView = {
      ...runLine,
      id: SHORT_RUN_LINE_ID,
      position: 2,
      subject: {
        ...runLine.subject,
        drop: { cableType: 'cat6', lengthValue: null, lengthUnit: 'ft' },
      },
    };
    const api = workOrderApi([switchLine, runLine, shortRun, listLine]);
    render(<App initialPath={PAGE} />);
    await screen.findByRole('heading', { level: 1, name: 'Second-floor fit-out' });
    const lines = screen.getByRole('list', { name: 'Work order tasks' });
    const rows = within(lines).getAllByRole('listitem');
    expect(rows[0]).toHaveTextContent(
      'Core switchDeviceSwitch · Ubiquiti USW-24-PoE · Planned · Rack 1, U12',
    );
    expect(rows[1]).toHaveTextContent('D-01Cable runCat6 · 75 ft');
    expect(rows[2]).toHaveTextContent('D-01Cable runCat6');
    expect(rows[2]).not.toHaveTextContent('ft');
    expect(rows[3]).toHaveTextContent('CommissioningChecklist1 of 3 done');
    expect(within(rows[3]!).getByRole('link', { name: 'Commissioning' })).toHaveAttribute(
      'href',
      `/checklists/${CHECKLIST_IDS.commissioning}`,
    );
    fireEvent.click(
      within(lines).getByRole('button', { name: `Remove ${switchItem.name} from the work order` }),
    );
    const sheet = screen.getByRole('group', { name: `Confirm removing ${switchItem.name}` });
    expect(sheet).toHaveTextContent('The device itself stays on the map');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Remove' }));
    await waitFor(() => {
      expect(api.calls.some((call) => call.method === 'DELETE')).toBe(true);
    });
    await waitFor(() => {
      expect(within(lines).queryByRole('link', { name: switchItem.name })).toBeNull();
    });
    expect(screen.queryByRole('group', { name: /Confirm removing/u })).toBeNull();
  });

  it('offers the property’s runs and checklists by kind, saying when there is nothing to add', async () => {
    workOrderApi([]);
    render(<App initialPath={PAGE} />);
    await screen.findByRole('heading', { level: 1, name: 'Second-floor fit-out' });
    expect(
      screen.getByText(
        'Nothing listed yet — add the devices, runs, and checklists the work covers.',
      ),
    ).toBeInTheDocument();
    const form = openAddTask();
    fireEvent.change(within(form).getByLabelText('Kind'), { target: { value: 'drop' } });
    const run = within(form).getByLabelText<HTMLSelectElement>('Cable run');
    expect([...run.options].map((option) => option.label)).toEqual([
      'Choose a cable run',
      'CBL-0001 · Cat6',
    ]);
    fireEvent.change(within(form).getByLabelText('Kind'), { target: { value: 'checklist' } });
    const list = within(form).getByLabelText<HTMLSelectElement>('Checklist');
    expect([...list.options].map((option) => option.label)).toEqual([
      'Nothing on this property to add',
    ]);
  });
});

describe('WorkOrderPage: deleting, permissions, and the complete confirm’s count', () => {
  it('deletes the order behind a confirm that counts its tasks, then goes back to the property', async () => {
    const api = workOrderApi([]);
    render(<App initialPath={PAGE} />);
    await screen.findByRole('heading', { level: 1, name: 'Second-floor fit-out' });
    expect(
      screen.getByText('Nothing to bring yet: list the devices and runs the work needs.'),
    ).toBeInTheDocument();
    // Delete waits behind More, out of reach until it is opened.
    expect(screen.queryByRole('button', { name: 'Delete Second-floor fit-out' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'More actions' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete Second-floor fit-out' }));
    const sheet = screen.getByRole('group', { name: 'Confirm deleting Second-floor fit-out' });
    expect(sheet).toHaveTextContent('and its 0 tasks');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Delete' }));
    await waitFor(() => {
      expect(api.calls.some((call) => call.method === 'DELETE')).toBe(true);
    });
    expect(await screen.findByRole('heading', { level: 1, name: 'Clinic' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Work' })).toHaveAttribute('aria-current', 'page');
  });

  it('offers Delete only to whoever made the order or a manager, and says when completing changes nothing', async () => {
    workOrderApi(
      [runLine],
      {
        userId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
        username: 'sam',
        notes: '',
        scheduledOn: null,
      },
      { ...signedInSession, role: 'user' },
    );
    render(<App initialPath={PAGE} />);
    await screen.findByRole('heading', { level: 1, name: 'Second-floor fit-out' });
    // Delete is all that More would hold, so More is not drawn either.
    expect(screen.queryByRole('button', { name: 'More actions' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Delete/u })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Notes' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Complete' }));
    const sheet = screen.getByRole('group', { name: 'Confirm completing Second-floor fit-out' });
    expect(sheet).toHaveTextContent('It lists no planned devices, so nothing on the map changes.');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('group', { name: /Confirm completing/u })).toBeNull();
  });

  it('counts the planned devices the complete would install', async () => {
    workOrderApi([
      switchLine,
      {
        ...switchLine,
        id: RUN_LINE_ID,
        subjectId: IDS.owner,
        subject: { ...switchLine.subject, id: IDS.owner, name: 'Spare switch' },
      },
    ]);
    render(<App initialPath={PAGE} />);
    await screen.findByRole('heading', { level: 1, name: 'Second-floor fit-out' });
    fireEvent.click(screen.getByRole('button', { name: 'Complete' }));
    expect(
      screen.getByRole('group', { name: 'Confirm completing Second-floor fit-out' }),
    ).toHaveTextContent('2 planned devices on it become installed');
  });

  it('shows a signed order locked: its signer, and no Edit, Complete, Delete, checks, or new tasks', async () => {
    const signed: Signoff = {
      id: 'c3c3c3c3-c3c3-4c3c-8c3c-c3c3c3c3c3c3',
      checklistId: null,
      workOrderId: ORDER_ID,
      signerName: 'Ben Okafor',
      signerRole: '',
      method: 'typed',
      contentType: null,
      width: null,
      height: null,
      signedAt: AT,
      userId: IDS.owner,
      username: 'randy',
      displayName: '',
      reopenedAt: null,
      reopenedBy: null,
      reopenedByUsername: '',
      reopenedByDisplayName: '',
      reopenReason: '',
    };
    workOrderApi([switchLine], {}, signedInSession, [signed]);
    render(<App initialPath={PAGE} />);
    await screen.findByRole('heading', { level: 1, name: 'Second-floor fit-out' });
    const section = screen.getByRole('region', { name: 'Customer sign-off' });
    expect(section).toHaveTextContent('Typed signature: Ben Okafor');
    expect(section).toHaveTextContent(
      'Signed by typing their name: Ben Okafor · captured by randy',
    );
    expect(within(section).getByRole('button', { name: 'Re-open' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit work order' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Complete' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'More actions' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete Second-floor fit-out' })).toBeNull();
    const lines = screen.getByRole('list', { name: 'Work order tasks' });
    expect(
      within(lines).getByRole('checkbox', { name: `Done: ${switchItem.name}` }),
    ).toBeDisabled();
    expect(within(lines).queryByRole('button', { name: /^Remove /u })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add task' })).toBeNull();
  });

  it('offers an unsigned order the customer’s sign-off, saying which tasks are open', async () => {
    workOrderApi();
    render(<App initialPath={PAGE} />);
    await screen.findByRole('heading', { level: 1, name: 'Second-floor fit-out' });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const section = screen.getByRole('region', { name: 'Customer sign-off' });
    fireEvent.click(within(section).getByRole('button', { name: 'Sign off' }));
    expect(screen.getByRole('form', { name: 'Sign off' })).toHaveTextContent(
      '1 task is not done yet',
    );
    expect(screen.getByRole('button', { name: 'Edit work order' })).toBeInTheDocument();
    vi.restoreAllMocks();
  });

  it('shows a linked PSA ticket in the header and refuses unsafe links', async () => {
    const api = workOrderApi([switchLine], {
      ticketRef: 'HALO-4821',
      ticketUrl: 'https://psa.example/tickets/4821',
    });
    render(<App initialPath={PAGE} />);
    const link = await screen.findByRole('link', { name: 'HALO-4821' });
    expect(link).toHaveAttribute('href', 'https://psa.example/tickets/4821');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    fireEvent.click(screen.getByRole('button', { name: 'Edit work order' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit work order' });
    fireEvent.change(within(dialog).getByLabelText('Ticket reference'), {
      target: { value: 'SYNC-99' },
    });
    fireEvent.change(within(dialog).getByLabelText('Ticket URL'), {
      target: { value: 'https://syncro.example/tickets/99' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save work order' }));
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'PATCH')?.body).toMatchObject({
        ticketRef: 'SYNC-99',
        ticketUrl: 'https://syncro.example/tickets/99',
      });
    });
  });

  it('renders ticketRef as plain text when ticketUrl is not a safe http(s) URL', async () => {
    workOrderApi([switchLine], {
      ticketRef: 'INC-77',
      ticketUrl: 'javascript:alert(1)',
    });
    render(<App initialPath={PAGE} />);
    await screen.findByText('INC-77');
    expect(screen.queryByRole('link', { name: 'INC-77' })).toBeNull();
  });
});

describe('WorkOrderPage for a field seat', () => {
  it('offers a field seat the customer’s sign-off and nothing that changes the order', async () => {
    workOrderApi([switchLine], {}, fieldSession);
    render(<App initialPath={PAGE} />);
    await screen.findByRole('heading', { level: 1, name: 'Second-floor fit-out' });
    expectOffered(['Sign off']);
    expectNotOffered([
      'Edit work order',
      'Complete',
      // Where Delete would be: nothing in it, so not drawn.
      'More actions',
      'Delete Second-floor fit-out',
      'Add task',
      `Remove ${switchItem.name} from the work order`,
    ]);
    // Each line's check reads as it stands, as a signed order's do.
    expect(screen.getByRole('checkbox', { name: `Done: ${switchItem.name}` })).toBeDisabled();
  });

  it('still offers its maker every one of them', async () => {
    workOrderApi([switchLine]);
    render(<App initialPath={PAGE} />);
    await screen.findByRole('heading', { level: 1, name: 'Second-floor fit-out' });
    fireEvent.click(screen.getByRole('button', { name: 'More actions' }));
    expectOffered([
      'Edit work order',
      'Complete',
      'Delete Second-floor fit-out',
      'Add task',
      `Remove ${switchItem.name} from the work order`,
      'Sign off',
    ]);
    expect(screen.getByRole('checkbox', { name: `Done: ${switchItem.name}` })).toBeEnabled();
  });
});
