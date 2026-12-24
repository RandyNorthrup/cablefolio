// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { t } from '../../i18n/index.ts';
import buttons from '../../styles/buttons.module.css';
import type { PortHolder } from './holders.ts';

interface LinkAndTraceProps {
  readonly port: number;
  /** What is on the port; undefined for a free one. */
  readonly holder: PortHolder | undefined;
  /** Left out for an account that links nothing (a field seat). */
  readonly onLink?: ((port: number) => void) | undefined;
  readonly onTrace: (port: number) => void;
}

/**
 * What a row of a port list offers, to read or to type in: Link while a side
 * of the port is free, Trace once something is on it.
 */
export function LinkAndTrace({ port, holder, onLink, onTrace }: LinkAndTraceProps) {
  const look = `${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`;
  return (
    <>
      {onLink !== undefined && (holder === undefined || holder.open) ? (
        <button
          className={look}
          type="button"
          aria-label={`Link port ${String(port)}`}
          onClick={() => {
            onLink(port);
          }}
        >
          {t('connect_form.link')}
        </button>
      ) : null}
      {holder === undefined ? null : (
        <button
          className={look}
          type="button"
          aria-label={`Trace port ${String(port)}`}
          onClick={() => {
            onTrace(port);
          }}
        >
          {t('item_links.trace')}
        </button>
      )}
    </>
  );
}
