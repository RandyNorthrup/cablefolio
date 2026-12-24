// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Breadcrumb } from './Breadcrumb.tsx';
import type { PathEntry } from '../../shared/schemas/common.ts';

// The trail stays on one line and shortens its crumbs to an ellipsis rather
// than scrolling sideways; a shortened crumb still says its whole name.

const PATH: readonly PathEntry[] = [
  { type: 'client', id: '11111111-1111-4111-8111-111111111111', name: 'Brightwater Dental Group' },
  { type: 'property', id: '22222222-2222-4222-8222-222222222222', name: 'Harbor Street Clinic' },
  { type: 'room', id: '33333333-3333-4333-8333-333333333333', name: 'Server room' },
];

describe('Breadcrumb', () => {
  it('names every crumb in full on hover, the current page included', () => {
    render(<Breadcrumb path={PATH} />);
    const trail = screen.getByRole('navigation', { name: 'Breadcrumb' });
    expect(screen.getByRole('link', { name: 'Clients' })).toHaveAttribute(
      'data-tooltip',
      'Clients',
    );
    for (const entry of PATH.slice(0, -1)) {
      expect(screen.getByRole('link', { name: entry.name })).toHaveAttribute(
        'data-tooltip',
        entry.name,
      );
    }
    const current = screen.getByText('Server room');
    expect(current).toHaveAttribute('aria-current', 'page');
    expect(current).toHaveAttribute('data-tooltip', 'Server room');
    // The page itself is not a link to itself.
    expect(screen.queryByRole('link', { name: 'Server room' })).not.toBeInTheDocument();
    expect(trail).toContainElement(current);
  });

  it('puts the crumbs between Clients and the parent behind one button that lists them', () => {
    const deep: readonly PathEntry[] = [
      ...PATH,
      { type: 'rack', id: '44444444-4444-4444-8444-444444444444', name: 'MDF-A' },
    ];
    render(<Breadcrumb path={deep} />);
    const trail = screen.getByRole('navigation', { name: 'Breadcrumb' });
    // The middle crumbs are marked for the phone to tuck away; the parent and
    // the page are not.
    const crumbs = within(trail).getAllByRole('listitem');
    const marked = crumbs.filter((crumb) => crumb.dataset['middle'] !== undefined);
    expect(marked.map((crumb) => crumb.textContent)).toEqual([
      'Brightwater Dental Group',
      'Harbor Street Clinic',
    ]);
    // The button says what it holds, and opens a list of them, each a link.
    const more = within(trail).getByRole('button', { name: 'Show the whole trail' });
    expect(more).toHaveAttribute('data-tooltip', 'Brightwater Dental Group › Harbor Street Clinic');
    expect(more).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(more);
    const menu = within(trail).getByRole('list', { name: 'The rest of the trail' });
    expect(more).toHaveAttribute('aria-controls', menu.id);
    expect(
      within(menu)
        .getAllByRole('link')
        .map((link) => [link.textContent, link.getAttribute('href')]),
    ).toEqual([
      ['Brightwater Dental Group', `/clients/${deep[0]?.id ?? ''}`],
      ['Harbor Street Clinic', `/properties/${deep[1]?.id ?? ''}`],
    ]);
    // Escape closes it.
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(
      within(trail).queryByRole('list', { name: 'The rest of the trail' }),
    ).not.toBeInTheDocument();
  });

  it('has nothing to tuck away when the trail is only the parent and the page', () => {
    render(<Breadcrumb path={PATH.slice(0, 2)} />);
    expect(screen.queryByRole('button', { name: 'Show the whole trail' })).not.toBeInTheDocument();
    for (const crumb of screen.getAllByRole('listitem')) {
      expect(crumb).not.toHaveAttribute('data-middle');
    }
  });

  it('goes back to the part of the container the page was opened from, when it is told which', () => {
    const { rerender } = render(<Breadcrumb path={PATH} />);
    const name = 'Back to Harbor Street Clinic';
    expect(screen.getByRole('link', { name })).toHaveAttribute(
      'href',
      '/properties/22222222-2222-4222-8222-222222222222',
    );
    rerender(<Breadcrumb path={PATH} back="/properties/2/work" />);
    expect(screen.getByRole('link', { name })).toHaveAttribute('href', '/properties/2/work');
  });
});
