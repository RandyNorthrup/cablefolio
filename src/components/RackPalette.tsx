// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useDraggable } from '@dnd-kit/core';
import { type ReactElement, useState } from 'react';
import { type ItemType } from '../../shared/item-types.ts';
import { plural } from '../../shared/plural.ts';
import { useGridColumns } from '../hooks/use-element-width.ts';
import { t } from '../i18n/index.ts';
import surfaces from '../styles/surfaces.module.css';
import { DeviceIcon } from './DeviceIcon.tsx';
import { Icon } from './Icon.tsx';
import {
  PALETTE_ROWS,
  paletteDragId,
  paletteMatches,
  type PalettePick,
  presetDragId,
  rackPaletteOptions,
} from './rack-palette.ts';
import styles from './RackPalette.module.css';
import { Toolbar, ToolbarSearch } from './Toolbar.tsx';
import type { ItemPreset } from '../../shared/schemas/item-preset.ts';

// The rack device palette: one chip per device type, and one per saved preset.
// Drag a chip onto the elevation to mount a new device at the drop position, or
// press/tap it to add one at the bottom (the keyboard path); the "Add device"
// form stays for naming and full detail. The chips are drag sources of the
// elevation's own DndContext, so this must be rendered inside it — the mirror
// of the floor plan's device palette.
//
// Every chip shows its whole name, in a grid of equal cells, under a box that
// finds a type or preset by name. One strip that scrolled sideways cut every
// name at 8rem and hid most types past its end; letting it wrap stood six rows
// tall at 3440 px.
//
// Each group shows a few whole rows and says how many more it holds, in a cell
// of its own at the end of the last row that shows them all. A box a few rows
// tall that scrolled showed a sliver of the next row with nothing to say there
// was more, and on a phone it was only tall enough for the presets, so every
// type was out of sight.

interface RackPaletteProps {
  /** The saved presets, offered beside the bare types. */
  readonly presets: readonly ItemPreset[];
  /** Add the pick at the bottom of the rack (tap or keyboard). */
  readonly onPick: (pick: PalettePick) => void;
  /** What the toolbar is called; the sheet the free space opens names it for its own purpose. */
  readonly label?: string | undefined;
  /** Product pictures by model key; a preset with one wears it. */
  readonly pictures?: ReadonlyMap<string, string> | undefined;
  /**
   * Every chip at once rather than a few rows and a "more" cell: the sheet
   * the free space opens is there to choose from all of them, and scrolls on
   * its own.
   */
  readonly whole?: boolean | undefined;
}

interface ChipProps {
  readonly dragId: string;
  readonly type: ItemType;
  /** The model this chip stands for, so it can wear its picture; '' for a bare type. */
  readonly make: string;
  readonly model: string;
  readonly pictures: ReadonlyMap<string, string> | undefined;
  readonly label: string;
  /** What the chip announces: "Add Switch", "Add preset Core 24". */
  readonly name: string;
  readonly onPick: () => void;
}

/** One draggable chip: a drag source of the elevation's DndContext, also clickable. */
function Chip({ dragId, type, make, model, pictures, label, name, onPick }: ChipProps) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: dragId });
  return (
    <button
      ref={setNodeRef}
      type="button"
      className={styles['tool']}
      aria-label={name}
      // The whole name is on the chip; this says what pressing it does, and
      // names a preset whose name runs past the chip's two lines.
      data-tooltip={`Drag ${label} into the rack, or press to add it at the bottom`}
      data-dragging={isDragging ? '' : undefined}
      {...attributes}
      {...listeners}
      onClick={onPick}
    >
      <DeviceIcon type={type} make={make} model={model} pictures={pictures} />
      <span className={styles['label']}>{label}</span>
    </button>
  );
}

interface ChipGroupProps {
  /** What the group is read out as: "Saved presets", "Device types". */
  readonly name: string;
  /** Its word across the top: "Presets", "Types". */
  readonly word: string;
  /** What its chips are, for the more cell's spoken name: "presets", "device types". */
  readonly noun: string;
  readonly className?: string | undefined;
  /** Every chip, never cut to a few rows (the sheet). */
  readonly whole: boolean;
  readonly chips: readonly ReactElement[];
}

