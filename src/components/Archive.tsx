// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { canArchive } from '../../shared/roles.ts';
import { type ArchivableType, useSetArchived } from '../api/archive.ts';
import { useSession } from '../auth/session.ts';
import { t } from '../i18n/index.ts';
import buttons from '../styles/buttons.module.css';
import { ConfirmSheet } from './ConfirmSheet.tsx';
import { errorsFromApi } from './form/validation.ts';
import { Icon } from './Icon.tsx';

// Archiving a client or a property: the manager's action in the entity header,
// behind a confirm that says what archiving does, and the "Show archived"
// toggle every list that leaves archived records out carries on its toolbar.

/** Whether the signed-in account may archive and unarchive (a manager; the Worker refuses too). */
function useCanArchive(): boolean {
  const session = useSession();
  const role = session.data?.authenticated === true ? session.data.role : undefined;
  return role !== undefined && canArchive(role);
}

interface ArchiveActionProps {
  readonly type: ArchivableType;
  readonly id: string;
  readonly name: string;
  readonly archived: boolean;
}

/** "Archive client" or "Unarchive client", for a manager; nothing for anyone else. */
export function ArchiveAction({ type, id, name, archived }: ArchiveActionProps) {
  const allowed = useCanArchive();
  const [confirming, setConfirming] = useState(false);
  const change = useSetArchived(type, id);
  if (!allowed) {
    return null;
  }
  const kind = type;
  const verb = archived ? 'Unarchive' : 'Archive';
  const close = () => {
    setConfirming(false);
    change.reset();
  };
  return (
    <>
      <button
        className={buttons['secondary']}
        type="button"
        onClick={() => {
          setConfirming(true);
        }}
      >
        <Icon name={archived ? 'undo' : 'lock'} />
        <span>
          {verb} {kind}
        </span>
      </button>
      {confirming ? (
        <ConfirmSheet
          title={`${verb} ${name}?`}
          confirmLabel={change.isPending ? `${verb.slice(0, -1)}ing…` : verb}
          confirmClassName={buttons['primary']}
          disabled={change.isPending}
          error={change.isError ? errorsFromApi(change.error)['_form'] : undefined}
          onConfirm={() => {
            change.mutate(!archived, { onSuccess: close });
          }}
          onClose={close}
        >
          <p>
            {archived
              ? `${name} comes back into the lists, the Needs attention counts, and Resources, and can be changed again.`
              : `${name} leaves the lists, the Needs attention counts, and Resources, and nothing in it can be changed until it is unarchived. Search, the export, and its reports still have it. Nothing is deleted.`}
          </p>
        </ConfirmSheet>
      ) : null}
    </>
  );
}

interface ShowArchivedProps {
  readonly pressed: boolean;
  readonly onChange: (pressed: boolean) => void;
}

/**
 * The toolbar toggle that brings archived records back into a list. It is drawn
 * as the toolbar's other buttons are — outlined, a 1rem glyph — and its glyph
 * says what it does, show, where the lock it wore read as a security setting
 * borderless beside the outlined Columns button.
 */
export function ShowArchived({ pressed, onChange }: ShowArchivedProps) {
  return (
    <button
      className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
      type="button"
      aria-pressed={pressed}
      onClick={() => {
        onChange(!pressed);
      }}
    >
      <Icon name="eye" size="1rem" />
      <span>{t('archive.show_archived')}</span>
    </button>
  );
}
