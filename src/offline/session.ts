// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { onSessionEnded } from '../auth/expiry.ts';
import { refreshKept } from './keep.ts';
import { backoffMs, drainQueue, refreshQueueCounts } from './queue.ts';
import { connected, offlineState, setOfflineState, subscribeOffline } from './state.ts';
import { stopOfflineCopy } from './stop.ts';
import { openCopyFor, readMeta } from './store.ts';

// When the offline copy is opened, refreshed, and destroyed.
//
// Opened: as soon as an account is signed in and known, under that
// account's id. Refreshed: on that first open and every time the browser
// says the connection is back, which is also when the queue drains. While
// anything waits, the queue is tried again on a timer too: a phone on a weak
// network drops one request and never says it went offline, so a change left
// to wait for "the connection is back" would have waited for ever.
// Destroyed: on sign-out, and on the 401 that says the session is gone —
// which is what a device sees after "sign the account out everywhere", so a
// lost phone clears its copy the moment it next reaches the Worker.
//
// Every one of these is best-effort: a browser with no IndexedDB, or one
// that refused the database, must still run the app, and a refresh that
// cannot reach the server must not break the page that triggered it.

/** Open the copy for an account and bring it up to date. Answers how many changes landed. */
export async function startOfflineCopy(userId: string): Promise<number> {
  await openCopyFor(userId);
  const meta = await readMeta();
  // The banner shows the queue and the last sync from the moment the app
  // opens, before any refresh has had time to run.
  setOfflineState({ syncedAt: meta.syncedAt });
  await refreshQueueCounts();
  return await catchUp();
}

/**
 * Send what is queued and refresh what is kept; safe to call when offline.
 * Answers how many changes landed.
 */
export async function catchUp(): Promise<number> {
  if (!connected()) {
    return 0;
  }
  const landed = await drainQueue();
  await refreshKept();
  return landed;
}

/**
 * For as long as changes wait, try to send them: soon after one joins the
 * queue or the connection comes back, then less and less often (`backoffMs`)
 * until one lands. `onRound` hears how many landed; the answer stops it.
 */
export function keepSending(onRound: (landed: number) => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let rounds = 0;
  let { queuedEver } = offlineState();
  let stopped = false;
  const plan = (): void => {
    clearTimeout(timer);
    timer = undefined;
    if (stopped || offlineState().queued === 0) {
      rounds = 0;
      return;
    }
    rounds += 1;
    timer = setTimeout(() => {
      void round();
    }, backoffMs(rounds));
  };
  const round = async (): Promise<void> => {
    try {
      const landed = connected() ? await drainQueue() : 0;
      if (landed > 0) {
        rounds = 0;
      }
      onRound(landed);
    } catch (error) {
      report('The offline changes could not be sent', error);
    }
    plan();
  };
  const startOver = (): void => {
    rounds = 0;
    plan();
  };
  const unsubscribe = subscribeOffline(() => {
    const now = offlineState();
    const joined = now.queuedEver > queuedEver;
    ({ queuedEver } = now);
    if (joined) {
      startOver();
    } else if (timer === undefined && now.queued > 0) {
      plan();
    }
  });
  window.addEventListener('online', startOver);
  plan();
  return () => {
    stopped = true;
    clearTimeout(timer);
    window.removeEventListener('online', startOver);
    unsubscribe();
  };
}

/** Report a failure that must not take the page down with it. */
function report(what: string, error: unknown): void {
  console.warn(what, error);
}

/**
 * Keep the copy in step with the session and the connection for as long as
 * the app is mounted: open it for the signed-in account, delete it when the
 * session ends, catch up whenever the browser comes back online, and keep
 * sending what waits. A change that lands is read back like any other write,
 * so the page shows what the server gave it (its short ID, for one).
 */
export function useOfflineCopy(userId: string | null): void {
  const queryClient = useQueryClient();
  useEffect(() => {
    if (userId === null) {
      void stopOfflineCopy().catch((error: unknown) => {
        report('The offline copy could not be cleared', error);
      });
      return;
    }
    const showLanded = (landed: number): void => {
      if (landed > 0) {
        void queryClient.invalidateQueries();
      }
    };
    void startOfflineCopy(userId)
      .then(showLanded)
      .catch((error: unknown) => {
        report('The offline copy could not be opened', error);
      });
    const onOnline = () => {
      void catchUp()
        .then(showLanded)
        .catch((error: unknown) => {
          report('The offline changes could not be sent', error);
        });
    };
    window.addEventListener('online', onOnline);
    const stopSending = keepSending(showLanded);
    const stopWatchingSession = onSessionEnded(() => {
      void stopOfflineCopy().catch((error: unknown) => {
        report('The offline copy could not be cleared', error);
      });
    });
    return () => {
      window.removeEventListener('online', onOnline);
      stopSending();
      stopWatchingSession();
    };
  }, [userId, queryClient]);
}
