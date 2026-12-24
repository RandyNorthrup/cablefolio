// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { createContext, type ReactNode, useContext, useId, useState } from 'react';
import { createPortal } from 'react-dom';
import { useMayWrite, type Write } from '../auth/session.ts';
import buttons from '../styles/buttons.module.css';
import { Icon } from './Icon.tsx';
import { InsideSection } from './inside-section.ts';
import styles from './Section.module.css';
import { Sheet } from './Sheet.tsx';

/**
 * The heading row's action slot, once the row is on the page. A section whose
 * add control belongs to the component inside it — the contacts list owns its
 * contact form, the gallery owns the file picker — renders that control
 * through `SectionAction` instead of drawing it beneath the empty box.
 */
const HeadingRow = createContext<HTMLElement | null>(null);

/**
 * A section's own add control, drawn in the heading row beside the title: one
 * rule for every section, so the empty box below is left holding the one-line
 * hint and nothing else. Outside a `Section` — or before the heading row is
 * mounted — the control draws where it stands, so it is never silently dropped.
 */
export function SectionAction({ children }: { readonly children: ReactNode }) {
  const row = useContext(HeadingRow);
  return row === null ? children : createPortal(children, row);
}

/** The heading row's help slot, beside the title, once the row is on the page. */
const HeadingHelp = createContext<HTMLElement | null>(null);

/**
 * A section's help, drawn beside the title it explains by the component inside
 * the section that owns it — what files the list takes, how a note becomes a
 * flag — so every section's help sits in the one place whether the page passed
 * it as `help` or the body drew it. Like `SectionAction`, outside a `Section`
 * it draws where it stands.
 */
export function SectionHelp({ children }: { readonly children: ReactNode }) {
  const slot = useContext(HeadingHelp);
  return slot === null ? children : createPortal(children, slot);
}

/** A second way to add to the section, before the first: its own button and sheet. */
export interface SectionExtra {
  readonly label: string;
  readonly form: (close: () => void) => ReactNode;
  /** The route its form writes to, as `addWrite` names the first's. */
  readonly write?: Write | undefined;
}

interface SectionProps {
  readonly title: string;
  /** Shown as a count badge beside the title. */
  readonly count?: number | undefined;
  readonly addLabel?: string | undefined;
  /** Rendered inside the add sheet; receives a close callback. */
  readonly addForm?: ((close: () => void) => ReactNode) | undefined;
  /**
   * The route the add form writes to. A field seat is offered the add only when
   * it is one of its captures (`useMayWrite`); absent, the add is not a capture
   * and a field seat is not offered it. Every other account is offered the add
   * as before.
   */
  readonly addWrite?: Write | undefined;
  /** Further controls beside the add button (a link to a page of the section's own). */
  readonly actions?: ReactNode;
  /**
   * What the section is, behind a help icon (a `Help`) drawn beside the title.
   * It explains the heading, so it sits with the heading; among the actions it
   * read as one more thing to press, across the row from what it explained.
   */
  readonly help?: ReactNode;
  /**
   * The add sheet is the wide one (Sheet `wide`, 52rem on a desktop): for a
   * long form whose short fields pair up two to a row when there is room, a
   * device's. A phone still gets the full-width sheet.
   */
  readonly wideSheet?: boolean | undefined;
  /** A further add action (runs from a pattern) shown before the first, which ends the row. */
  readonly extra?: SectionExtra | undefined;
  readonly children: ReactNode;
}

interface AddButtonProps {
  readonly label: string;
  readonly part: boolean;
  readonly onClick: () => void;
}

/**
 * The one way every list is added to: its words in a section's heading row, and
 * in a part's, where three stand one under another, the plus alone with its
 * words as its name and tooltip.
 */
function AddButton({ label, part, onClick }: AddButtonProps) {
  return part ? (
    <button
      className={`${buttons['ghost'] ?? ''} ${buttons['small'] ?? ''} ${buttons['icon'] ?? ''}`}
      type="button"
      aria-label={label}
      onClick={onClick}
    >
      <Icon name="plus" />
    </button>
  ) : (
    <button
      className={`${buttons['accent'] ?? ''} ${buttons['small'] ?? ''}`}
      type="button"
      onClick={onClick}
    >
      <Icon name="plus" />
      {label}
    </button>
  );
}

/** A titled block of a node page whose "add" control opens a sheet. */
export function Section({
  title,
  count,
  addLabel,
  addForm,
  addWrite,
  actions,
  help,
  wideSheet = false,
  extra,
  children,
}: SectionProps) {
  const mayWrite = useMayWrite();
  const part = useContext(InsideSection);
  const Heading = part ? 'h3' : 'h2';
  const [adding, setAdding] = useState(false);
  const [addingExtra, setAddingExtra] = useState(false);
  // What this account may add here: a field seat only its captures.
  const addOffered = addLabel !== undefined && addForm !== undefined && mayWrite(addWrite);
  const offeredExtra = extra !== undefined && mayWrite(extra.write) ? extra : undefined;
  // The heading row's element, once it is mounted: a child's own add control
  // is rendered into it, so state is what carries it (a ref would not re-render
  // the children the moment the row exists). The help slot beside the title
  // is carried the same way.
  const [row, setRow] = useState<HTMLSpanElement | null>(null);
  const [helpSlot, setHelpSlot] = useState<HTMLDivElement | null>(null);
  const headingId = useId();
  const close = () => {
    setAdding(false);
  };
  const closeExtra = () => {
    setAddingExtra(false);
  };
  return (
    <section className={part ? styles['part'] : styles['section']} aria-labelledby={headingId}>
      <div className={styles['header']}>
        <Heading id={headingId} className={styles['title']}>
          {title}
          {count === undefined || count === 0 ? null : (
            <span className={styles['count']}>{count}</span>
          )}
        </Heading>
        <div ref={setHelpSlot} className={styles['help']}>
          {help}
        </div>
        <div className={styles['actions']}>
          {actions}
          {/* The add comes last, after every other control (a second
              way to add, an import, a page of the section's own), so it is at
              the row's end in every section: it led in one heading and ended
              the next. */}
          {offeredExtra === undefined || addingExtra ? null : (
            <button
              className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
              type="button"
              onClick={() => {
                setAddingExtra(true);
              }}
            >
              <Icon name="plus" />
              {offeredExtra.label}
            </button>
          )}
          {!addOffered || adding ? null : (
            <AddButton
              label={addLabel}
              part={part}
              onClick={() => {
                setAdding(true);
              }}
            />
          )}
          {/* A control the body owns (SectionAction: a gallery's Add photo, a
              list's Add file) lands here, after the section's own, whichever
              was drawn first: put in the row itself, it came before a
              Download all that loaded later. */}
          <span ref={setRow} className={styles['slot']} />
        </div>
      </div>
      <div className={styles['body']}>
        <HeadingRow value={row}>
          <HeadingHelp value={helpSlot}>
            <InsideSection value>{children}</InsideSection>
          </HeadingHelp>
        </HeadingRow>
      </div>
      {adding && addForm !== undefined && addLabel !== undefined ? (
        <Sheet title={addLabel} onClose={close} initialFocus="first-field" wide={wideSheet}>
          {addForm(close)}
        </Sheet>
      ) : null}
      {addingExtra && extra !== undefined ? (
        <Sheet title={extra.label} onClose={closeExtra} initialFocus="first-field">
          {extra.form(closeExtra)}
        </Sheet>
      ) : null}
    </section>
  );
}
