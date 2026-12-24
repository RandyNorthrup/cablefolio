// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { t } from '../i18n/index.ts';
import buttons from '../styles/buttons.module.css';
import fields from './form/fields.module.css';
import { PopoverButton, POPOVER_CHOICE_CLASS } from './PopoverButton.tsx';
import { RowAction } from './RowAction.tsx';
import styles from './SavedViews.module.css';

// The one saved-views menu: the filters of a table or the arrangement of a map
// kept under a name. A name puts its view back, the trash can at the end of its
// row forgets it, and the box beneath keeps what is on the screen as a new one.

interface SavedViewEntry {
  readonly id: string;
  readonly name: string;
}

interface SavedViewsProps<View extends SavedViewEntry> {
  readonly views: readonly View[];
  /** The view on the screen, if one is; its name is the button's word. */
  readonly current?: View | undefined;
  readonly onApply: (view: View) => void;
  /** Back to what is shown with no view on; left out where a view is only a shortcut. */
  readonly onLeave?: (() => void) | undefined;
  /**
   * Left out for a reader who may not keep, change, or forget one. The name box
   * holds its words until `onSaved` says the view is kept, so a refused name is
   * corrected and not typed again.
   */
  readonly onSave?: ((name: string, onSaved: () => void) => void) | undefined;
  /** A view is on its way to the server, so it is not sent a second time. */
  readonly saving?: boolean;
  readonly onUpdate?: ((view: View) => void) | undefined;
  readonly onDelete?: ((view: View) => void) | undefined;
}

export function SavedViews<View extends SavedViewEntry>({
  views,
  current,
  onApply,
  onLeave,
  onSave,
  saving = false,
  onUpdate,
  onDelete,
}: SavedViewsProps<View>) {
  const [name, setName] = useState('');
  return (
    <PopoverButton
      label={current === undefined ? t('saved_views.saved_views') : current.name}
      panelLabel={t('saved_views.saved_views')}
      icon="star"
      end
    >
      {(close) => (
        <>
          {views.length === 0 ? (
            <p className={styles['none']}>{t('saved_views.none')}</p>
          ) : (
            <ul className={styles['views']} aria-label={t('saved_views.saved_views')}>
              {views.map((view) => (
                <li key={view.id} className={styles['view']}>
                  <button
                    className={POPOVER_CHOICE_CLASS}
                    type="button"
                    aria-current={view.id === current?.id ? 'true' : undefined}
                    onClick={() => {
                      onApply(view);
                      close();
                    }}
                  >
                    {view.name}
                  </button>
                  {onDelete === undefined ? null : (
                    <RowAction
                      kind="remove"
                      label={`Remove ${view.name}`}
                      onClick={() => {
                        onDelete(view);
                      }}
                    />
                  )}
                </li>
              ))}
            </ul>
          )}
          {current === undefined || onUpdate === undefined ? null : (
            <button
              className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
              type="button"
              onClick={() => {
                onUpdate(current);
                close();
              }}
            >
              {t('saved_views.update')} {current.name}
            </button>
          )}
          {current === undefined || onLeave === undefined ? null : (
            <button
              className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
              type="button"
              onClick={() => {
                onLeave();
                close();
              }}
            >
              {t('saved_views.leave')}
            </button>
          )}
          {onSave === undefined ? null : (
            <form
              className={styles['form']}
              onSubmit={(event) => {
                event.preventDefault();
                if (!saving && name.trim() !== '') {
                  onSave(name.trim(), () => {
                    setName('');
                  });
                }
              }}
            >
              <input
                className={`${fields['input'] ?? ''} ${styles['name'] ?? ''}`}
                type="text"
                aria-label={t('saved_views.name_this_view')}
                placeholder={t('saved_views.name_this_view')}
                value={name}
                onChange={(event) => {
                  setName(event.target.value);
                }}
              />
              <button
                className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
                type="submit"
                disabled={saving || name.trim() === ''}
              >
                {t('backups_page.save')}
              </button>
            </form>
          )}
        </>
      )}
    </PopoverButton>
  );
}
