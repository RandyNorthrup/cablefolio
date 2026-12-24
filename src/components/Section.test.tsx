// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { fieldSession, signedInWrapper } from '../test-utils/field-seat.tsx';
import { Help } from './Help.tsx';
import { Section, SectionAction, SectionHelp } from './Section.tsx';

describe('Section', () => {
  it('draws its help beside the title, ahead of the add control', () => {
    render(
      <Section
        title="Custom asset types"
        addLabel="Add custom asset type"
        addForm={() => <p>form</p>}
        help={
          <Help label="custom asset types">
            <p>What a custom type is.</p>
          </Help>
        }
      >
        <p>body</p>
      </Section>,
      { wrapper: signedInWrapper() },
    );
    const region = screen.getByRole('region', { name: 'Custom asset types' });
    const heading = within(region).getByRole('heading', { level: 2, name: 'Custom asset types' });
    const help = within(region).getByRole('button', { name: 'Help: custom asset types' });
    const add = within(region).getByRole('button', { name: 'Add custom asset type' });
    // Beside the title: straight after the heading in its row, not among the
    // actions with Add, which follow it.
    expect(heading.nextElementSibling).toContainElement(help);
    expect(add.parentElement).not.toContainElement(help);
    expect(heading.parentElement).toContainElement(add);
    expect(help.compareDocumentPosition(add) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(help);
    expect(screen.getByRole('note', { name: 'custom asset types' })).toHaveTextContent(
      'What a custom type is.',
    );
  });

  it('heads a part of a section a level down, its add a plus named in full', async () => {
    // Three sections stood one under another in a rail read as three pages;
    // inside one section they are its parts, and their adds are quieter.
    render(
      <Section title="About">
        <Section title="Tags" addLabel="Add tag" addForm={() => <p>form</p>}>
          <p>No tags yet.</p>
        </Section>
      </Section>,
      { wrapper: signedInWrapper() },
    );
    const part = within(screen.getByRole('region', { name: 'About' })).getByRole('region', {
      name: 'Tags',
    });
    expect(within(part).getByRole('heading', { level: 3, name: 'Tags' })).toBeInTheDocument();
    const add = within(part).getByRole('button', { name: 'Add tag' });
    expect(add).toHaveTextContent(/^$/u);
    expect(add.querySelector('[data-icon="plus"]')).not.toBeNull();
    fireEvent.click(add);
    const sheet = screen.getByRole('dialog', { name: 'Add tag' });
    expect(sheet).toHaveTextContent('form');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Close' }));
    await waitFor(() => {
      expect(history.state).toBeNull();
    });
  });

  it('draws the help its body owns beside the title too, not among the actions', () => {
    // The files list, the notes log, and the photo gallery own their help
    // and their add control; both reach the heading row from inside.
    function Body() {
      return (
        <>
          <SectionAction>
            <button type="button">Add file</button>
          </SectionAction>
          <SectionHelp>
            <Help label="files">
              <p>What a file can be.</p>
            </Help>
          </SectionHelp>
          <p>No files yet.</p>
        </>
      );
    }
    render(
      <Section title="Files">
        <Body />
      </Section>,
      { wrapper: signedInWrapper() },
    );
    const region = screen.getByRole('region', { name: 'Files' });
    const heading = within(region).getByRole('heading', { level: 2, name: 'Files' });
    const help = within(region).getByRole('button', { name: 'Help: files' });
    const add = within(region).getByRole('button', { name: 'Add file' });
    expect(heading.nextElementSibling).toContainElement(help);
    expect(add.parentElement).not.toContainElement(help);
    expect(help.compareDocumentPosition(add) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Outside a section the help is drawn where it stands, never dropped.
    render(
      <SectionHelp>
        <Help label="loose">
          <p>Alone.</p>
        </Help>
      </SectionHelp>,
      { wrapper: signedInWrapper() },
    );
    expect(screen.getByRole('button', { name: 'Help: loose' })).toBeInTheDocument();
  });

  it('opens its add sheet wide only when asked', async () => {
    const { unmount } = render(
      <Section title="Items" addLabel="Add device" addForm={() => <p>form</p>} wideSheet>
        <p>body</p>
      </Section>,
      { wrapper: signedInWrapper() },
    );
    fireEvent.click(screen.getByRole('button', { name: 'Add device' }));
    expect(screen.getByRole('dialog', { name: 'Add device' }).className).toContain('wide');
    unmount();
    // The sheet's history entry is popped before the next one pushes its own.
    await waitFor(() => {
      expect(history.state).toBeNull();
    });
    render(
      <Section title="Contacts" addLabel="Add contact" addForm={() => <p>form</p>}>
        <p>body</p>
      </Section>,
      { wrapper: signedInWrapper() },
    );
    fireEvent.click(screen.getByRole('button', { name: 'Add contact' }));
    expect(screen.getByRole('dialog', { name: 'Add contact' }).className).not.toContain('wide');
  });

  it('ends the heading row with its tinted add, after every other control', () => {
    // The add led in one heading (Cable runs) and ended the next (Items): now
    // any further control comes first, Add last.
    render(
      <Section
        title="Cable runs"
        addLabel="Add cable run"
        addForm={() => <p>form</p>}
        actions={<a href="/import">Import</a>}
        extra={{ label: 'Add runs from a pattern', form: () => <p>pattern</p> }}
      >
        <p>body</p>
      </Section>,
      { wrapper: signedInWrapper() },
    );
    const region = screen.getByRole('region', { name: 'Cable runs' });
    const row = within(region).getByRole('button', { name: 'Add cable run' }).parentElement;
    const controls = [...(row?.querySelectorAll('a, button') ?? [])];
    expect(controls.map((control) => control.textContent)).toEqual([
      'Import',
      'Add runs from a pattern',
      'Add cable run',
    ]);
  });

  it('puts a control its body owns after the section’s own, whichever is drawn first', () => {
    // A gallery's Add photo came before a Download all that loaded later.
    function Body() {
      return (
        <SectionAction>
          <button type="button">Add photo</button>
        </SectionAction>
      );
    }
    const { rerender } = render(
      <Section title="Photos">
        <Body />
      </Section>,
      { wrapper: signedInWrapper() },
    );
    rerender(
      <Section title="Photos" actions={<button type="button">Download all</button>}>
        <Body />
      </Section>,
    );
    const region = screen.getByRole('region', { name: 'Photos' });
    const add = within(region).getByRole('button', { name: 'Add photo' });
    const download = within(region).getByRole('button', { name: 'Download all' });
    expect(download.compareDocumentPosition(add) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('draws no help where none is given', () => {
    render(
      <Section title="Notes">
        <p>body</p>
      </Section>,
      { wrapper: signedInWrapper() },
    );
    const region = screen.getByRole('region', { name: 'Notes' });
    expect(within(region).queryByRole('button', { name: /^Help/u })).not.toBeInTheDocument();
  });
});

describe('Section adds for a field seat', () => {
  /** A room's runs (a capture, both ways in) beside its racks (no route named: not one). */
  function sections() {
    return (
      <>
        <Section
          title="Cable runs"
          addLabel="Add cable run"
          addWrite={{ method: 'POST', path: '/api/rooms/r1/drops' }}
          addForm={() => <p>form</p>}
          extra={{
            label: 'Add runs from a pattern',
            write: { method: 'POST', path: '/api/rooms/r1/drops/batch' },
            form: () => <p>pattern</p>,
          }}
        >
          <p>runs</p>
        </Section>
        <Section
          title="Racks"
          addLabel="Add rack"
          addForm={() => <p>form</p>}
          extra={{ label: 'Add a device set', form: () => <p>set</p> }}
        >
          <p>racks</p>
        </Section>
        <Section
          title="Sub-rooms"
          addLabel="Add sub-room"
          addWrite={{ method: 'POST', path: '/api/rooms/r1/rooms' }}
          addForm={() => <p>form</p>}
        >
          <p>rooms</p>
        </Section>
      </>
    );
  }

  it('offers a field seat the adds that are its captures, and no other', () => {
    render(sections(), { wrapper: signedInWrapper(fieldSession) });
    const runs = screen.getByRole('region', { name: 'Cable runs' });
    expect(within(runs).getByRole('button', { name: 'Add cable run' })).toBeInTheDocument();
    expect(
      within(runs).getByRole('button', { name: 'Add runs from a pattern' }),
    ).toBeInTheDocument();
    // An add that names no route is not a capture; one that names a refused route is not either.
    const racks = screen.getByRole('region', { name: 'Racks' });
    expect(within(racks).queryByRole('button')).not.toBeInTheDocument();
    expect(within(racks).getByText('racks')).toBeInTheDocument();
    const rooms = screen.getByRole('region', { name: 'Sub-rooms' });
    expect(within(rooms).queryByRole('button', { name: 'Add sub-room' })).not.toBeInTheDocument();
  });

  it('offers every other account every add, named or not', () => {
    render(sections(), { wrapper: signedInWrapper() });
    for (const name of [
      'Add cable run',
      'Add runs from a pattern',
      'Add rack',
      'Add a device set',
    ]) {
      expect(screen.getByRole('button', { name })).toBeInTheDocument();
    }
    expect(screen.getByRole('button', { name: 'Add sub-room' })).toBeInTheDocument();
  });
});
