// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS, IMPORT_BATCH_MAX_ROWS } from '../../shared/constants.ts';
import { App } from '../App.tsx';
import { GENERIC_PASSWORDS_CSV, LASTPASS_CSV } from '../import/fixtures/passwords.ts';
import { fakeApi } from '../test-utils/fake-api.ts';
import { baseRoutes, client, IDS, organizationFixture } from '../test-utils/fixtures.ts';
import type { ImportBatch, MigrationChunk } from '../../shared/schemas/import-batch.ts';

// Bringing passwords in: the file is read in the browser, its logins listed
// with whether each has a password — never the password — and only then sent, a
// chunk at a time, into a batch whose review opens next.

afterEach(() => {
  vi.unstubAllGlobals();
});

const BATCH_ID = '12121212-1212-4212-8212-121212121212';
const batch: ImportBatch = {
  id: BATCH_ID,
  clientId: IDS.client,
  clientName: 'Acme Dental',
  propertyId: null,
  propertyName: '',
  source: 'lastpass-csv',
  fileName: 'lastpass.csv',
  asOf: '2026-11-01',
  createdAt: '2026-11-13T10:00:00.000Z',
  createdByName: 'Randy',
  counts: { pending: 0, accepted: 0, rejected: 0, same: 0, skipped: 0, changes: 0, total: 0 },
};

function routes(chunks: MigrationChunk[], starts: unknown[]) {
  return {
    ...baseRoutes(),
    'GET /api/clients': { status: HTTP_STATUS.OK, body: { clients: [client] } },
    [`POST /api/clients/${IDS.client}/imports`]: (body: unknown) => {
      starts.push(body);
      return { status: HTTP_STATUS.CREATED, body: { batch } };
    },
    [`POST /api/imports/${BATCH_ID}/rows`]: (body: unknown) => {
      const chunk = body as MigrationChunk;
      chunks.push(chunk);
      return {
        status: HTTP_STATUS.OK,
        body: {
          outcomes: chunk.rows.map((_, index) => ({
            position: chunk.offset + index,
            action: 'create',
            label: '',
            detail: '',
          })),
          counts: batch.counts,
        },
      };
    },
  };
}

function choose(label: string, file: File) {
  fireEvent.change(screen.getByLabelText(label), { target: { files: [file] } });
}

/** Choose the client and the export's date, then have the file read. */
async function readIntoClient() {
  await waitFor(() => {
    expect(screen.getByRole('option', { name: 'Acme Dental' })).toBeInTheDocument();
  });
  fireEvent.change(screen.getByLabelText('Into client'), { target: { value: IDS.client } });
  fireEvent.change(screen.getByLabelText('As of'), { target: { value: '2026-11-01' } });
  fireEvent.click(screen.getByRole('button', { name: 'Read the file' }));
}

