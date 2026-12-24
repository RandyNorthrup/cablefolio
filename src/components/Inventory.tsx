// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useMemo, useState } from 'react';
import { indexClient, portCapacity } from '../../shared/connections.ts';
import { itemNamesIn } from '../../shared/item-names.ts';
import { ITEM_TYPE_DEFINITIONS } from '../../shared/item-types.ts';
import { LABEL_PATH_SEPARATOR } from '../../shared/labels.ts';
import { useCreateInventoryItem, useInventory, useMoveItem } from '../api/hooks.ts';
import { usePresetOptions, usePresetPictures } from '../api/item-presets.ts';
import { useMakeOptions } from '../api/makes.ts';
import { useMayWrite } from '../auth/session.ts';
import { t } from '../i18n/index.ts';
import { QueryState } from '../pages/query-state.tsx';
import buttons from '../styles/buttons.module.css';
import { AnnotationFilter, useAnnotationFilter } from './AnnotationFilter.tsx';
import { deviceEntry } from './device-entry.ts';
import { ItemForm } from './forms/ItemForm.tsx';
import { MoveItemForm } from './forms/MoveItemForm.tsx';
import {
  containerOptions,
  propertyItems,
  type PropertyNodeOption,
} from './forms/property-nodes.ts';
import { NodeList } from './NodeList.tsx';
import { PropertyMap } from './PropertyMap.tsx';
import { Section } from './Section.tsx';
import { SegmentedControl } from './SegmentedControl.tsx';
import { Sheet } from './Sheet.tsx';
import type { Connection } from '../../shared/schemas/connection.ts';
import type { Item } from '../../shared/schemas/item.ts';
import type { ClientTree, PropertyTree } from '../../shared/schemas/responses.ts';

// A property's devices: every one it holds with where it sits, as one table or
// under the rooms and racks, and a place to add a device before it has a room.
// One that is in neither a room nor a rack yet comes first and can be assigned
// from here; assigning is the same move as anywhere else.

interface InventoryProps {
  readonly propertyId: string;
  readonly property: PropertyTree;
  readonly tree: ClientTree;
  readonly connections: readonly Connection[];
}

/** Every device in one table, or under the room and the rack each sits in. */
type InventoryView = 'list' | 'rooms';

/** Names read as people sort them: "AP-2" before "AP-10", case aside. */
const BY_NAME = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/**
 * The inventory in reading order: what still needs a place first, since it is
 * what the list asks of the reader, then everything by name — rather than in
 * the order the items happened to be added.
 */
function inventoryOrder(
  items: readonly Item[],
  unplaced: (item: Item) => boolean,
): readonly Item[] {
  return items.toSorted(
    (a, b) => Number(unplaced(b)) - Number(unplaced(a)) || BY_NAME.compare(a.name, b.name),
  );
}

/** A sheet to assign one unplaced item to a room or rack of its property. */
function AssignSheet({
  item,
  destinations,
  onClose,
}: {
  readonly item: Item;
  readonly destinations: readonly PropertyNodeOption[];
  readonly onClose: () => void;
}) {
  const move = useMoveItem(item.id);
  return (
    <Sheet title={`Assign ${item.name}`} onClose={onClose} initialFocus="first-field">
      <MoveItemForm
        destinations={destinations}
        hasPorts={portCapacity(item) !== null}
        preview={() => []}
        mutation={move}
        onSaved={onClose}
        onCancel={onClose}
      />
    </Sheet>
  );
}

