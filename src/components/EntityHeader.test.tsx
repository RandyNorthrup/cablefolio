// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, within } from '@testing-library/react';
import { type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fieldSession, signedInWrapper } from '../test-utils/field-seat.tsx';
import { EntityHeader } from './EntityHeader.tsx';

// The node header's More button: the page's secondary actions live behind it at
// every width, and the focus goes back to More when its panel closes. What a
// chosen action does to the panel is in MoreActions.test.tsx.

function header(more?: ReactNode) {
  return render(
    <EntityHeader
      kind="Room"
      icon="door"
      name="Server closet"
      actions={<a href="/labels">Labels</a>}
      more={more}
    />,
    { wrapper: signedInWrapper() },
  );
}

describe('EntityHeader More', () => {
  it('keeps the secondary actions hidden behind More until it is opened, and closes on Escape', () => {
    header(
      <>
        <a href="/pathways">Pathways</a>
        <button type="button">Move</button>
      </>,
    );
    // The everyday action stays on the header; the rest is out of reach.
    expect(screen.getByRole('link', { name: 'Labels' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Pathways' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Move' })).not.toBeInTheDocument();

    const more = screen.getByRole('button', { name: 'More actions' });
    expect(more).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(more);
    expect(more).toHaveAttribute('aria-expanded', 'true');
    const panel = screen.getByRole('group', { name: 'More actions' });
    expect(more).toHaveAttribute('aria-controls', panel.id);
    expect(within(panel).getByRole('link', { name: 'Pathways' })).toBeInTheDocument();

    // Escape from inside the panel closes it and gives the focus back to More.
    within(panel).getByRole('link', { name: 'Pathways' }).focus();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(more).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('link', { name: 'Pathways' })).not.toBeInTheDocument();
    expect(more).toHaveFocus();
  });

  it('hands focus back to More after a press elsewhere without scrolling to it, so the press lands', () => {
    header(<a href="/pathways">Pathways</a>);
    const more = screen.getByRole('button', { name: 'More actions' });
    const focus = vi.spyOn(more, 'focus');
    const focusInPanel = () => {
      fireEvent.click(more);
      within(screen.getByRole('group', { name: 'More actions' }))
        .getByRole('link', { name: 'Pathways' })
        .focus();
    };

    // Escape: the keyboard is at the panel, and More is brought into view as the focus lands.
    focusInPanel();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(more).toHaveFocus();
    expect(focus).toHaveBeenLastCalledWith({ preventScroll: false });

    // A press elsewhere (on a phone, a link a screen below More): the focus
    // still comes home, but the page is not scrolled under the finger.
    focusInPanel();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole('group', { name: 'More actions' })).not.toBeInTheDocument();
    expect(more).toHaveFocus();
    expect(focus).toHaveBeenLastCalledWith({ preventScroll: true });
  });

  it('draws no More button for a header with nothing more to offer', () => {
    header();
    expect(screen.queryByRole('button', { name: 'More actions' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Labels' })).toBeInTheDocument();
  });
});

describe('EntityHeader Edit', () => {
  it('opens its edit sheet wide when asked, as Section does its add sheet', () => {
    render(
      <EntityHeader
        kind="Switch"
        icon="server"
        name="Core switch"
        wideSheet
        editForm={() => <p>form</p>}
      />,
      { wrapper: signedInWrapper() },
    );
    fireEvent.click(screen.getByRole('button', { name: 'Edit switch' }));
    expect(screen.getByRole('dialog', { name: 'Edit switch' }).className).toContain('wide');
  });

  it('says Edit and its kind, the kind a word a phone can drop from sight', () => {
    // On a phone the header's three buttons overran the row by a word and left
    // More alone on a second line.
    render(
      <EntityHeader kind="Room" icon="door" name="Server closet" editForm={() => <p>form</p>} />,
      { wrapper: signedInWrapper() },
    );
    const edit = screen.getByRole('button', { name: 'Edit room' });
    const word = within(edit).getByText('room');
    expect(word.className).toContain('kind-word');
    expect(word.parentElement).toHaveTextContent('Edit room');
  });

  it('keeps the ordinary edit sheet when not asked', () => {
    render(
      <EntityHeader kind="Room" icon="door" name="Server closet" editForm={() => <p>form</p>} />,
      { wrapper: signedInWrapper() },
    );
    fireEvent.click(screen.getByRole('button', { name: 'Edit room' }));
    expect(screen.getByRole('dialog', { name: 'Edit room' }).className).not.toContain('wide');
  });
});

describe('EntityHeader Edit for a field seat', () => {
  it('offers a field seat Edit only where the edit is one of its captures', () => {
    render(
      <>
        <EntityHeader
          kind="Switch"
          icon="server"
          name="Core switch"
          editWrite={{ method: 'PATCH', path: '/api/items/i1' }}
          editForm={() => <p>form</p>}
        />
        <EntityHeader kind="Room" icon="door" name="Server closet" editForm={() => <p>form</p>} />
      </>,
      { wrapper: signedInWrapper(fieldSession) },
    );
    expect(screen.getByRole('button', { name: 'Edit switch' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit room' })).not.toBeInTheDocument();
  });

  it('offers every other account Edit whether or not the edit names its route', () => {
    render(
      <EntityHeader kind="Room" icon="door" name="Server closet" editForm={() => <p>form</p>} />,
      { wrapper: signedInWrapper() },
    );
    expect(screen.getByRole('button', { name: 'Edit room' })).toBeInTheDocument();
  });
});
