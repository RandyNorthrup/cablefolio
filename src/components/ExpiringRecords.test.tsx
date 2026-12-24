// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { formatDay } from '../../shared/date-format.ts';
import { useAddRecord } from '../api/records.ts';
import { createQueryClient } from '../App.tsx';
import { fakeApi, type FakeHandler } from '../test-utils/fake-api.ts';
import { IDS, signedInSession } from '../test-utils/fixtures.ts';
import { ExpiringRecords } from './ExpiringRecords.tsx';
import { RecordForm } from './forms/RecordForm.tsx';
import { Section } from './Section.tsx';
import { ToastProvider, ToastRegion } from './Toast.tsx';
import type { ExpiringRecord } from '../../shared/schemas/record.ts';

// The Records section on a client page: expiring things that are not devices,
// the soonest first, with an "Expired" or "Expiring soon" flag, added through
// the section's own button, edited through the sheet form, and removed after a
// confirm.

const RECORD_IDS = {
  cert: 'c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1',
  domain: 'd2d2d2d2-d2d2-4d2d-8d2d-d2d2d2d2d2d2',
  licence: 'e3e3e3e3-e3e3-4e3e-8e3e-e3e3e3e3e3e3',
} as const;
const AT = '2026-09-06T08:00:00.000Z';

// The file runs ten hours west of Greenwich, with no summer time, where a
// stored day read as midnight UTC would be the evening before: an expiry shown
// there proves the day is written where it is held. The zone is set before
// anything is imported, since the formatters are made on loading.
const { HOME_ZONE, WEST } = vi.hoisted(() => {
  const zones = {
    HOME_ZONE: new Intl.DateTimeFormat().resolvedOptions().timeZone,
    WEST: 'Pacific/Honolulu',
  };
  vi.stubEnv('TZ', zones.WEST);
  return zones;
});
/** How the locale writes a day held at midnight UTC, the way a stored day is. */
const STORED_DAY = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' });
const LIST = `GET /api/clients/${IDS.client}/records`;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** A date `offset` days from now, matching how the component judges expiry. */
function day(offset: number): string {
  return new Date(Date.now() + offset * MS_PER_DAY).toISOString().slice(0, 'YYYY-MM-DD'.length);
}

function record(overrides: Partial<ExpiringRecord>): ExpiringRecord {
  return {
    id: RECORD_IDS.cert,
    clientId: IDS.client,
    kind: 'ssl_certificate',
    name: 'wildcard.example',
    identifier: '',
    expiresOn: day(200),
    renewalNotes: '',
    createdAt: AT,
    updatedAt: AT,
    ...overrides,
  };
}

/** The client page renders the list beside the section's own "Add record" button. */
function RecordsSection() {
  const add = useAddRecord(IDS.client);
  return (
    <Section
      title="Records"
      addLabel="Add record"
      addForm={(close) => (
        <RecordForm mutation={add} submitLabel="Add record" onSaved={close} onCancel={close} />
      )}
    >
      <ExpiringRecords clientId={IDS.client} />
    </Section>
  );
}