describe('MigrationImportPage', () => {
  it('reads a LastPass export, lists its logins without a password, and sends them to the chosen client', async () => {
    const chunks: MigrationChunk[] = [];
    const starts: unknown[] = [];
    fakeApi(routes(chunks, starts));
    render(<App initialPath="/imports/new/passwords" />);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Import passwords' }),
    ).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Exported from'), { target: { value: 'lastpass-csv' } });
    choose('File', new File([LASTPASS_CSV], 'lastpass.csv', { type: 'text/csv' }));
    await readIntoClient();

    const table = await screen.findByRole('table');
    expect(within(table).getAllByRole('row')).toHaveLength(3);
    expect(table).toHaveTextContent('Camera cloud');
    expect(table).toHaveTextContent('Password, sealed on arrival');
    expect(table).not.toHaveTextContent('Cam-Cloud-4');
    expect(screen.getByLabelText('Rows by kind')).toHaveTextContent('2 vault entries');
    fireEvent.click(screen.getByRole('button', { name: 'Import 2 rows' }));

    expect(await screen.findByRole('link', { name: 'Review the import' })).toHaveAttribute(
      'href',
      `/imports/${BATCH_ID}`,
    );
    expect(starts).toEqual([
      { source: 'lastpass-csv', fileName: 'lastpass.csv', asOf: '2026-11-01' },
    ]);
    expect(chunks).toHaveLength(1);
    expect(chunks[0]?.offset).toBe(0);
    expect(chunks[0]?.rows).toEqual([
      expect.objectContaining({
        kind: 'vault',
        parent: '',
        label: 'Camera cloud',
        password: 'Cam-Cloud-4',
      }),
      expect.objectContaining({ kind: 'vault', parent: '', label: 'Staff Wi-Fi', password: '' }),
    ]);
  });

  it('says a file is past what one import holds before sending any of it', async () => {
    const starts: unknown[] = [];
    fakeApi(routes([], starts));
    render(<App initialPath="/imports/new/passwords" />);
    fireEvent.change(await screen.findByLabelText('Exported from'), {
      target: { value: 'lastpass-csv' },
    });
    const [header = '', login = ''] = LASTPASS_CSV.split('\n');
    const rows = Array.from({ length: IMPORT_BATCH_MAX_ROWS + 1 }, () => login);
    choose('File', new File([[header, ...rows].join('\n')], 'all.csv', { type: 'text/csv' }));
    await readIntoClient();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /This makes 20,001 rows, and one import holds at most 20,000/u,
    );
    expect(screen.getByRole('button', { name: /^Import 20,?001 rows/u })).toBeDisabled();
    expect(starts).toEqual([]);
  });

  it('maps the columns of any spreadsheet before reading it', async () => {
    fakeApi(routes([], []));
    render(<App initialPath="/imports/new/passwords" />);
    await screen.findByRole('heading', { level: 1, name: 'Import passwords' });
    fireEvent.change(screen.getByLabelText('Exported from'), {
      target: { value: 'generic-passwords' },
    });
    choose('File', new File([GENERIC_PASSWORDS_CSV], 'logins.csv', { type: 'text/csv' }));
    await waitFor(() => {
      expect(screen.getByRole('option', { name: 'Acme Dental' })).toBeInTheDocument();
    });
    fireEvent.change(screen.getByLabelText('Into client'), { target: { value: IDS.client } });
    fireEvent.click(screen.getByRole('button', { name: 'Read the file' }));
    const mapping = await screen.findByRole('region', { name: 'Map the columns' });
    expect(within(mapping).getByLabelText('Account')).toHaveValue('label');
    expect(within(mapping).getByLabelText('Secret')).toHaveValue('password');
    fireEvent.change(within(mapping).getByLabelText('Account'), { target: { value: 'ignore' } });
    expect(within(mapping).getByRole('alert')).toHaveTextContent(
      'Choose the column that names each login.',
    );
    fireEvent.change(within(mapping).getByLabelText('Account'), { target: { value: 'label' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue with 1 login' }));
    expect(await screen.findByText(/Row 3 \(Row 3\): It has no name/u)).toBeInTheDocument();
  });

  it('refuses an encrypted export in words, and a file that is not the archive it should be', async () => {
    fakeApi(routes([], []));
    render(<App initialPath="/imports/new/passwords" />);
    await screen.findByRole('heading', { level: 1, name: 'Import passwords' });
    fireEvent.change(screen.getByLabelText('Exported from'), {
      target: { value: 'bitwarden-json' },
    });
    choose('File', new File(['{"encrypted": true, "passwordProtected": true}'], 'vault.json'));
    await waitFor(() => {
      expect(screen.getByRole('option', { name: 'Acme Dental' })).toBeInTheDocument();
    });
    fireEvent.change(screen.getByLabelText('Into client'), { target: { value: IDS.client } });
    fireEvent.click(screen.getByRole('button', { name: 'Read the file' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/protected by a password/u);
  });

  it('shows the plan’s note instead of an IT Glue migration, and draws its passwords locked, on a plan without it', async () => {
    const locked = {
      'GET /api/organization': {
        status: HTTP_STATUS.OK,
        body: {
          organization: organizationFixture({
            tier: 'free',
            features: ['share_links'],
            availableIn: { competitor_imports: 'starter' },
          }),
        },
      },
    };
    fakeApi({ ...routes([], []), ...locked });
    const { unmount } = render(<App initialPath="/imports/new/itglue" />);
    await screen.findByRole('heading', { level: 1, name: 'Import an IT Glue export' });
    expect(
      await screen.findByText(
        /Importing from IT Glue, Hudu, or Passportal comes with the Starter plan\./u,
      ),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText('File')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Read the file' })).toBeNull();
    unmount();
    render(<App initialPath="/imports/new/passwords" />);
    await screen.findByRole('heading', { level: 1, name: 'Import passwords' });
    await waitFor(() => {
      expect(
        screen.getByRole('option', {
          name: /^IT Glue passwords \(CSV\) — comes with the Starter plan$/u,
        }),
      ).toBeDisabled();
    });
    expect(screen.getByRole('option', { name: /^Hudu passwords/u })).toBeDisabled();
    // Passportal's export is a documentation product's too; the password
    // managers and a spreadsheet are every plan's.
    expect(
      screen.getByRole('option', { name: 'Passportal (CSV) — comes with the Starter plan' }),
    ).toBeDisabled();
    for (const name of [
      '1Password (1PUX)',
      '1Password (CSV)',
      'Bitwarden (JSON)',
      'Bitwarden (CSV)',
      'Keeper (JSON)',
      'Keeper (CSV)',
      'LastPass (CSV)',
      'Another spreadsheet (CSV)',
    ]) {
      expect(screen.getByRole('option', { name })).toBeEnabled();
    }
  });

  it.each([
    ['netbox', 'Import a NetBox export'],
    ['cloud', 'Import a cloud directory snapshot'],
    ['psa', 'Import a PSA snapshot'],
  ])('opens the %s import on a plan without the competitor imports', async (kind, heading) => {
    fakeApi({
      ...routes([], []),
      'GET /api/organization': {
        status: HTTP_STATUS.OK,
        body: {
          organization: organizationFixture({
            tier: 'free',
            features: ['share_links'],
            availableIn: { competitor_imports: 'starter' },
          }),
        },
      },
    });
    render(<App initialPath={`/imports/new/${kind}`} />);
    await screen.findByRole('heading', { level: 1, name: heading });
    // The heading's page reads the plan; the steps stay once it has loaded.
    await waitFor(() => {
      expect(fetch).toHaveBeenCalledWith('/api/organization', expect.anything());
    });
    expect(await screen.findByRole('button', { name: 'Read the file' })).toBeInTheDocument();
    expect(screen.queryByText(/comes with the Starter plan/u)).not.toBeInTheDocument();
  });

  it('reads an IT Glue export straight into its preview', async () => {
    const { itGlueExport } = await import('../import/fixtures/itglue-export.ts');
    fakeApi(routes([], []));
    render(<App initialPath="/imports/new/itglue" />);
    await screen.findByRole('heading', { level: 1, name: 'Import an IT Glue export' });
    choose(
      'File',
      new File([new Uint8Array(await itGlueExport())], 'export.zip', { type: 'application/zip' }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Read the file' }));
    const counts = await screen.findByLabelText('Rows by kind');
    expect(counts).toHaveTextContent('2 clients');
    expect(counts).toHaveTextContent('3 devices');
    expect(screen.getByRole('button', { name: /Import \d+ rows/u })).toBeEnabled();
  });

  it('shows a visible Choose files trigger button on multi-file migration pickers', async () => {
    fakeApi(routes([], []));
    render(<App initialPath="/imports/new/cloud" />);
    await screen.findByRole('heading', { level: 1, name: 'Import a cloud directory snapshot' });
    const trigger = screen.getByRole('button', { name: 'Choose files' });
    const input = screen.getByLabelText('Files');
    const clickSpy = vi.spyOn(input, 'click').mockReturnValue();
    fireEvent.click(trigger);
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Read the file' })).toBeDisabled();
  });
});
