// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Link } from 'wouter';
import { ITEM_TYPE_DEFINITIONS } from '../../shared/item-types.ts';
import {
  layoutNumbering,
  positionInRack,
  rackLayout,
  rackPositionLabel,
} from '../../shared/rack-layout.ts';
import { t } from '../i18n/index.ts';
import { nodeHref } from '../navigation.ts';
import surfaces from '../styles/surfaces.module.css';
import {
  AnnotationFacts,
  AnnotationFilter,
  type useAnnotationFilter,
} from './AnnotationFilter.tsx';
import { DeviceIcon } from './DeviceIcon.tsx';
import { Icon } from './Icon.tsx';
import styles from './MountedDevices.module.css';
import { MoveUpDown } from './RowAction.tsx';
import type { Item } from '../../shared/schemas/item.ts';
import type { Rack } from '../../shared/schemas/rack.ts';

// What is mounted in a rack, top to bottom: where each device sits, what it is,
// the way to its page, and the pair of buttons that moves it. It stands beside
// the drawing on a desktop and under it on a phone, the same list on both. The
// box above it finds a device by its name, a tag, or who answers for it.

interface MountedDevicesProps {
  readonly rack: Pick<Rack, 'units' | 'numbering'>;
  /** The rack's devices, what a shelf or drawer holds included. */
  readonly items: readonly Item[];
  readonly filter: ReturnType<typeof useAnnotationFilter>;
  /** Product pictures by model key, from `usePresetPictures`. */
  readonly pictures: ReadonlyMap<string, string>;
  /** Put the device at `from` at `to`, both 0-based; absent for an account that arranges nothing. */
  readonly onMove?: ((from: number, to: number) => void) | undefined;
  /** A reorder is already in flight. */
  readonly pending: boolean;
}

export function MountedDevices({
  rack,
  items,
  filter,
  pictures,
  onMove,
  pending,
}: MountedDevicesProps) {
  const mounted = items.filter((item) => item.parentItemId === null);
  if (mounted.length === 0) {
    return (
      <div className={surfaces['empty']}>
        <Icon name="rack" size="1.5rem" />
        <p>
          {onMove === undefined
            ? t('rack_page.nothing_mounted_yet')
            : t('rack_page.nothing_mounted_drag_one')}
        </p>
      </div>
    );
  }
  const layout = rackLayout(rack.units, items);
  const numbering = layoutNumbering(layout, rack.numbering);
  // A shelf answers for what is on it, which has no row of its own.
  const shown = mounted.filter((item) =>
    items.some(
      (each) =>
        (each.id === item.id || each.parentItemId === item.id) &&
        filter.accepts(each.id, each.name),
    ),
  );
  // A place up or down is among all of them, not among the few the box leaves.
  const move = filter.text.trim() === '' ? onMove : undefined;
  return (
    <>
      <AnnotationFilter filter={filter} />
      {shown.length === 0 ? (
        <p className={surfaces['empty']}>
          {t('devices_connections_panel.no_devices_match_these_filters')}
        </p>
      ) : (
        <ol className={surfaces['rows']} aria-label={t('rack_page.mounted_devices')}>
          {shown.map((item) => {
            const index = mounted.indexOf(item);
            const position = positionInRack(layout, item.id);
            return (
              <li key={item.id} className={styles['row']}>
                <Link className={styles['link']} href={nodeHref('item', item.id)}>
                  <span className={styles['position']}>
                    {position === null ? '' : rackPositionLabel(position, numbering)}
                  </span>
                  <span className={surfaces['badge']} aria-hidden="true">
                    <DeviceIcon
                      type={item.type}
                      make={item.make}
                      model={item.model}
                      pictures={pictures}
                    />
                  </span>
                  <span className={styles['text']}>
                    <span className={styles['name']}>{item.name}</span>
                    <span className={styles['muted']}>
                      {[
                        // The front is where a device is unless it says otherwise.
                        item.face === 'back' ? t('mounted_devices.at_the_back') : '',
                        ITEM_TYPE_DEFINITIONS[item.type].label,
                        item.model,
                        item.locationNote,
                      ]
                        .filter((part) => part !== '')
                        .join(' · ')}
                    </span>
                    <AnnotationFacts node={filter.nodes.get(item.id)} />
                  </span>
                </Link>
                {move === undefined ? null : (
                  <div className={styles['controls']}>
                    <MoveUpDown
                      subject={item.name}
                      index={index}
                      count={mounted.length}
                      disabled={pending}
                      onMove={(by) => {
                        move(index, index + by);
                      }}
                    />
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </>
  );
}
