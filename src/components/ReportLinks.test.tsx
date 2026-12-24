// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { REPORT_SECTION_LABELS, REPORT_SECTIONS } from '../../shared/report-settings.ts';
import { createQueryClient } from '../App.tsx';
import { fakeApi } from '../test-utils/fake-api.ts';
import { emptyReportSettings } from '../test-utils/fixtures.ts';
import { ReportLinks } from './ReportLinks.tsx';
import type { ReportSettings } from '../../shared/report-settings.ts';
import type { ReportScope } from '../../shared/report.ts';

const ID = '11111111-1111-4111-8111-111111111111';
/** The picker counts the sections the report has; a wave adding one must not stale this. */
const ALL_BUT_NOTES = `Report sections: ${String(REPORT_SECTIONS.length - 1)} of ${String(REPORT_SECTIONS.length)} sections`;

afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});

/** The card with the settings the report card reads for its section defaults. */
function renderLinks(scope: ReportScope, settings: ReportSettings = emptyReportSettings) {
  fakeApi({ 'GET /api/report-settings': { status: HTTP_STATUS.OK, body: settings } });
  return render(
    <QueryClientProvider client={createQueryClient()}>
      <ReportLinks scope={scope} id={ID} />
    </QueryClientProvider>,
  );
}

/** The downloads list's row whose name is `name`. */
function rowNamed(list: HTMLElement, name: string): HTMLElement {
  const row = within(list).getByText(name, { selector: 'span' }).closest('li');
  if (row === null) {
    throw new Error(`no row named ${name}`);
  }
  return row;
}

