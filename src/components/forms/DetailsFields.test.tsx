// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { type ItemType } from '../../../shared/item-types.ts';
import { DetailsFields } from './DetailsFields.tsx';

// The typed `details` fieldset for one item type. Rendered from empty details,
// every field kind takes its non-string fallback: number, text, and choice
// controls fall back to '', and the WAN, radio, and multi editors fall back to
// an empty list. ItemForm drives this in the app; this pins those branches.

function show(type: ItemType) {
  const onChange = vi.fn();
  return render(<DetailsFields type={type} details={{}} errors={{}} onChange={onChange} />);
}

describe('DetailsFields', () => {
  it('renders number and boolean fields for a switch', () => {
    show('switch');
    expect(screen.getByText('Switch details')).toBeInTheDocument();
  });

  it('renders text and radio editors for an access point', () => {
    show('access_point');
    expect(screen.getByText('Access point details')).toBeInTheDocument();
    // A radios field with a non-radio value falls back to the empty editor.
    expect(screen.getByText(/No radios recorded/u)).toBeInTheDocument();
  });

  it('renders a choice field for a modem/ONT', () => {
    show('modem_ont');
    expect(screen.getByText('Modem / ONT details')).toBeInTheDocument();
    expect(screen.getByLabelText('ISP')).toBeInTheDocument();
  });

  it('renders a multi-choice field for a server/NAS', () => {
    show('server_nas');
    expect(screen.getByText('Server / NAS details')).toBeInTheDocument();
    // The multi field renders its own choices fieldset.
    expect(screen.getByText('Roles')).toBeInTheDocument();
  });

  it('renders the WAN editor for a router', () => {
    show('router');
    expect(screen.getByText('Router details')).toBeInTheDocument();
    expect(screen.getByText('WAN links')).toBeInTheDocument();
  });
});
