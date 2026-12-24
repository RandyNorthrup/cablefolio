// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RecordNav, RecordPart, recordTitle } from './RecordNav.tsx';
import type { NodeType } from '../../shared/schemas/common.ts';

const ID = '11111111-1111-4111-8111-111111111111';

/** No part is open: the overview is, or the name has not loaded. */
const OVERVIEW = undefined;

/** The names of the parts of a record of `type`, in order. */
function partsOf(type: NodeType): (string | null)[] {
  const { unmount } = render(<RecordNav type={type} id={ID} section={OVERVIEW} />);
  const nav = screen.getByRole('navigation', { name: 'Parts of this page' });
  const names = within(nav)
    .getAllByRole('link')
    .map((link) => link.textContent);
  unmount();
  return names;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('RecordNav', () => {
  it('lists the parts of each kind of record, the overview first and history last', () => {
    expect(partsOf('client')).toEqual([
      'Overview',
      'Network',
      'Credentials',
      'Documents',
      'Requests',
      'Reports',
      'History',
    ]);
    expect(partsOf('property')).toEqual([
      'Overview',
      'Devices',
      'Floor plan',
      'Network',
      'Work',
      'Documents',
      'Reports',
      'History',
    ]);
    expect(partsOf('room')).toEqual(['Overview', 'Floor plan', 'Photos & files', 'History']);
    expect(partsOf('rack')).toEqual(['Overview', 'Connections', 'Photos & files', 'History']);
    expect(partsOf('item')).toEqual(['Overview', 'Connections', 'Photos & files', 'History']);
    expect(partsOf('drop')).toEqual(['Overview', 'Photos & files', 'History']);
  });

  it('links each part to its own address and marks the open one', () => {
    render(<RecordNav type="rack" id={ID} section="files" />);
    expect(screen.getByRole('link', { name: 'Overview' })).toHaveAttribute('href', `/racks/${ID}`);
    const open = screen.getByRole('link', { name: 'Photos & files' });
    expect(open).toHaveAttribute('href', `/racks/${ID}/files`);
    expect(open).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Overview' })).not.toHaveAttribute('aria-current');
  });

  it('titles the window with the part that is open, and with the name alone on the overview', () => {
    expect(recordTitle('client', 'Acme Dental', 'network')).toBe('Network · Acme Dental');
    expect(recordTitle('client', 'Acme Dental', OVERVIEW)).toBe('Acme Dental');
    expect(recordTitle('client', OVERVIEW, 'network')).toBeUndefined();
  });
});

/** A part whose own drawing fails. */
function Fails(): never {
  throw new Error('no files');
}

describe('RecordPart', () => {
  it('draws only the open part, so only it fetches', () => {
    const files = vi.fn(() => <p>The files</p>);
    const history = vi.fn(() => <p>The history</p>);
    render(
      <RecordPart<'files' | 'history'>
        section="files"
        parts={{ files, history }}
        overview={<p>The overview</p>}
      />,
    );
    expect(screen.getByText('The files')).toBeInTheDocument();
    expect(screen.queryByText('The overview')).not.toBeInTheDocument();
    expect(history).not.toHaveBeenCalled();
  });

  it('fences off a part that fails, and draws the next one opened', () => {
    vi.spyOn(console, 'error').mockReturnValue();
    const parts = {
      files: () => <Fails />,
      history: () => <p>The history</p>,
    };
    const { rerender } = render(
      <RecordPart<'files' | 'history'> section="files" parts={parts} overview={null} />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Something went wrong');
    rerender(<RecordPart<'files' | 'history'> section="history" parts={parts} overview={null} />);
    expect(screen.getByText('The history')).toBeInTheDocument();
  });
});
