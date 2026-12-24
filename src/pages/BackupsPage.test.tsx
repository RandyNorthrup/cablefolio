// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as z from 'zod/mini';
import { HTTP_STATUS } from '../../shared/constants.ts';
import {
  type BackupDestination,
  backupDestinationPatchSchema,
  type BackupRun,
} from '../../shared/schemas/backup.ts';
import { App } from '../App.tsx';
import { type FakeHandler, fakeApi } from '../test-utils/fake-api.ts';
import { organizationFixture, signedInSession, unbilledFixture } from '../test-utils/fixtures.ts';

// The Backups page: a manager's list of destinations with each one's schedule
// and newest run, adding one (the passphrase twice, the secret never shown
// back), testing it, backing up now, the history, a change that keeps the
// stored secret unless one is typed, and the notes for a missing key or mail.

afterEach(() => {
  vi.unstubAllGlobals();
});

const AT = '2026-11-14T03:00:12.000Z';
const PASSPHRASE = 'a passphrase long enough to pass';

const succeeded: BackupRun = {
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
  destinationId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1',
  trigger: 'scheduled',
  outcome: 'succeeded',
  startedAt: AT,
  finishedAt: AT,
  archiveKey: 'nightly/backup-20261114T030012Z-aaaaaaaa.enc',
  manifestKey: 'nightly/backup-20261114T030012Z-aaaaaaaa.manifest.json',
  bytes: 2_500_000,
  parts: 1,
  files: 12,
  message: 'Backed up 420 rows and 12 files (2.1 MB) as 2.4 MB in 1 part.',
  prunedAt: null,
  username: '',
};

const offsite: BackupDestination = {
  id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1',
  name: 'Offsite R2',
  provider: 'r2',
  endpoint: 'https://account.r2.cloudflarestorage.com',
  region: 'auto',
  bucket: 'docs-backups',
  prefix: 'nightly/',
  accessKeyId: 'AKIDEXAMPLE',
  keep: 7,
  hourUtc: 3,
  enabled: true,
  createdByUsername: 'randy',
  createdAt: AT,
  updatedAt: AT,
  lastRun: succeeded,
};

const paused: BackupDestination = {
  ...offsite,
  id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2',
  name: 'Old S3',
  provider: 's3',
  enabled: false,
  lastRun: null,
};

interface Options {
  readonly destinations?: BackupDestination[];
  readonly credentials?: boolean;
  readonly mail?: boolean;
  readonly role?: 'owner' | 'user';
  readonly routes?: Record<string, FakeHandler>;
}

function backupsApi({
  destinations = [offsite, paused],
  credentials = true,
  mail = true,
  role = 'owner',
  routes = {},
}: Options = {}) {
  return fakeApi({
    'GET /api/auth/session': {
      status: HTTP_STATUS.OK,
      body: { ...signedInSession, role, credentials },
    },
    'GET /api/backups': { status: HTTP_STATUS.OK, body: { destinations, credentials, mail } },
    [`GET /api/backups/${offsite.id}/runs`]: {
      status: HTTP_STATUS.OK,
      body: { runs: [succeeded] },
    },
    ...routes,
  });
}

async function openPage(): Promise<HTMLElement> {
  render(<App initialPath="/backups" />);
  await screen.findByRole('heading', { level: 1, name: 'Backups' });
  return await screen.findByRole('list', { name: 'Backup destinations' });
}

/** Opens a row's More panel (left as it is when already open). */
function openMore(list: HTMLElement, name: string): HTMLElement {
  const toggle = within(list).getByRole('button', { name: `More actions: ${name}` });
  if (toggle.getAttribute('aria-expanded') !== 'true') {
    fireEvent.click(toggle);
  }
  return within(list).getByRole('group', { name: `More actions: ${name}` });
}

