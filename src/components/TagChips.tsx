// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import styles from './TagChips.module.css';
import type { Tag } from '../../shared/schemas/tag.ts';

/** Color is decorative; every chip retains its written label in either theme. */
export function TagChips({ tags }: { readonly tags: readonly Tag[] }) {
  return (
    <span className={styles['tags']}>
      {tags.map((tag) => (
        <span key={tag.id} className={`${styles['tag'] ?? ''} ${styles[tag.color] ?? ''}`}>
          {tag.name}
        </span>
      ))}
    </span>
  );
}
