// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import buttons from '../styles/buttons.module.css';
import { Icon, type IconName } from './Icon.tsx';
import styles from './RowAction.module.css';

// What a row offers to do with itself. Edit and Remove are the two every list
// has, so they are glyphs everywhere, in one order, at the row's end: a pencil,
// then a trash can that turns red under the pointer; a record that can be tied
// to others has a chain link before them, and a note a flag. Written out in
// outlined boxes, two to a row, five rows of them were the loudest thing on the page.
// Each is still named in full ("Edit Dana Whitfield") for a screen reader, and
// its tooltip shows that name (TooltipLayer). What only some lists offer —
// Reveal, Trace, Unlink — keeps its word, and comes before the two. An entry of
// a list whose order matters has an arrow up and an arrow down (MoveUpDown).

interface RowActionProps {
  readonly kind: 'down' | 'edit' | 'flag' | 'relate' | 'remove' | 'up';
  /** The whole name, saying whose action it is: "Remove Dana Whitfield". */
  readonly label: string;
  readonly onClick: () => void;
  readonly disabled?: boolean | undefined;
}

const GLYPHS: Readonly<Record<RowActionProps['kind'], IconName>> = {
  down: 'arrow-down',
  edit: 'pencil',
  flag: 'flag',
  relate: 'link',
  remove: 'trash',
  up: 'arrow-up',
};

export function RowAction({ kind, label, onClick, disabled = false }: RowActionProps) {
  return (
    <button
      className={`${buttons['ghost'] ?? ''} ${buttons['small'] ?? ''} ${buttons['icon'] ?? ''} ${styles['action'] ?? ''}`}
      type="button"
      data-kind={kind}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
    >
      <Icon name={GLYPHS[kind]} size="1rem" />
    </button>
  );
}

interface EditRemoveProps {
  /** Whose they are: "Dana Whitfield", "VLAN 10". */
  readonly subject: string;
  readonly onEdit: () => void;
  readonly onRemove: () => void;
}

/** A row's Edit and Remove. */
export function EditRemove({ subject, onEdit, onRemove }: EditRemoveProps) {
  return (
    <>
      <RowAction kind="edit" label={`Edit ${subject}`} onClick={onEdit} />
      <RowAction kind="remove" label={`Remove ${subject}`} onClick={onRemove} />
    </>
  );
}

interface MoveUpDownProps {
  /** What is moved: "Core switch", "step 2". */
  readonly subject: string;
  /** Its place in the list, from 0: the first cannot go up, the last cannot go down. */
  readonly index: number;
  readonly count: number;
  /** One move is already on its way, so neither button takes a second. */
  readonly disabled?: boolean | undefined;
  /** One place toward the top (-1) or the bottom (1). */
  readonly onMove: (by: -1 | 1) => void;
}

/** The pair that puts one entry of an ordered list before or after its neighbor. */
export function MoveUpDown({ subject, index, count, disabled = false, onMove }: MoveUpDownProps) {
  return (
    <>
      <RowAction
        kind="up"
        label={`Move ${subject} up`}
        disabled={disabled || index === 0}
        onClick={() => {
          onMove(-1);
        }}
      />
      <RowAction
        kind="down"
        label={`Move ${subject} down`}
        disabled={disabled || index === count - 1}
        onClick={() => {
          onMove(1);
        }}
      />
    </>
  );
}
