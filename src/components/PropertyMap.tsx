// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Link } from 'wouter';
import { CABLE_TYPE_LABELS } from '../../shared/cable.ts';
import { groupRoomsByFloor, roomFloorLabel } from '../../shared/floors.ts';
import { ITEM_TYPE_DEFINITIONS } from '../../shared/item-types.ts';
import { rackDimensions } from '../../shared/schemas/rack.ts';
import { t } from '../i18n/index.ts';
import { nodeHref } from '../navigation.ts';
import surfaces from '../styles/surfaces.module.css';
import { AnnotationFacts, type useAnnotationFilter } from './AnnotationFilter.tsx';
import { Icon, itemIcon } from './Icon.tsx';
import styles from './PropertyMap.module.css';
import type { NodeAnnotation } from '../../shared/schemas/annotations.ts';
import type { Item } from '../../shared/schemas/item.ts';
import type { Floor } from '../../shared/schemas/plan-floor.ts';
import type { PropertyTree, RoomTree } from '../../shared/schemas/responses.ts';

interface PropertyMapProps {
  readonly property: PropertyTree;
  /** The property's floors; the rooms read under one heading each. */
  readonly floors?: readonly Floor[];
  /** What the list is narrowed to; its fields are on the toolbar the caller draws. */
  readonly filter?: ReturnType<typeof useAnnotationFilter>;
  /** The devices kept on the property that are in no room yet, listed first. */
  readonly unplaced?: readonly Item[];
}

function ItemLink({
  item,
  annotation,
}: {
  readonly item: Item;
  readonly annotation: NodeAnnotation | undefined;
}) {
  return (
    <li>
      <div className={styles['leaf-row']}>
        <Link className={styles['leaf']} href={nodeHref('item', item.id)}>
          <Icon name={itemIcon(item.type)} className={styles['leaf-icon']} size="1rem" />
          <span className={styles['leaf-text']}>{item.name}</span>
        </Link>
        <span className={styles['muted']}>{ITEM_TYPE_DEFINITIONS[item.type].label}</span>
        <LeafFacts node={annotation} />
      </div>
    </li>
  );
}

/**
 * A row's tags and responsible person, after its name and its type rather than
 * inside the link, where the chip broke the name's line and left the type
 * stranded beside it.
 */
function LeafFacts({ node }: { readonly node: NodeAnnotation | undefined }) {
  return node === undefined ? null : (
    <span className={styles['leaf-facts']}>
      <AnnotationFacts node={node} />
    </span>
  );
}

/**
 * The story a room is on as a phrase: a floor named for itself ("Floor 1",
 * "Level 2", "Basement") as it is, a number as "Floor 2", and a word as "Ground
 * floor" — never "floor Floor 1".
 */
function storeyPhrase(storey: string): string {
  if (/\b(?:floor|level|store?y|basement|site)\b/iu.test(storey)) {
    return storey;
  }
  return /^\d+$/u.test(storey) ? `Floor ${storey}` : `${storey} floor`;
}

function roomMatches(
  room: RoomTree,
  filter: ReturnType<typeof useAnnotationFilter> | undefined,
): boolean {
  return (
    filter === undefined ||
    filter.accepts(room.room.id, room.room.name) ||
    room.items.some((item) => filter.accepts(item.id, item.name)) ||
    room.drops.some((drop) => filter.accepts(drop.id, drop.label)) ||
    room.racks.some(
      (rack) =>
        filter.accepts(rack.rack.id, rack.rack.name) ||
        rack.items.some((item) => filter.accepts(item.id, item.name)),
    ) ||
    room.rooms.some((child) => roomMatches(child, filter))
  );
}

