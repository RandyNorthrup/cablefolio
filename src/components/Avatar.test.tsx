// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Avatar, initialsOf } from './Avatar.tsx';

const person = {
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  username: 'pat',
  displayName: 'Pat Example',
  avatarUpdatedAt: null,
};

describe('initialsOf', () => {
  it('takes the first letters of the first and last words, upper-cased', () => {
    expect(initialsOf('Pat Example')).toBe('PE');
    expect(initialsOf('pat')).toBe('P');
    expect(initialsOf('Mary Anne van der Berg')).toBe('MB');
    expect(initialsOf('  ')).toBe('');
  });
});

describe('Avatar', () => {
  it('shows initials of the display name when there is no picture', () => {
    render(<Avatar user={person} />);
    const circle = screen.getByText('PE');
    expect(circle).toHaveAttribute('aria-hidden', 'true');
    expect(circle).toHaveAttribute('data-avatar', 'initials');
  });

  it('falls back to the username and shows the picture keyed by its stamp', () => {
    const { rerender } = render(<Avatar user={{ ...person, displayName: '' }} />);
    expect(screen.getByText('P')).toBeInTheDocument();
    rerender(
      <Avatar user={{ ...person, avatarUpdatedAt: '2026-09-04T10:00:00.000Z' }} size="3rem" />,
    );
    const image = screen.getByRole('presentation');
    expect(image).toHaveAttribute(
      'src',
      `/api/users/${person.id}/avatar?v=${encodeURIComponent('2026-09-04T10:00:00.000Z')}`,
    );
    expect(image.getAttribute('style')).toContain('width: 3rem');
  });
});
