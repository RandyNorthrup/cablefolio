// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { Link } from 'wouter';
import { ITEM_FACE_LABELS } from '../../shared/schemas/item.ts';
import { rackDimensions } from '../../shared/schemas/rack.ts';
import { t } from '../i18n/index.ts';
import { nodeHref } from '../navigation.ts';
import { Icon } from './Icon.tsx';
import { RackElevation } from './RackElevation.tsx';
import styles from './RackRow.module.css';
import { SegmentedControl } from './SegmentedControl.tsx';
import type { Item, ItemFace } from '../../shared/schemas/item.ts';
import type { Rack } from '../../shared/schemas/rack.ts';
import type { SwitchStack } from '../../shared/schemas/switch-stack.ts';

// A room's racks side by side: the row a technician sees standing in an MDF
// with two to four racks, the way Device42 lays out a room's racks and NetBox a
// rack group. Each rack is the same RackElevation its own page draws —
// read-only here, nothing to drag or place — so every unit is drawn at the one
// U height the elevation uses, and the racks stand on a common floor, a 24U
// cabinet beside a 42U one reading at true scale. One Front/Back switch turns
// them all; each is titled and opens its page.

/** One rack of the row and what is mounted in it. */
export interface RackRowEntry {
  readonly rack: Rack;
  readonly items: readonly Item[];
}

interface RackRowProps {
  /** The racks in their room order; the room page offers the row only when there is one. */
  readonly racks: readonly RackRowEntry[];
  /** Product pictures by model key, worn on the blocks as on the rack page. */
  readonly pictures?: ReadonlyMap<string, string> | undefined;
  /** The client's switch stacks, badged on their members as on the rack page. */
  readonly stacks?: readonly SwitchStack[] | undefined;
}

const FACES: readonly ItemFace[] = ['front', 'back'];

/** Whether anything in the rack is seen from the back: a rear device or a full-depth one. */
function hasRear(items: readonly Item[]): boolean {
  return items.some(
    (item) => item.parentItemId === null && (item.face === 'back' || item.fullDepth),
  );
}

export function RackRow({ racks, pictures, stacks }: RackRowProps) {
  const [side, setSide] = useState<ItemFace>('front');
  const twoFaced = racks.some((entry) => hasRear(entry.items));
  return (
    <div className={styles['row-view']}>
      {/* The switch turns every rack at once; it is offered only when one of
          them has something seen from the back. */}
      {twoFaced ? (
        <SegmentedControl
          label={t('rack_row.rack_face_for_every_rack')}
          value={side}
          onChange={setSide}
          options={FACES.map((face) => ({ value: face, label: ITEM_FACE_LABELS[face] }))}
        />
      ) : null}
      <ul className={styles['row']} aria-label={t('rack_row.racks_side_by_side')}>
        {racks.map((entry) => {
          const size = rackDimensions(entry.rack);
          const height = entry.rack.units === null ? '' : `${String(entry.rack.units)}U`;
          const facts = [height, size].filter((part) => part !== '').join(' · ');
          return (
            <li key={entry.rack.id} className={styles['rack']}>
              <h3 className={styles['title']}>
                <Link className={styles['link']} href={nodeHref('rack', entry.rack.id)}>
                  <Icon name="rack" size="1rem" />
                  {entry.rack.name}
                </Link>
              </h3>
              {facts === '' ? null : <p className={styles['facts']}>{facts}</p>}
              <div className={styles['drawing']}>
                <RackElevation
                  units={entry.rack.units}
                  numbering={entry.rack.numbering}
                  items={entry.items}
                  side={twoFaced ? side : 'front'}
                  pictures={pictures}
                  stacks={stacks}
                />
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