export function Inventory({ propertyId, property, tree, connections }: InventoryProps) {
  const annotationFilter = useAnnotationFilter();
  const inventory = useInventory(propertyId);
  const create = useCreateInventoryItem(propertyId);
  const presets = usePresetOptions();
  // A device of a model whose preset carries a product picture is shown it here
  // instead of the type icon.
  const pictures = usePresetPictures();
  const makes = useMakeOptions();
  const mayWrite = useMayWrite();
  const [assigning, setAssigning] = useState<Item | null>(null);
  const [view, setView] = useState<InventoryView>('list');
  const index = useMemo(() => indexClient(tree), [tree]);
  const destinations = useMemo(() => containerOptions(property), [property]);
  const existingNames = useMemo(() => itemNamesIn(property.rooms), [property]);
  const items = useMemo(() => inventory.data?.items ?? [], [inventory.data?.items]);
  const existingItems = useMemo(() => {
    const byId = new Map<string, Item>();
    for (const item of propertyItems(property)) {
      byId.set(item.id, item);
    }
    for (const item of items) {
      byId.set(item.id, item);
    }
    return [...byId.values()];
  }, [property, items]);

  const unplaced = (item: Item): boolean => index.placements.get(item.id) === undefined;
  /** "MDF › Rack 1": the room, and the rack when it is in one. */
  const placeOf = (item: Item): string => {
    const place = index.placements.get(item.id);
    if (place === undefined) {
      return t('inventory.unassigned');
    }
    return [
      index.roomNames.get(place.roomId),
      place.rackId === null ? undefined : index.rackNames.get(place.rackId),
    ]
      .filter((name) => name !== undefined)
      .join(LABEL_PATH_SEPARATOR);
  };
  const viewPicker = (
    <SegmentedControl
      label={t('inventory.device_view')}
      value={view}
      onChange={setView}
      options={[
        { value: 'list', label: t('inventory.list'), icon: 'list' },
        { value: 'rooms', label: t('inventory.by_room'), icon: 'door' },
      ]}
    />
  );

  return (
    <>
      {assigning === null ? null : (
        <AssignSheet
          item={assigning}
          destinations={destinations}
          onClose={() => {
            setAssigning(null);
          }}
        />
      )}
      <Section
        title={t('inventory.inventory')}
        count={inventory.data?.items.length}
        addLabel={t('inventory.add_to_inventory')}
        // A device found on site is a field seat's capture.
        addWrite={{ method: 'POST', path: `/api/properties/${propertyId}/items` }}
        wideSheet
        addForm={(close) => (
          <ItemForm
            inRack={false}
            presets={presets}
            makes={makes}
            existingNames={existingNames}
            existingItems={existingItems}
            mutation={create}
            submitLabel={t('inventory.add_to_inventory')}
            onSaved={close}
            onCancel={close}
          />
        )}
      >
        {view === 'rooms' ? (
          <>
            <AnnotationFilter
              filter={annotationFilter}
              tools={viewPicker}
              label={t('inventory.inventory')}
            />
            <PropertyMap
              property={property}
              floors={property.floors ?? []}
              filter={annotationFilter}
              unplaced={items.filter((item) => unplaced(item))}
            />
          </>
        ) : (
          <QueryState
            query={inventory}
            what="devices"
            render={() => (
              <NodeList
                label={t('inventory.inventory')}
                nameLabel="Device"
                tools={items.length === 0 ? undefined : viewPicker}
                pictures={pictures}
                index={index}
                connections={connections}
                emptyIcon="box"
                emptyText={t('inventory.no_items_yet_add_one')}
                entries={inventoryOrder(items, unplaced).map((item) => ({
                  ...deviceEntry(item),
                  facts: [
                    { label: 'Type', value: ITEM_TYPE_DEFINITIONS[item.type].label },
                    {
                      label: 'Model',
                      value: [item.make, item.model].filter((part) => part !== '').join(' '),
                    },
                    { label: 'IP address', value: item.ipAddress },
                    { label: 'Place', value: placeOf(item) },
                  ],
                  subtitle: [ITEM_TYPE_DEFINITIONS[item.type].label, placeOf(item)].join(' · '),
                  // Assigning is a move, which a field seat does not make.
                  action:
                    unplaced(item) &&
                    mayWrite({ method: 'POST', path: `/api/items/${item.id}/move` }) ? (
                      <button
                        className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
                        type="button"
                        aria-label={`Assign ${item.name}`}
                        onClick={() => {
                          setAssigning(item);
                        }}
                      >
                        {t('inventory.assign')}
                      </button>
                    ) : undefined,
                }))}
              />
            )}
          />
        )}
      </Section>
    </>
  );
}
