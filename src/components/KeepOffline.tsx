// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useEffect, useState } from 'react';
import { formatDay } from '../../shared/date-format.ts';
import { t } from '../i18n/index.ts';
import { forgetProperty, keepProperty } from '../offline/keep.ts';
import { readMeta } from '../offline/store.ts';
import buttons from '../styles/buttons.module.css';
import { Icon } from './Icon.tsx';
import { useToast } from './Toast.tsx';

// "Keep offline": one control that fetches whole properties and their
// pictures onto this device, and afterwards says when the copy was taken and
// offers to refresh or forget it. A property page keeps itself; a client
// page keeps every property under it, which is what a technician about to
// drive to a site with no signal actually wants. The Offline page (Settings
// → Offline) lists everything kept with the same actions.

interface KeepOfflineProps {
  /** One property, or every property of a client. */
  readonly propertyIds: readonly string[];
}

export function KeepOffline({ propertyIds }: KeepOfflineProps) {
  const { notify } = useToast();
  const [keptAt, setKeptAt] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // The ids arrive as a fresh array each render; their contents are what
  // decides whether this is the same set of properties.
  const ids = propertyIds.join(',');
  useEffect(() => {
    let live = true;
    void readMeta().then((meta) => {
      if (!live) {
        return;
      }
      const wanted = ids === '' ? [] : ids.split(',');
      const times = wanted
        .map((id) => meta.kept.find((entry) => entry.propertyId === id)?.keptAt)
        .filter((at): at is string => at !== undefined);
      setKeptAt(
        times.length === wanted.length && times.length > 0 ? (times.toSorted()[0] ?? null) : null,
      );
    });
    return () => {
      live = false;
    };
  }, [ids]);

  const run = async (work: () => Promise<void>, done: string, at: string | null) => {
    setBusy(true);
    try {
      await work();
      setKeptAt(at);
      notify(done);
    } catch (error) {
      notify(error instanceof Error ? error.message : 'That did not work', 'error');
    } finally {
      setBusy(false);
    }
  };

  const keep = async (): Promise<void> => {
    for (const id of propertyIds) {
      await keepProperty(id);
    }
  };

  if (propertyIds.length === 0) {
    return null;
  }
  if (keptAt === null) {
    return (
      <button
        className={buttons['secondary']}
        type="button"
        disabled={busy}
        onClick={() => {
          void run(keep, 'Kept offline', new Date().toISOString());
        }}
      >
        <Icon name="download" />
        <span>{busy ? 'Keeping…' : 'Keep offline'}</span>
      </button>
    );
  }
  return (
    <>
      <span className={buttons['base']}>
        <Icon name="check" />
        <span>
          {t('keep_offline.kept_offline')} {formatDay(keptAt)}
        </span>
      </span>
      <button
        className={buttons['secondary']}
        type="button"
        disabled={busy}
        onClick={() => {
          void run(keep, 'Refreshed', new Date().toISOString());
        }}
      >
        <span>{t('keep_offline.refresh')}</span>
      </button>
      <button
        className={buttons['secondary']}
        type="button"
        disabled={busy}
        onClick={() => {
          void run(
            async () => {
              for (const id of propertyIds) {
                await forgetProperty(id);
              }
            },
            'Forgotten',
            null,
          );
        }}
      >
        <span>{t('keep_offline.forget')}</span>
      </button>
    </>
  );
}