function RoomCard({
  room,
  depth,
  floors,
  filter,
}: {
  readonly room: RoomTree;
  readonly depth: number;
  readonly floors: readonly Floor[];
  readonly filter: ReturnType<typeof useAnnotationFilter> | undefined;
}) {
  const Heading = depth === 0 ? 'h3' : 'h4';
  // What story this room is on: the floor it sits on, or the free-text label it
  // still carries. A sub-room is listed inside its parent's card, so it shows
  // its own story rather than inheriting the heading above.
  const storey = roomFloorLabel(room.room, floors);
  const counts = [
    room.items.length + room.racks.reduce((sum, rack) => sum + rack.items.length, 0),
    room.racks.length,
    room.drops.length,
  ];
  const empty = counts.every((count) => count === 0) && room.rooms.length === 0;
  return (
    <section className={styles['room']} aria-label={room.room.name}>
      <Heading className={styles['room-title']}>
        <Link className={styles['room-link']} href={nodeHref('room', room.room.id)}>
          <Icon name="door" className={styles['room-icon']} />
          {room.room.name}
        </Link>
        {storey === '' ? null : <span className={styles['muted']}>{storeyPhrase(storey)}</span>}
      </Heading>
      <AnnotationFacts node={filter?.nodes.get(room.room.id)} />
      {empty ? (
        <p className={styles['empty-room']}>{t('property_map.nothing_recorded_in_this_room')}</p>
      ) : null}
      {room.racks
        .filter(
          (rack) =>
            filter === undefined ||
            filter.accepts(rack.rack.id, rack.rack.name) ||
            rack.items.some((item) => filter.accepts(item.id, item.name)),
        )
        .map((rack) => (
          <div key={rack.rack.id} className={styles['rack']}>
            <Link className={styles['rack-link']} href={nodeHref('rack', rack.rack.id)}>
              <Icon name="rack" size="1rem" />
              {rack.rack.name}
            </Link>
            {rackDimensions(rack.rack) === '' ? null : (
              <span className={styles['muted']}> · {rackDimensions(rack.rack)}</span>
            )}
            <AnnotationFacts node={filter?.nodes.get(rack.rack.id)} />
            {rack.items.length === 0 ? (
              <p className={styles['empty-rack']}>{t('property_map.nothing_mounted')}</p>
            ) : (
              <ul className={styles['list']}>
                {rack.items
                  .filter((item) => filter?.accepts(item.id, item.name) !== false)
                  .map((item) => (
                    <ItemLink key={item.id} item={item} annotation={filter?.nodes.get(item.id)} />
                  ))}
              </ul>
            )}
          </div>
        ))}
      {room.items.length === 0 ? null : (
        <ul className={styles['list']}>
          {room.items
            .filter((item) => filter?.accepts(item.id, item.name) !== false)
            .map((item) => (
              <ItemLink key={item.id} item={item} annotation={filter?.nodes.get(item.id)} />
            ))}
        </ul>
      )}
      {room.drops.length === 0 ? null : (
        <ul className={styles['list']}>
          {room.drops
            .filter((drop) => filter?.accepts(drop.id, drop.label) !== false)
            .map((drop) => (
              <li key={drop.id}>
                <div className={styles['leaf-row']}>
                  <Link className={styles['leaf']} href={nodeHref('drop', drop.id)}>
                    <Icon name="cable" className={styles['leaf-icon']} size="1rem" />
                    <span className={styles['leaf-text']}>
                      {t('property_map.drop')} {drop.label}
                    </span>
                  </Link>
                  <span className={styles['muted']}>
                    {CABLE_TYPE_LABELS[drop.cableType]}
                    {drop.lengthValue === null
                      ? ''
                      : ` · ${String(drop.lengthValue)} ${drop.lengthUnit}`}
                  </span>
                  <LeafFacts node={filter?.nodes.get(drop.id)} />
                </div>
              </li>
            ))}
        </ul>
      )}
      {room.rooms
        .filter((sub) => roomMatches(sub, filter))
        .map((sub) => (
          <RoomCard
            key={sub.room.id}
            room={sub}
            depth={depth + 1}
            floors={floors}
            filter={filter}
          />
        ))}
    </section>
  );
}

/**
 * The whole property at a glance: every room, rack, device, and drop as a
 * link, so any device of the property is one tap from here.
 */
export function PropertyMap({ property, floors = [], filter, unplaced = [] }: PropertyMapProps) {
  if (property.rooms.length === 0 && unplaced.length === 0) {
    return (
      <div className={surfaces['empty']}>
        <Icon name="door" size="1.5rem" />
        <p>{t('property_map.no_rooms_yet_add_the')}</p>
      </div>
    );
  }
  // One heading per floor, floors ground-up, then whatever sits on none. A
  // property with no floors drawn and no story labels reads as the one unheaded
  // list it always did, so nothing changed for an estate that has not moved
  // over yet.
  const shown = property.rooms.filter((room) => roomMatches(room, filter));
  const groups = groupRoomsByFloor(shown, floors, (room) => room.room);
  const headed = groups.length > 1 || groups[0]?.floor !== null;
  const waiting = unplaced.filter((item) => filter?.accepts(item.id, item.name) !== false);
  return (
    <div className={styles['map']}>
      {shown.length === 0 && waiting.length === 0 ? (
        <div className={surfaces['empty']}>
          <Icon name="filter" size="1.5rem" />
          <p>{t('node_list.no_nodes_match_these_filters')}</p>
        </div>
      ) : null}
      {waiting.length === 0 ? null : (
        <section className={styles['room']} aria-label={t('inventory.unassigned')}>
          <h3 className={styles['room-title']}>{t('inventory.unassigned')}</h3>
          <ul className={styles['list']}>
            {waiting.map((item) => (
              <ItemLink key={item.id} item={item} annotation={filter?.nodes.get(item.id)} />
            ))}
          </ul>
        </section>
      )}
      {groups.map((group) => (
        <section
          key={group.floor?.id ?? group.label}
          className={styles['floor']}
          aria-label={headed ? group.label : undefined}
        >
          {headed ? <h3 className={styles['floor-title']}>{group.label}</h3> : null}
          {group.rooms.map((room) => (
            <RoomCard
              key={room.room.id}
              room={room}
              depth={headed ? 1 : 0}
              floors={floors}
              filter={filter}
            />
          ))}
        </section>
      ))}
    </div>
  );
}
