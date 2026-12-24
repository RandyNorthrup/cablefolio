// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { avatarHref, shownName } from '../../shared/schemas/user.ts';
import styles from './Avatar.module.css';

interface AvatarProps {
  readonly user: {
    readonly id: string;
    readonly username: string;
    readonly displayName: string;
    readonly avatarUpdatedAt: string | null;
  };
  /** CSS length of the circle; the initials scale with it. */
  readonly size?: string | undefined;
  readonly className?: string | undefined;
}

/** Up to two letters standing for the person when there is no picture. */
export function initialsOf(name: string): string {
  const words = name
    .trim()
    .split(/\s+/u)
    .filter((word) => word !== '');
  const first = words[0]?.charAt(0) ?? '';
  const last = words.length > 1 ? (words.at(-1)?.charAt(0) ?? '') : '';
  return `${first}${last}`.toUpperCase();
}

/**
 * The person's picture, or their initials in a circle. Decorative: the
 * name is always written beside it, so the image has an empty alt and the
 * initials are hidden from screen readers.
 */
export function Avatar({ user, size, className }: AvatarProps) {
  const href = avatarHref(user);
  const style = size === undefined ? undefined : { width: size, height: size };
  const classes = [styles['avatar'], className].filter((name) => name !== undefined).join(' ');
  return href === null ? (
    <span className={classes} style={style} aria-hidden="true" data-avatar="initials">
      {initialsOf(shownName(user))}
    </span>
  ) : (
    <img className={classes} style={style} src={href} alt="" data-avatar="picture" />
  );
}