/**
 * A group's word, then its chips in equal cells. Held to `PALETTE_ROWS` whole
 * rows, the last cell of the last row says how many more there are and shows
 * them; shown, a cell at the end puts them away again. The rows are counted
 * in the columns the grid has laid out at this width, so a phone and an
 * ultrawide each see whole rows; before that is known (and where nothing is
 * laid out) every chip is drawn.
 */
function ChipGroup({ name, word, noun, className, whole, chips }: ChipGroupProps) {
  const [gridRef, columns] = useGridColumns();
  const [open, setOpen] = useState(false);
  const room = columns * PALETTE_ROWS;
  const cut = !whole && room > 0 && chips.length > room;
  const shown = cut && !open ? chips.slice(0, room - 1) : chips;
  return (
    <div
      ref={gridRef}
      className={`${styles['group'] ?? ''} ${className ?? ''}`}
      role="group"
      aria-label={name}
    >
      <span className={styles['group-label']} aria-hidden="true">
        {word}{' '}
        <span className={styles['group-count']}>
          {shown.length === chips.length
            ? chips.length
            : `${String(shown.length)} of ${String(chips.length)}`}
        </span>
      </span>
      {shown}
      {cut ? (
        <button
          type="button"
          className={styles['more']}
          aria-expanded={open}
          onClick={() => {
            setOpen(!open);
          }}
        >
          <Icon name={open ? 'chevron-up' : 'chevron-down'} size="0.9rem" />
          {/* Read out whole ("34 more device types"); the cell's place says what of. */}
          <span>{open ? 'Show fewer' : `${String(chips.length - shown.length)} more`}</span>{' '}
          <span className={surfaces['visually-hidden']}>{noun}</span>
        </button>
      ) : null}
    </div>
  );
}

export function RackPalette({
  presets,
  onPick,
  label = 'Device palette',
  pictures,
  whole = false,
}: RackPaletteProps) {
  const [query, setQuery] = useState('');
  const options = rackPaletteOptions();
  const shownPresets = presets.filter((preset) =>
    paletteMatches(query, [preset.name, preset.make, preset.model]),
  );
  const shownTypes = options.filter((option) => paletteMatches(query, [option.label]));
  const shown = shownPresets.length + shownTypes.length;
  const total = presets.length + options.length;
  return (
    <div className={styles['palette']} role="toolbar" aria-label={label}>
      <Toolbar label={t('rack_palette.find_a_device')} className={styles['head']}>
        <ToolbarSearch
          label={t('rack_palette.find_a_device_type_or')}
          placeholder={t('rack_palette.find_a_type_or_preset')}
          value={query}
          onChange={setQuery}
        />
      </Toolbar>
      {/* What the box found, read out as it narrows; each group's word shows its count. */}
      <p className={surfaces['visually-hidden']} role="status">
        {query.trim() === '' ? '' : `${plural(shown, 'match', 'matches')} of ${String(total)}`}
      </p>
      <div className={styles['list']}>
        {/* The saved presets lead: a real model is what gets mounted. */}
        {shownPresets.length === 0 ? null : (
          <ChipGroup
            name="Saved presets"
            word="Presets"
            noun="presets"
            className={styles['presets']}
            whole={whole}
            chips={shownPresets.map((preset) => (
              <Chip
                key={preset.id}
                dragId={presetDragId(preset.id)}
                type={preset.type}
                make={preset.make}
                model={preset.model}
                pictures={pictures}
                label={preset.name}
                name={`Add preset ${preset.name}`}
                onPick={() => {
                  onPick({ kind: 'preset', id: preset.id });
                }}
              />
            ))}
          />
        )}
        {shownTypes.length === 0 ? null : (
          <ChipGroup
            name="Device types"
            word="Types"
            noun="device types"
            whole={whole}
            chips={shownTypes.map((option) => (
              <Chip
                key={option.value}
                dragId={paletteDragId(option.value)}
                type={option.value}
                make=""
                model=""
                pictures={pictures}
                label={option.label}
                name={`Add ${option.label}`}
                onPick={() => {
                  onPick({ kind: 'type', type: option.value });
                }}
              />
            ))}
          />
        )}
        {shown === 0 ? (
          <p className={styles['none']}>
            {t('rack_palette.nothing_matches')}
            {query.trim()}”.
          </p>
        ) : null}
      </div>
    </div>
  );
}