describe('BackupsPage', () => {
  it('lists each destination with where it writes, when, how many it keeps, and its newest run', async () => {
    backupsApi();
    const list = await openPage();
    const [first, second] = within(list).getAllByRole('listitem');
    expect(first).toHaveTextContent('Offsite R2');
    expect(first).toHaveTextContent('Cloudflare R2');
    expect(first).toHaveTextContent('docs-backups/nightly/ at account.r2.cloudflarestorage.com');
    expect(first).toHaveTextContent(/Nightly at 03:00 UTC/u);
    expect(first).toHaveTextContent('Keeps 7');
    expect(first).toHaveTextContent('Succeeded');
    expect(first).toHaveTextContent('Backed up 420 rows and 12 files');
    expect(second).toHaveTextContent('Paused');
    expect(second).toHaveTextContent('Not scheduled');
    expect(second).toHaveTextContent('No backup yet');
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('says why the writes are off without the key, and that failures are not mailed without mail', async () => {
    backupsApi({ credentials: false, mail: false, destinations: [] });
    render(<App initialPath="/backups" />);
    expect(await screen.findByText(/need the credential key/u)).toBeInTheDocument();
    expect(await screen.findByText(/shows on the attention list only/u)).toBeInTheDocument();
    expect(screen.getByText(/No backups yet/u)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add destination' })).not.toBeInTheDocument();
  });

  it('is a manager’s page', async () => {
    backupsApi({ role: 'user' });
    render(<App initialPath="/backups" />);
    expect(
      await screen.findByText(/^Only the owner, or an admin not limited to one client,/u),
    ).toBeInTheDocument();
  });

  it('adds a destination, asking for the passphrase twice', async () => {
    const api = backupsApi({
      routes: {
        'POST /api/backups': { status: HTTP_STATUS.CREATED, body: { destination: offsite } },
      },
    });
    await openPage();
    fireEvent.click(screen.getByRole('button', { name: 'Add destination' }));
    const form = await screen.findByRole('form', { name: 'Add destination' });
    fireEvent.change(within(form).getByLabelText('Name'), { target: { value: 'Offsite R2' } });
    fireEvent.change(within(form).getByLabelText('Bucket'), { target: { value: 'docs-backups' } });
    fireEvent.change(within(form).getByLabelText('Endpoint'), {
      target: { value: 'https://account.r2.cloudflarestorage.com' },
    });
    fireEvent.change(within(form).getByLabelText('Access key ID'), {
      target: { value: 'AKIDEXAMPLE' },
    });
    fireEvent.change(within(form).getByLabelText('Secret access key'), {
      target: { value: 'secret-value' },
    });
    fireEvent.change(within(form).getByLabelText('Passphrase'), { target: { value: PASSPHRASE } });
    fireEvent.change(within(form).getByLabelText('Passphrase again'), {
      target: { value: `${PASSPHRASE}x` },
    });
    fireEvent.submit(form);
    expect(await within(form).findByText('The two passphrases differ')).toBeInTheDocument();
    expect(api.calls.some((call) => call.method === 'POST')).toBe(false);
    fireEvent.change(within(form).getByLabelText('Passphrase again'), {
      target: { value: PASSPHRASE },
    });
    fireEvent.submit(form);
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'POST')?.body).toEqual({
        name: 'Offsite R2',
        provider: 'r2',
        endpoint: 'https://account.r2.cloudflarestorage.com',
        region: 'auto',
        bucket: 'docs-backups',
        prefix: 'backups/',
        accessKeyId: 'AKIDEXAMPLE',
        secretAccessKey: 'secret-value',
        passphrase: PASSPHRASE,
        keep: 7,
        hourUtc: 3,
        enabled: true,
      });
    });
  });

  it('follows the region to the provider until it is typed over', async () => {
    backupsApi();
    await openPage();
    fireEvent.click(screen.getByRole('button', { name: 'Add destination' }));
    const form = await screen.findByRole('form', { name: 'Add destination' });
    const region = within(form).getByLabelText('Region');
    expect(region).toHaveValue('auto');
    fireEvent.click(within(form).getByRole('button', { name: 'Amazon S3' }));
    expect(region).toHaveValue('us-east-1');
    fireEvent.change(region, { target: { value: 'eu-west-2' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Cloudflare R2' }));
    expect(region).toHaveValue('eu-west-2');
  });

  it('tests a destination and backs up now', async () => {
    const api = backupsApi({
      routes: {
        [`POST /api/backups/${offsite.id}/test`]: {
          status: HTTP_STATUS.OK,
          body: { probeKey: 'nightly/probe-1.txt', message: 'Wrote and deleted it.' },
        },
        [`POST /api/backups/${offsite.id}/run`]: {
          status: HTTP_STATUS.OK,
          body: {
            run: {
              ...succeeded,
              id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa9',
              trigger: 'manual',
              username: 'randy',
              message: 'Backed up 421 rows and 12 files.',
            },
          },
        },
      },
    });
    const list = await openPage();
    fireEvent.click(within(list).getByRole('button', { name: `Test ${offsite.name}` }));
    await waitFor(() => {
      expect(api.calls.some((call) => call.path.endsWith('/test'))).toBe(true);
    });
    fireEvent.click(within(list).getByRole('button', { name: `Back up now to ${offsite.name}` }));
    expect(await within(list).findByText('Backed up 421 rows and 12 files.')).toBeInTheDocument();
    expect(within(list).getByText('Started by randy')).toBeInTheDocument();
  });

  it('reads the history, and changes a destination without sending the secret it keeps', async () => {
    const api = backupsApi({
      routes: {
        [`PATCH /api/backups/${offsite.id}`]: (body) => ({
          status: HTTP_STATUS.OK,
          body: { destination: { ...offsite, ...z.parse(backupDestinationPatchSchema, body) } },
        }),
      },
    });
    const list = await openPage();
    fireEvent.click(
      within(openMore(list, offsite.name)).getByRole('button', {
        name: `History of ${offsite.name}`,
      }),
    );
    const runs = await screen.findByRole('list', { name: `Runs of ${offsite.name}` });
    expect(runs).toHaveTextContent('Nightly');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    fireEvent.click(
      within(openMore(list, offsite.name)).getByRole('button', { name: `Edit ${offsite.name}` }),
    );
    const form = await screen.findByRole('form', { name: 'Save' });
    expect(within(form).getByLabelText('Secret access key')).toHaveValue('');
    fireEvent.change(within(form).getByLabelText('Keep'), { target: { value: '14' } });
    fireEvent.submit(form);
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'PATCH')?.body).not.toHaveProperty(
        'secretAccessKey',
      );
    });
    expect(api.calls.find((call) => call.method === 'PATCH')?.body).toMatchObject({ keep: 14 });
  });

  it('removes a destination after saying the archives stay in the bucket', async () => {
    const api = backupsApi({
      routes: { [`DELETE /api/backups/${offsite.id}`]: { status: HTTP_STATUS.NO_CONTENT } },
    });
    const list = await openPage();
    fireEvent.click(
      within(openMore(list, offsite.name)).getByRole('button', { name: `Remove ${offsite.name}` }),
    );
    const sheet = await screen.findByRole('dialog', { name: 'Remove this backup destination?' });
    expect(sheet).toHaveTextContent('The backups already in the bucket stay there');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Remove' }));
    await waitFor(() => {
      expect(api.calls.some((call) => call.method === 'DELETE')).toBe(true);
    });
  });
});

