// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { type ReactNode, useState } from 'react';
import { useLocation } from 'wouter';
import { describeCounts } from '../../shared/history.ts';
import { canDeleteNode } from '../../shared/roles.ts';
import { type CountableType, useCounts, useDeleteNode } from '../api/hooks.ts';
import { useRecycleBinDays } from '../api/recycle-bin.ts';
import { useSession } from '../auth/session.ts';
import { t } from '../i18n/index.ts';
import buttons from '../styles/buttons.module.css';
import confirm from '../styles/confirm.module.css';
import { ConfirmSheet } from './ConfirmSheet.tsx';
import { errorsFromApi } from './form/validation.ts';
import { Icon } from './Icon.tsx';
import type { NodeType } from '../../shared/schemas/common.ts';

type DeletableType = CountableType | 'drops';

interface ConfirmDeleteProps {
  readonly type: DeletableType;
  readonly id: string;
  readonly name: string;
  /** Where to go once the node is gone. */
  readonly afterHref: string;
}

const NODE_TYPE: Readonly<Record<DeletableType, NodeType>> = {
  clients: 'client',
  properties: 'property',
  rooms: 'room',
  racks: 'rack',
  items: 'item',
  drops: 'drop',
};

/** Whether the signed-in user may delete a node of this type (the Worker refuses too). */
export function useCanDelete(type: DeletableType): boolean {
  const session = useSession();
  const role = session.data?.authenticated === true ? session.data.role : undefined;
  return role === undefined || canDeleteNode(role, NODE_TYPE[type]);
}

/**
 * What a delete confirm needs of the mutation behind it: whether it is
 * running, and what it failed with. Structural, like `FormMutation`, so any
 * repository's own delete hook can back the sheet — the id it deletes was
 * fixed when the hook was made, so the confirm passes it nothing.
 */
interface DeleteMutation {
  readonly isPending: boolean;
  readonly isError: boolean;
  readonly error: Error | null;
  mutate(): void;
}

interface DeleteSheetProps {
  /** The thing being deleted, named in the title and in the confirm's own label. */
  readonly name: string;
  readonly remove: DeleteMutation;
  /** Held shut for a reason of the caller's own (a count still loading). */
  readonly disabled?: boolean;
  readonly onClose: () => void;
  /** What goes with it, in the caller's words. */
  readonly children: ReactNode;
}

/**
 * The confirm every "delete this one thing" asks through: the same title, the
 * same "Deleting…" while it runs, and the mutation's own failure shown in the
 * sheet rather than a toast that outlives it. The caller says what will go;
 * the wording of the choice itself is not each page's to invent.
 */
export function DeleteSheet({
  name,
  remove,
  disabled = false,
  onClose,
  children,
}: DeleteSheetProps) {
  return (
    <ConfirmSheet
      title={`Delete ${name}?`}
      groupLabel={`Confirm deleting ${name}`}
      confirmLabel={remove.isPending ? 'Deleting…' : 'Delete'}
      disabled={remove.isPending || disabled}
      error={remove.isError ? errorsFromApi(remove.error)['_form'] : undefined}
      onConfirm={() => {
        remove.mutate();
      }}
      onClose={onClose}
    >
      {children}
    </ConfirmSheet>
  );
}

interface DeleteConfirmProps {
  readonly type: DeletableType;
  readonly id: string;
  readonly name: string;
  /** Called after the node is deleted; the caller navigates or refreshes. */
  readonly onDeleted: () => void;
  readonly onClose: () => void;
}

/** "3 photos will be archived, not deleted." */
function describeArchivedPhotos(photos: number): string {
  return `${photos === 1 ? '1 photo' : `${String(photos)} photos`} will be archived, not deleted.`;
}

/**
 * The confirm sheet: fetches the cascade counts, says what will go with the
 * node (and that its photos are archived rather than lost), and deletes on
 * confirm. Controlled — the caller decides when it is shown and what
 * happens afterwards (a page navigates away; the tree stays).
 */
export function DeleteConfirm({ type, id, name, onDeleted, onClose }: DeleteConfirmProps) {
  const counts = useCounts(type === 'drops' ? 'items' : type, id, type !== 'drops');
  const remove = useDeleteNode(type, id, onDeleted);
  const binDays = useRecycleBinDays();
  const cascade = type === 'drops' ? undefined : counts.data;
  const summary = cascade === undefined ? '' : describeCounts({ ...cascade, photos: 0 });
  const photos = cascade === undefined ? 0 : cascade.photos;
  return (
    <DeleteSheet
      name={name}
      remove={remove}
      disabled={type !== 'drops' && counts.isPending}
      onClose={onClose}
    >
      <p className={confirm['text']}>
        {t('attachments.this_removes')} <strong>{name}</strong>
        {summary === '' ? '' : ` and everything in it (${summary})`}
        {t('confirm_delete.it_stays_in_the_recycle')} {binDays}{' '}
        {t('confirm_delete.days_where_it_can_be')}
      </p>
      {photos === 0 ? null : <p className={confirm['text']}>{describeArchivedPhotos(photos)}</p>}
      {counts.isPending && type !== 'drops' ? (
        <p className={confirm['text']}>{t('confirm_delete.counting_what_would_be_removed')}</p>
      ) : null}
    </DeleteSheet>
  );
}

/**
 * Two-step delete: the button opens the confirm sheet, which says what will
 * go with the node; confirming deletes and navigates away.
 */
export function ConfirmDelete({ type, id, name, afterHref }: ConfirmDeleteProps) {
  const [confirming, setConfirming] = useState(false);
  const [, navigate] = useLocation();
  const canDelete = useCanDelete(type);
  const close = () => {
    setConfirming(false);
  };

  // A user may not delete a client or a property; the Worker refuses too.
  if (!canDelete) {
    return null;
  }

  return (
    <>
      <button
        className={buttons['danger']}
        type="button"
        aria-label={`Delete ${name}`}
        onClick={() => {
          setConfirming(true);
        }}
      >
        <Icon name="trash" />
        <span>{t('confirm_delete.delete')}</span>
      </button>
      {confirming ? (
        <DeleteConfirm
          type={type}
          id={id}
          name={name}
          onDeleted={() => {
            navigate(afterHref, { replace: true });
          }}
          onClose={close}
        />
      ) : null}
    </>
  );
}
