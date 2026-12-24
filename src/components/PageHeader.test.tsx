// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { PageHeader } from './PageHeader.tsx';

describe('PageHeader', () => {
  it('names the page once, with its lead, its help, and what acts on the whole page', () => {
    render(
      <PageHeader
        title="Labels"
        lead="Print a label for anything here."
        help={<button type="button">Help: labels</button>}
        actions={<button type="button">Print</button>}
        back={{ href: '/properties/1', label: 'Harbor Street Clinic' }}
      />,
    );
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Labels');
    expect(screen.getByText('Print a label for anything here.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Help: labels' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Print' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Harbor Street Clinic' })).toHaveAttribute(
      'href',
      '/properties/1',
    );
  });

  it('is no second banner beside the app’s own bar', () => {
    render(<PageHeader title="Stock" />);
    expect(screen.queryByRole('banner')).not.toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });
});
