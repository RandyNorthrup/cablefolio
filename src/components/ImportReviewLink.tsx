// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Link } from 'wouter';
import { t } from '../i18n/index.ts';
import buttons from '../styles/buttons.module.css';
import { Icon } from './Icon.tsx';
import styles from './ImportReviewLink.module.css';

// What an import's result says about its review: everything it added waits,
// imported and not yet verified, and anything it found already recorded but
// different waits as a proposed change. Both import pages end with this, so the
// way to the review reads the same from either.

interface ImportReviewLinkProps {
  /** The batch the import landed in; null for a reply from before the review queue. */
  readonly batchId: string | null;
  readonly created: number;
  readonly proposed: number;
  /** Installed devices missing from a reconciled export, included in `proposed`. */
  readonly missing?: number | undefined;
}

export function ImportReviewLink({
  batchId,
  created,
  proposed,
  missing = 0,
}: ImportReviewLinkProps) {
  if (batchId === null || created + proposed === 0) {
    return null;
  }
  const changed = Math.max(0, proposed - missing);
  const sentences = [
    created === 0 ? '' : t('import_review_link.records_wait', { count: created }),
    changed === 0 ? '' : t('import_review_link.rows_differ', { count: changed }),
    missing === 0 ? '' : t('import_review_link.missing_from_export', { count: missing }),
  ];
  return (
    <div className={styles['note']} role="status">
      <p>{sentences.filter((sentence) => sentence !== '').join(' ')}</p>
      <Link
        className={`${buttons['primary'] ?? ''} ${buttons['small'] ?? ''}`}
        href={`/imports/${batchId}`}
      >
        <Icon name="check" size="1rem" />
        {t('import_review_link.review_the_import')}
      </Link>
    </div>
  );
}
