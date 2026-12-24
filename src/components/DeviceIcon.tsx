// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { modelKey } from '../../shared/schemas/item-preset.ts';
import styles from './DeviceIcon.module.css';
import { Icon, itemIcon } from './Icon.tsx';
import type { ItemType } from '../../shared/item-types.ts';

// What a device looks like in a list, on a rack block, or in the palette: the
// product picture saved on the preset for its make and model when there is one,
// else the line icon for its type, which is what every device showed before
// pictures existed and what every device without a preset picture still shows.
//
// Both are decorative — the device's name is written beside them everywhere
// this is used — so the picture has an empty alt and the icon is hidden.

interface DeviceIconProps {
  readonly type: ItemType;
  /** The device's own make and model; they pick the picture. */
  readonly make: string;
  readonly model: string;
  /** Product pictures by model key, from `usePresetPictures`; none draws the icon. */
  readonly pictures?: ReadonlyMap<string, string> | undefined;
  /** CSS length of the square; defaults to the surrounding text height. */
  readonly size?: string | undefined;
  readonly className?: string | undefined;
}

export function DeviceIcon({ type, make, model, pictures, size, className }: DeviceIconProps) {
  const picture = pictures?.get(modelKey({ make, model }));
  if (picture === undefined) {
    return (
      <Icon name={itemIcon(type)} {...(size === undefined ? {} : { size })} className={className} />
    );
  }
  const classes = [styles['picture'], className].filter((name) => name !== undefined).join(' ');
  const style = size === undefined ? undefined : { width: size, height: size };
  return <img className={classes} style={style} src={picture} alt="" data-device="picture" />;
}
