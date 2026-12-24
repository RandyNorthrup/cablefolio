// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { itemNamesIn } from '../../shared/item-names.ts';
import { useUpdateItem } from '../api/hooks.ts';
import { t } from '../i18n/index.ts';
import buttons from '../styles/buttons.module.css';
import { ItemForm } from './forms/ItemForm.tsx';
import { propertyItems } from './forms/property-nodes.ts';
import { Icon } from './Icon.tsx';
import { Section } from './Section.tsx';
import type { Item } from '../../shared/schemas/item.ts';
import type { PropertyTree } from '../../shared/schemas/responses.ts';
import type { Vlan } from '../../shared/schemas/vlan.ts';

// The desktop rack inspector: selecting a device on a wide screen opens its
// settings beside the elevation. It mounts the same ItemForm the device page's
// edit sheet does. The rack's own settings are Edit rack's, in the
// page's header. A phone has no room beside the elevation: pressing a device
// there opens the device's own page (RackPage renders this only on a wide
// viewport).

interface RackInspectorProps {
  /** The device whose settings these are. */
  readonly item: Item;
  /** Put the settings away: saved, canceled, or closed. */
  readonly onClose: () => void;
  readonly property: PropertyTree | undefined;
  readonly makes: readonly string[];
  readonly vlans: readonly Vlan[];
}

/** One device's settings. Key it on the device, so the form and its mutation start over with each. */
export function RackInspector({ item, onClose, property, makes, vlans }: RackInspectorProps) {
  const update = useUpdateItem(item.id);
  return (
    <Section
      title={item.name}
      actions={
        <button
          className={`${buttons['ghost'] ?? ''} ${buttons['small'] ?? ''} ${buttons['icon'] ?? ''}`}
          type="button"
          aria-label={t('rack_inspector.close_settings')}
          onClick={onClose}
        >
          <Icon name="x" />
        </button>
      }
    >
      <ItemForm
        inRack
        item={item}
        existingNames={property === undefined ? [] : itemNamesIn(property.rooms, item.id)}
        existingItems={propertyItems(property)}
        vlans={vlans}
        makes={makes}
        mutation={update}
        submitLabel={t('rack_inspector.save_item')}
        onSaved={onClose}
        onCancel={onClose}
      />
    </Section>
  );
}