describe('ReportLinks', () => {
  it('lets the columns of a table be picked and ordered, and keeps the choice', () => {
    const { unmount } = renderLinks('client');
    fireEvent.click(screen.getByRole('button', { name: 'Equipment columns: All columns' }));
    const sheet = screen.getByRole('list', { name: 'Equipment columns' });
    // Uncheck the property column: the links now name every other column, in order.
    fireEvent.click(within(sheet).getByLabelText('property'));
    expect(screen.getByRole('link', { name: 'Equipment CSV' })).toHaveAttribute(
      'href',
      `/api/clients/${ID}/equipment.csv?columns=${encodeURIComponent('type,name,make,model,serial,ip,mac,other macs,firmware,room,rack,short ID')}`,
    );
    // Move the name column to the front.
    fireEvent.click(within(sheet).getByRole('button', { name: 'Move name up' }));
    expect(screen.getByRole('link', { name: 'Equipment Excel' })).toHaveAttribute(
      'href',
      `/api/clients/${ID}/equipment.xlsx?columns=${encodeURIComponent('name,type,make,model,serial,ip,mac,other macs,firmware,room,rack,short ID')}`,
    );
    expect(
      screen.getByRole('button', { name: 'Equipment columns: 12 of 13 columns' }),
    ).toBeInTheDocument();
    unmount();
    // The choice is this device's, so it is there again on the next page.
    renderLinks('property');
    expect(screen.getByRole('link', { name: 'Equipment CSV' })).toHaveAttribute(
      'href',
      expect.stringContaining('?columns=name%2Ctype'),
    );
    expect(screen.getByRole('link', { name: 'Cable schedule CSV' })).toHaveAttribute(
      'href',
      `/api/properties/${ID}/drops.csv`,
    );
    // Every column again: the links lose the parameter.
    fireEvent.click(screen.getByRole('button', { name: 'Equipment columns: 12 of 13 columns' }));
    fireEvent.click(screen.getByRole('button', { name: 'Use every column' }));
    expect(screen.getByRole('link', { name: 'Equipment CSV' })).toHaveAttribute(
      'href',
      `/api/properties/${ID}/equipment.csv`,
    );
  });

  it('lets the report’s sections be picked, sends only a choice unlike the settings, and keeps it', async () => {
    const { unmount } = renderLinks('client', {
      ...emptyReportSettings,
      sections: { notes: false },
    });
    // The settings' defaults: every section but the notes, and no parameter on the links.
    const picker = await screen.findByRole('button', {
      name: ALL_BUT_NOTES,
    });
    expect(screen.getByRole('link', { name: 'View report' })).toHaveAttribute(
      'href',
      `/api/clients/${ID}/report`,
    );
    fireEvent.click(picker);
    const sheet = screen.getByRole('list', { name: 'Report sections' });
    // Sections have no order to move.
    expect(within(sheet).queryByRole('button', { name: /^Move/u })).not.toBeInTheDocument();
    // Check the notes and uncheck the photos: the links now name the choice, in the report's order.
    fireEvent.click(within(sheet).getByLabelText(REPORT_SECTION_LABELS.notes));
    fireEvent.click(within(sheet).getByLabelText(REPORT_SECTION_LABELS.photos));
    const href = screen.getByRole('link', { name: 'Download PDF' }).getAttribute('href') ?? '';
    expect(href.startsWith(`/api/clients/${ID}/report.pdf?sections=`)).toBe(true);
    const sections = decodeURIComponent(href.slice(href.indexOf('=') + 1)).split(',');
    expect(sections).toContain('notes');
    expect(sections).not.toContain('photos');
    expect(sections).toHaveLength(REPORT_SECTIONS.length - 1);
    unmount();
    // The choice is this device's, so it is there again on the next page.
    renderLinks('property', { ...emptyReportSettings, sections: { notes: false } });
    await waitFor(() => {
      expect(screen.getByRole('link', { name: 'Download Word' })).toHaveAttribute(
        'href',
        expect.stringContaining(`/api/properties/${ID}/report.docx?sections=`),
      );
    });
    // Back to the settings' defaults: the parameter goes.
    fireEvent.click(screen.getByRole('button', { name: ALL_BUT_NOTES }));
    fireEvent.click(screen.getByRole('button', { name: 'Use the report settings’ defaults' }));
    expect(screen.getByRole('link', { name: 'Download Word' })).toHaveAttribute(
      'href',
      `/api/properties/${ID}/report.docx`,
    );
  });

  it('carries every section when all are checked, though the settings leave some out', async () => {
    renderLinks('client', { ...emptyReportSettings, sections: { notes: false } });
    fireEvent.click(await screen.findByRole('button', { name: ALL_BUT_NOTES }));
    const sheet = screen.getByRole('list', { name: 'Report sections' });
    fireEvent.click(within(sheet).getByLabelText(REPORT_SECTION_LABELS.notes));
    const every = `/api/clients/${ID}/report?sections=${encodeURIComponent(REPORT_SECTIONS.join(','))}`;
    expect(screen.getByRole('link', { name: 'View report' })).toHaveAttribute('href', every);
    expect(
      screen.getByRole('button', { name: 'Report sections: All sections' }),
    ).toBeInTheDocument();
    // Unchecked again it is the settings' own choice, which the links leave to them.
    fireEvent.click(within(sheet).getByLabelText(REPORT_SECTION_LABELS.notes));
    expect(screen.getByRole('link', { name: 'View report' })).toHaveAttribute(
      'href',
      `/api/clients/${ID}/report`,
    );
  });

  it('links to the HTML report in a new tab and to the PDF as a download', () => {
    renderLinks('client');
    expect(screen.getByRole('heading', { name: 'Report' })).toBeInTheDocument();
    const view = screen.getByRole('link', { name: 'View report' });
    expect(view).toHaveAttribute('href', `/api/clients/${ID}/report`);
    expect(view).toHaveAttribute('target', '_blank');
    expect(view).toHaveAttribute('rel', expect.stringContaining('noopener'));
    const pdf = screen.getByRole('link', { name: 'Download PDF' });
    expect(pdf).toHaveAttribute('href', `/api/clients/${ID}/report.pdf`);
    expect(pdf).toHaveAttribute('download');
    expect(screen.queryByRole('link', { name: 'Handover pack' })).not.toBeInTheDocument();
    expect(screen.getByText(/below this client/u)).toBeInTheDocument();
  });

  it('offers the one-click handover pack ZIP link on property reports', () => {
    renderLinks('property');
    const pack = screen.getByRole('link', { name: 'Handover pack' });
    expect(pack).toHaveAttribute('href', `/api/properties/${ID}/handover.zip`);
    expect(pack).toHaveAttribute('download');
  });

  it('puts the description above the downloads, not beside it', () => {
    renderLinks('property');
    const description = screen.getByText(/below this property/u);
    const forms = ['View report', 'Download PDF', 'Download Word'].map((name) =>
      screen.getByRole('link', { name }),
    );
    // The report's three forms hang off one container…
    const [first] = forms;
    const strip = first?.parentElement ?? null;
    expect(strip).not.toBeNull();
    for (const link of forms) {
      expect(strip?.contains(link)).toBe(true);
    }
    // …and the description is a row of the card above it, not a column beside
    // it, which is what squeezed it to a few characters a line.
    expect(strip?.contains(description)).toBe(false);
    expect(description.parentElement).toBe(strip?.parentElement);
    expect(description.compareDocumentPosition(strip as Node)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });

  it('gives each table a row of its own: name, picker, CSV, Excel, and the sections the report’s heading', () => {
    renderLinks('property');
    const list = screen.getByRole('list', { name: 'Downloads' });
    const rows = within(list).getAllByRole('listitem');
    // The tables in the order the report lists them.
    expect(rows.map((row) => row.firstElementChild?.textContent)).toEqual([
      'Equipment',
      'Cable schedule',
      'Patch schedule',
      'Labels',
    ]);
    const equipment = rowNamed(list, 'Equipment');
    const cables = rowNamed(list, 'Cable schedule');
    // What the report covers is chosen in the report's own heading, not among the tables.
    const report = screen.getByRole('region', { name: 'Report' });
    expect(within(report).getByRole('button', { name: /^Report sections:/u })).toBeVisible();
    // A table's row holds its own picker and links, and no other table's.
    expect(
      within(cables).getByRole('button', { name: 'Cable schedule columns: All columns' }),
    ).toBeVisible();
    expect(within(cables).getByRole('link', { name: 'Cable schedule CSV' })).toHaveAttribute(
      'href',
      `/api/properties/${ID}/drops.csv`,
    );
    expect(within(cables).getByRole('link', { name: 'Cable schedule Excel' })).toHaveAttribute(
      'href',
      `/api/properties/${ID}/drops.xlsx`,
    );
    expect(within(cables).queryByRole('link', { name: 'Equipment CSV' })).not.toBeInTheDocument();
    expect(within(equipment).getAllByRole('link')).toHaveLength(2);
    // The report's own forms are not table rows.
    expect(within(list).queryByRole('link', { name: 'Download PDF' })).not.toBeInTheDocument();
  });

  it('scopes the wording and paths to a property', () => {
    renderLinks('property');
    expect(screen.getByRole('link', { name: 'View report' })).toHaveAttribute(
      'href',
      `/api/properties/${ID}/report`,
    );
    expect(screen.getByText(/below this property/u)).toBeInTheDocument();
  });

  it('offers the equipment CSV for either scope, and the schedule and labels for a property', () => {
    const { unmount } = renderLinks('client');
    const equipment = screen.getByRole('link', { name: 'Equipment CSV' });
    expect(equipment).toHaveAttribute('href', `/api/clients/${ID}/equipment.csv`);
    expect(equipment).toHaveAttribute('download');
    expect(screen.queryByRole('link', { name: 'Cable schedule CSV' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Labels CSV' })).not.toBeInTheDocument();
    unmount();

    renderLinks('property');
    expect(screen.getByRole('link', { name: 'Equipment CSV' })).toHaveAttribute(
      'href',
      `/api/properties/${ID}/equipment.csv`,
    );
    expect(screen.getByRole('link', { name: 'Cable schedule CSV' })).toHaveAttribute(
      'href',
      `/api/properties/${ID}/drops.csv`,
    );
    const labels = screen.getByRole('link', { name: 'Labels CSV' });
    expect(labels).toHaveAttribute('href', `/api/properties/${ID}/labels.csv`);
    expect(labels).toHaveAttribute('download');
  });
});
