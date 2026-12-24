// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { type ReactNode, useSyncExternalStore } from 'react';
import { Link } from 'wouter';
import { formatWhen } from '../../shared/date-format.ts';
import { t } from '../i18n/first-load.ts';
import { useOfflineState } from '../offline/state.ts';
import { Icon } from './Icon.tsx';
import styles from './OfflineBanner.module.css';

// A technician on site loses signal in a basement or a plant room. Edits
// made there are queued rather than lost, so this banner says what the app
// is doing about them: that there is no connection, how much is waiting,
// and — the one thing that needs a person — how much cannot be sent until
// somebody chooses between their edit and what changed underneath it.

function subscribe(onChange: () => void): () => void {
  window.addEventListener('online', onChange);
  window.addEventListener('offline', onChange);
  return () => {
    window.removeEventListener('online', onChange);
    window.removeEventListener('offline', onChange);
  };
}

function isOnline(): boolean {
  return navigator.onLine;
}

/** "3 changes" / "1 change": what is waiting, in words. */
export function describeChanges(count: number): string {
  return `${String(count)} ${count === 1 ? 'change' : 'changes'}`;
}

/** "waiting to sync", with the last sync when there was one. */
function waitingText(count: number, syncedAt: string | null): string {
  const when = syncedAt === null ? '' : `; last synced ${formatWhen(syncedAt)}`;
  return `${describeChanges(count)} waiting to sync${when}`;
}

/** The same browser connection observation for banners and operations that cannot queue. */
export function useOnline(): boolean {
  return useSyncExternalStore(subscribe, isOnline);
}

/**
 * One line of the app's banner: a warning (`alert`, the danger colors) or
 * information (`info`). The offline lines are drawn with it, and so is the
 * plan's (PlanBanner.tsx), so every banner the app shows reads alike.
 */
export function BannerLine({
  tone,
  children,
}: {
  readonly tone: 'alert' | 'info';
  readonly children: ReactNode;
}) {
  return (
    <p className={tone === 'alert' ? styles['banner'] : styles['waiting']}>
      <Icon name="info" size="1rem" />
      {children}
    </p>
  );
}

export function OfflineBanner() {
  const online = useOnline();
  const { queued, failed, conflicts, syncedAt } = useOfflineState();
  const waiting = queued + failed;
  return (
    // Always in the document (empty until there is something to say) so the
    // announcement lands.
    <div aria-live="polite">
      {online ? null : (
        <BannerLine tone="alert">{t('offline_banner.you_re_offline_changes_are')}</BannerLine>
      )}
      {waiting === 0 ? null : (
        <BannerLine tone="info">
          <Link href="/offline">{waitingText(waiting, syncedAt)}</Link>
        </BannerLine>
      )}
      {conflicts === 0 ? null : (
        <BannerLine tone="alert">
          <Link href="/offline">
            {describeChanges(conflicts)} {t('offline_banner.conflict')}
          </Link>
        </BannerLine>
      )}
    </div>
  );
}