describe('BackupsPage on a plan without backups', () => {
  /** GET /api/organization answering a Free organization: backups come with Starter. */
  const freePlan = {
    'GET /api/organization': {
      status: HTTP_STATUS.OK,
      body: {
        organization: organizationFixture({
          tier: 'free',
          features: ['share_links'],
          availableIn: { scheduled_backups: 'starter' },
        }),
      },
    },
  };
  const NOTE = 'Backing up to your own S3 or R2 bucket comes with the Starter plan.';

  it('keeps what was set up, with its history and Remove, and draws the rest locked with the plan', async () => {
    const api = backupsApi({ routes: freePlan });
    const list = await openPage();
    expect(await screen.findByText(NOTE)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'See the plans' })).toHaveAttribute('href', '/billing');
    expect(screen.getByRole('button', { name: 'Add destination' })).toBeDisabled();
    expect(within(list).getByRole('button', { name: 'Back up now to Offsite R2' })).toBeDisabled();
    expect(within(list).getByRole('button', { name: 'Test Offsite R2' })).toBeDisabled();
    expect(within(list).getByRole('button', { name: 'Test Offsite R2' })).toHaveAttribute(
      'data-tooltip',
      NOTE,
    );
    const more = openMore(list, offsite.name);
    expect(within(more).getByRole('button', { name: 'Edit Offsite R2' })).toBeDisabled();
    expect(within(more).getByRole('button', { name: 'Remove Offsite R2' })).toBeEnabled();
    fireEvent.click(within(more).getByRole('button', { name: 'History of Offsite R2' }));
    expect(await screen.findByRole('list', { name: 'Runs of Offsite R2' })).toBeInTheDocument();
    expect(api.calls.some((call) => call.method !== 'GET')).toBe(false);
  });

  it('says nothing of the plan where it includes backups', async () => {
    backupsApi({
      routes: {
        'GET /api/organization': {
          status: HTTP_STATUS.OK,
          body: {
            organization: organizationFixture({
              tier: 'starter',
              features: ['share_links', 'competitor_imports', 'scheduled_backups'],
              // In its grace period, so the plan's banner shows the
              // organization was read.
              billing: { ...unbilledFixture, available: true, standing: 'grace' },
            }),
          },
        },
      },
    });
    const list = await openPage();
    expect(await screen.findByText(/A payment failed/u)).toBeInTheDocument();
    expect(screen.queryByText(NOTE)).not.toBeInTheDocument();
    expect(within(list).getByRole('button', { name: 'Test Offsite R2' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Add destination' })).toBeEnabled();
    expect(within(list).getByRole('button', { name: 'Back up now to Offsite R2' })).toBeEnabled();
  });
});
