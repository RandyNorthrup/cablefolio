// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { ITEM_TYPE_DEFINITIONS } from '../../../shared/item-types.ts';
import { type DeviceSetInput, deviceSetInputSchema } from '../../../shared/schemas/starter.ts';
import {
  DEVICE_SETS,
  type DeviceSetKey,
  deviceSetOf,
  deviceSetUnits,
} from '../../../shared/starter-templates.ts';
import { useAddDeviceSet } from '../../api/starter.ts';
import { t } from '../../i18n/index.ts';
import { FormFrame } from '../form/FormFrame.tsx';
import { useEntityForm } from '../form/use-submit.ts';
import { SegmentedControl } from '../SegmentedControl.tsx';
import styles from './starter.module.css';

// Add a device set from the template gallery to a rack: pick the set, see what
// it holds and the units it takes, and add it. The Worker refuses a set the
// rack has no room for and says how much room there is.

interface Props {
  readonly rackId: string;
  /** Units the rack has free, or null when its height is not set. */
  readonly free: number | null;
  readonly onDone: () => void;
}

export function DeviceSetForm({ rackId, free, onDone }: Props) {
  const [set, setSet] = useState<DeviceSetKey>('small-office-rack');
  const add = useAddDeviceSet(rackId);
  const values: DeviceSetInput = { set };
  const frame = useEntityForm(deviceSetInputSchema, add, values, onDone);
  const chosen = deviceSetOf(set);
  const units = deviceSetUnits(chosen);
  return (
    <FormFrame {...frame} dirty submitLabel={t('device_set_form.add_the_set')} onCancel={onDone}>
      <SegmentedControl
        label={t('device_set_form.device_set')}
        value={set}
        onChange={setSet}
        columns={1}
        options={DEVICE_SETS.map((entry) => ({ value: entry.key, label: entry.name }))}
      />
      <p className={styles['muted']}>{chosen.description}</p>
      <ul className={styles['devices']} aria-label={`What ${chosen.name} adds`}>
        {chosen.devices.map((device) => (
          <li key={device.name}>
            <span className={styles['device-name']}>{device.name}</span>
            <span className={styles['kind']}>
              {ITEM_TYPE_DEFINITIONS[device.type].label}
              {device.units === null ? '' : ` · ${String(device.units)}U`}
            </span>
          </li>
        ))}
      </ul>
      <p className={free !== null && free < units ? styles['short'] : styles['muted']}>
        {`Takes ${String(units)}U`}
        {free === null ? '' : `; the rack has ${String(free)}U free`}
        {t('device_set_form.named_and_sized_only_record')}
      </p>
    </FormFrame>
  );
}