function renderRecords(routes: Record<string, FakeHandler>) {
  const api = fakeApi({
    'GET /api/auth/session': { status: HTTP_STATUS.OK, body: signedInSession },
    [LIST]: { status: HTTP_STATUS.OK, body: { records: [] } },
    ...routes,
  });
  render(
    <QueryClientProvider client={createQueryClient()}>
      <ToastProvider>
        <RecordsSection />
        <ToastRegion />
      </ToastProvider>
    </QueryClientProvider>,
  );
  return { api };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

afterAll(() => {
  // Setting TZ moves the process's zone and removing it does not, so the
  // run's own zone is set back before the variable is.
  vi.stubEnv('TZ', HOME_ZONE);
  vi.unstubAllEnvs();
});

describe('ExpiringRecords', () => {
  it('lists each record with its kind and expiry, flagging the expired and the soon', async () => {
    const expired = record({ id: RECORD_IDS.cert, name: 'old-cert.example', expiresOn: day(-5) });
    const soon = record({
      id: RECORD_IDS.domain,
      kind: 'domain',
      name: 'soon.example',
      expiresOn: day(20),
    });
    const later = record({
      id: RECORD_IDS.licence,
      kind: 'licence',
      name: 'far.example',
      expiresOn: day(300),
    });
    renderRecords({
      [LIST]: { status: HTTP_STATUS.OK, body: { records: [expired, soon, later] } },
    });
    const list = await screen.findByRole('list', { name: 'Records' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows).toHaveLength(3);
    expect(within(rows[0] ?? list).getByText('Expired')).toBeInTheDocument();
    expect(within(rows[1] ?? list).getByText('Expiring soon')).toBeInTheDocument();
    // The far-off record carries neither flag.
    expect(within(rows[2] ?? list).queryByText('Expired')).not.toBeInTheDocument();
    expect(within(rows[2] ?? list).queryByText('Expiring soon')).not.toBeInTheDocument();
    expect(rows[1]).toHaveTextContent('Domain');
  });

  it('writes an expiry as its own day west of Greenwich, never the evening before', async () => {
    expect(new Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(WEST);
    renderRecords({
      [LIST]: {
        status: HTTP_STATUS.OK,
        body: { records: [record({ expiresOn: '2027-03-01' })] },
      },
    });
    const list = await screen.findByRole('list', { name: 'Records' });
    const expiry = within(list).getByText(STORED_DAY.format(Date.UTC(2027, 2, 1)));
    expect(expiry).toHaveAttribute('datetime', '2027-03-01');
    expect(expiry.parentElement).toHaveTextContent(`Expires ${formatDay('2027-03-01')}`);
    // Midnight UTC of that day is the evening of 28 February here.
    expect(within(list).queryByText(STORED_DAY.format(Date.UTC(2027, 1, 28)))).toBeNull();
    expect(list).not.toHaveTextContent('2027-03-01');
  });

  it('says when there are none, and adds one through the section form', async () => {
    const { api } = renderRecords({
      [`POST /api/clients/${IDS.client}/records`]: {
        status: HTTP_STATUS.CREATED,
        body: { record: record({}) },
      },
    });
    expect(await screen.findByText(/No records yet/u)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add record' }));
    const form = screen.getByRole('form', { name: 'Add record' });
    // A blank name is refused before anything is sent.
    fireEvent.submit(form);
    expect(await within(form).findByText('A name is needed')).toBeInTheDocument();
    fireEvent.change(within(form).getByLabelText('Kind'), { target: { value: 'domain' } });
    fireEvent.change(within(form).getByLabelText('Name'), { target: { value: 'acme.example' } });
    fireEvent.change(within(form).getByLabelText('Expiry'), { target: { value: '2027-06-01' } });
    fireEvent.submit(form);
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'POST')?.body).toEqual({
        id: expect.any(String),
        kind: 'domain',
        name: 'acme.example',
        identifier: '',
        expiresOn: '2027-06-01',
        renewalNotes: '',
      });
    });
  });

  it('edits a record from its stored values and removes one after a confirm', async () => {
    const cert = record({
      id: RECORD_IDS.cert,
      name: 'star.example',
      identifier: 'FP-9A2C',
      renewalNotes: 'At the CA',
    });
    const { api } = renderRecords({
      [LIST]: { status: HTTP_STATUS.OK, body: { records: [cert] } },
      [`PATCH /api/records/${RECORD_IDS.cert}`]: {
        status: HTTP_STATUS.OK,
        body: { record: { ...cert, name: 'star.example.com' } },
      },
      [`DELETE /api/records/${RECORD_IDS.cert}`]: { status: HTTP_STATUS.NO_CONTENT },
    });
    fireEvent.click(
      await screen.findByRole('button', { name: 'Edit the SSL certificate star.example' }),
    );
    const form = screen.getByRole('form', { name: 'Save record' });
    expect(within(form).getByLabelText('Name')).toHaveValue('star.example');
    expect(within(form).getByLabelText('Renewal notes')).toHaveValue('At the CA');
    fireEvent.change(within(form).getByLabelText('Name'), {
      target: { value: 'star.example.com' },
    });
    fireEvent.submit(form);
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'PATCH')?.body).toMatchObject({
        name: 'star.example.com',
      });
    });

    fireEvent.click(
      await screen.findByRole('button', { name: 'Remove the SSL certificate star.example' }),
    );
    const confirm = screen.getByRole('group', { name: 'Confirm: Remove record?' });
    fireEvent.click(within(confirm).getByRole('button', { name: 'Remove' }));
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'DELETE')?.path).toBe(
        `/api/records/${RECORD_IDS.cert}`,
      );
    });
  });
});
