// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { type ReactNode, useState } from 'react';
import { midSentence } from '../../shared/mid-sentence.ts';
import { identifierPath } from '../../shared/naming.ts';
import { useMayWrite, type Write } from '../auth/session.ts';
import { t } from '../i18n/index.ts';
import buttons from '../styles/buttons.module.css';
import surfaces from '../styles/surfaces.module.css';
import styles from './EntityHeader.module.css';
import { type Fact, Facts, recordedFacts } from './Facts.tsx';
import { StarToggle } from './Favourites.tsx';
import { Icon, type IconName } from './Icon.tsx';
import { MoreActions } from './MoreActions.tsx';
import { Sheet } from './Sheet.tsx';
import { StatusMark } from './StatusMark.tsx';
import type { NodeType, PathEntry } from '../../shared/schemas/common.ts';
import type { StatusMark as Mark } from '../../shared/status-marks.ts';

interface EntityHeaderProps {
  readonly kind: string;
  readonly icon: IconName;
  readonly name: string;
  readonly identifier?: string | undefined;
  /**
   * The trail this node sits on, whose last entry is the node itself. Its
   * ancestors' short IDs lead the path line under the name; absent, the line is
   * the node's own short ID alone.
   */
  readonly path?: readonly PathEntry[] | undefined;
  /**
   * The state beside the name, as a mark: its color, its shape and its word.
   * Null or absent draws nothing, which is what the norm does.
   */
  readonly mark?: Mark | null | undefined;
  readonly summary?: readonly Fact[] | undefined;
  /**
   * Rendered inside the edit sheet; receives a close callback. Absent, the page
   * offers no Edit: what it shows is locked (a signed-off checklist or work
   * order).
   */
  readonly editForm?: ((close: () => void) => ReactNode) | undefined;
  /**
   * The route the edit form writes to. A field seat is offered Edit only when
   * it is one of its captures (a device's facts, a run's), as Section's
   * `addWrite` decides an add; absent, it is not.
   */
  readonly editWrite?: Write | undefined;
  /**
   * The edit sheet is the wide one, as Section's `wideSheet` add sheet is
   * (Sheet `wide`, 52rem on a desktop): for a long form whose short fields pair
   * up two to a row when there is room, a device's. A phone still gets the
   * full-width sheet.
   */
  readonly wideSheet?: boolean | undefined;
  /** The page's everyday actions, shown beside Edit at every width. */
  readonly actions?: ReactNode;
  /**
   * The rest of the page's actions — its other pages, and move, archive,
   * duplicate, delete — behind one More button at every width. A header used
   * to draw them all as buttons: nine of them filled a phone's first screen
   * and wrapped a desktop header onto two rows. More is not drawn when
   * nothing inside it is (an account that may not delete or archive).
   */
  readonly more?: ReactNode;
  /** Shown beside the facts in the same card: a map, a picture. */
  readonly aside?: ReactNode;
  /** The links to the parts of the page (RecordNav), between the name and the facts. */
  readonly nav?: ReactNode;
  /**
   * The node this header is for: given, the name wears a star that pins the
   * page to the home strip and the palette, and showing the header records the
   * visit in the account's recently viewed.
   */
  readonly node?: { readonly type: NodeType; readonly id: string } | undefined;
}

/**
 * Page header for a node: its icon, the name over what kind of thing it is and
 * its short ID, the actions, the links to the parts of its page, and the
 * node's key facts as a card, with room beside them for something that
 * belongs with the facts (the property's map). Editing opens a sheet with
 * the node's form.
 */
export function EntityHeader({
  kind,
  icon,
  name,
  identifier,
  path = [],
  mark = null,
  summary = [],
  editForm,
  editWrite,
  wideSheet = false,
  actions,
  more,
  aside,
  nav,
  node,
}: EntityHeaderProps) {
  const mayWrite = useMayWrite();
  const editable = editForm !== undefined && mayWrite(editWrite);
  const [editing, setEditing] = useState(false);
  const close = () => {
    setEditing(false);
  };
  const facts = recordedFacts(summary);
  // The trail's last entry is this node, whose live short ID is the prop; the
  // rest leads to it. The whole path is said once, here, rather than again in
  // the breadcrumb above the name.
  const ancestors = identifierPath(path.slice(0, -1));
  const pending = identifier === '';
  return (
    <header className={styles['header']}>
      <div className={styles['top']}>
        <span className={styles['tile']} aria-hidden="true">
          <Icon name={icon} size="1.5rem" />
        </span>
        <div className={styles['identity']}>
          <div className={styles['title']}>
            <h1 className={styles['name']}>{name}</h1>
            {node === undefined ? null : (
              <StarToggle
                place={{
                  type: node.type,
                  id: node.id,
                  name,
                  where: path
                    .slice(0, -1)
                    .map((entry) => entry.name)
                    .join(' › '),
                }}
              />
            )}
            {mark === null ? null : <StatusMark mark={mark} as="chip" />}
          </div>
          <div className={styles['line']}>
            <span>{kind}</span>
            {identifier === undefined ? null : (
              <p className={styles['path']} aria-label={t('entity_header.short_id_path')}>
                <code>
                  {ancestors === '' ? null : `${ancestors}/`}
                  {pending ? '[' : null}
                  <span className={styles['identifier']} aria-label={t('entity_header.short_id')}>
                    {pending ? 'ID pending sync' : identifier}
                  </span>
                  {pending ? ']' : null}
                </code>
              </p>
            )}
          </div>
        </div>
        <div className={styles['actions']}>
          {editable ? (
            <button
              className={buttons['secondary']}
              type="button"
              onClick={() => {
                setEditing(true);
              }}
            >
              <Icon name="pencil" />
              {/* On a phone the button reads "Edit" (its name is still the
                  whole "Edit firewall"), so the header's actions keep to one
                  row instead of leaving More or Delete alone on a second. */}
              <span>
                {t('circuits.edit')}{' '}
                <span className={styles['kind-word']}>{midSentence(kind)}</span>
              </span>
            </button>
          ) : null}
          {actions}
          {more === undefined ? null : <MoreActions>{more}</MoreActions>}
        </div>
      </div>
      {nav}
      {facts.length === 0 && aside === undefined ? null : (
        <div
          className={`${surfaces['card'] ?? ''} ${styles['details'] ?? ''} ${
            aside === undefined ? '' : (styles['with-aside'] ?? '')
          }`}
        >
          {facts.length === 0 ? null : <Facts facts={facts} />}
          {aside === undefined ? null : <div className={styles['aside']}>{aside}</div>}
        </div>
      )}
      {editing && editForm !== undefined ? (
        <Sheet
          title={`Edit ${midSentence(kind)}`}
          onClose={close}
          initialFocus="first-field"
          wide={wideSheet}
        >
          {editForm(close)}
        </Sheet>
      ) : null}
    </header>
  );
}
