// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { midSentence } from '../../shared/mid-sentence.ts';
import { FLOOR_KIND_LABELS } from '../../shared/schemas/plan-floor.ts';
import { t } from '../i18n/index.ts';
import buttons from '../styles/buttons.module.css';
import confirm from '../styles/confirm.module.css';
import { ConfirmSheet } from './ConfirmSheet.tsx';
import styles from './FloorSwitcher.module.css';
import { Icon } from './Icon.tsx';
import { RowAction } from './RowAction.tsx';
import type { Floor, FloorKind } from '../../shared/schemas/plan-floor.ts';

interface FloorSwitcherProps {
  readonly floors: readonly Floor[];
  readonly selectedId: string;
  readonly onSelect: (id: string) => void;
  /**
   * Add a story, or the site's own picture. This and the two below are left out
   * for an account that may not (a field seat), and their buttons with them:
   * the switcher then only switches.
   */
  readonly onAdd?: ((kind: FloorKind) => void) | undefined;
  /** Move the floor one place earlier (-1) or later (1) in the order. */
  readonly onMove?: ((id: string, direction: -1 | 1) => void) | undefined;
  readonly onRemove?: ((id: string) => void) | undefined;
  readonly busy: boolean;
}

/**
 * The strip of floors: a tab per floor, ground-up, with the selected one
 * marked, and beside the tabs what is done to it: move it earlier or later in
 * the order, or remove it, which asks first because its whole drawing goes
 * with it. Then the buttons that add another story, and the site's own
 * picture. A property with no floor yet shows only those. Every control is one
 * compact height, in the order the keyboard takes them.
 */
export function FloorSwitcher({
  floors,
  selectedId,
  onSelect,
  onAdd,
  onMove,
  onRemove,
  busy,
}: FloorSwitcherProps) {
  const [removing, setRemoving] = useState(false);
  const index = floors.findIndex((floor) => floor.id === selectedId);
  const selected = floors[index];
  const kindName = midSentence(FLOOR_KIND_LABELS[selected?.kind ?? 'floor']);
  return (
    <div className={styles['switcher']}>
      <div className={styles['floors']}>
        <div className={styles['tablist']} role="tablist" aria-label={t('floor_switcher.floors')}>
          {floors.map((floor) => (
            <button
              key={floor.id}
              type="button"
              role="tab"
              aria-selected={floor.id === selectedId}
              className={styles['tab']}
              onClick={() => {
                onSelect(floor.id);
              }}
            >
              {floor.name}
              {floor.kind === 'site' ? (
                <span className={styles['kind']}>{FLOOR_KIND_LABELS.site}</span>
              ) : null}
            </button>
          ))}
        </div>
        {index === -1 || (onMove === undefined && onRemove === undefined) ? null : (
          <div className={styles['move']}>
            {onMove === undefined ? null : (
              <>
                <button
                  type="button"
                  className={`${buttons['ghost'] ?? ''} ${buttons['icon'] ?? ''} ${buttons['small'] ?? ''}`}
                  aria-label={t('floor_switcher.move_floor_earlier')}
                  disabled={busy || index === 0}
                  onClick={() => {
                    onMove(selectedId, -1);
                  }}
                >
                  <Icon name="chevron-left" />
                </button>
                <button
                  type="button"
                  className={`${buttons['ghost'] ?? ''} ${buttons['icon'] ?? ''} ${buttons['small'] ?? ''}`}
                  aria-label={t('floor_switcher.move_floor_later')}
                  disabled={busy || index === floors.length - 1}
                  onClick={() => {
                    onMove(selectedId, 1);
                  }}
                >
                  <Icon name="chevron-right" />
                </button>
              </>
            )}
            {onRemove === undefined ? null : (
              <RowAction
                kind="remove"
                label={`Remove ${kindName}`}
                disabled={busy}
                onClick={() => {
                  setRemoving(true);
                }}
              />
            )}
          </div>
        )}
      </div>
      {onAdd === undefined ? null : (
        <div className={styles['actions']}>
          <button
            type="button"
            className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
            disabled={busy}
            onClick={() => {
              onAdd('floor');
            }}
          >
            <Icon name="plus" />
            <span>{t('floor_switcher.add_floor')}</span>
          </button>
          {/* The site: one aerial or campus picture for the outdoor kit.
            It is offered once, because a property has one outside. */}
          {floors.some((floor) => floor.kind === 'site') ? null : (
            <button
              type="button"
              className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
              disabled={busy}
              onClick={() => {
                onAdd('site');
              }}
            >
              <Icon name="plus" />
              <span>{t('floor_switcher.add_site')}</span>
            </button>
          )}
        </div>
      )}
      {removing && onRemove !== undefined && selected !== undefined ? (
        <ConfirmSheet
          title={`Remove ${selected.name}?`}
          confirmLabel={`Remove ${kindName}`}
          onConfirm={() => {
            onRemove(selectedId);
            setRemoving(false);
          }}
          onClose={() => {
            setRemoving(false);
          }}
        >
          <p className={confirm['text']}>
            <strong>{selected.name}</strong> {t('floor_switcher.goes_with_everything_drawn_on_it')}
          </p>
        </ConfirmSheet>
      ) : null}
    </div>
  );
}
