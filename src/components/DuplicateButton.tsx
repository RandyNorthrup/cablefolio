// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useLocation } from 'wouter';
import { type DuplicableType, useDuplicateNode } from '../api/hooks.ts';
import { useMayWrite } from '../auth/session.ts';
import { nodeHref } from '../navigation.ts';
import buttons from '../styles/buttons.module.css';
import { Icon } from './Icon.tsx';
import type { NodeType } from '../../shared/schemas/common.ts';

interface DuplicateButtonProps {
  readonly type: DuplicableType;
  readonly id: string;
  readonly name: string;
  /** Rendered as an item of a row menu rather than a page button. */
  readonly menuItem?: boolean;
}

const NODE_TYPE: Readonly<Record<DuplicableType, NodeType>> = {
  rooms: 'room',
  racks: 'rack',
  items: 'item',
};

/**
 * Copies the node (with what it holds, minus photos and links) and opens the
 * copy; nothing for an account that may not (a field seat).
 */
export function DuplicateButton({ type, id, name, menuItem = false }: DuplicateButtonProps) {
  const [, navigate] = useLocation();
  const duplicate = useDuplicateNode(type, id);
  const mayWrite = useMayWrite();
  if (!mayWrite({ method: 'POST', path: `/api/${type}/${id}/duplicate` })) {
    return null;
  }
  return (
    <button
      className={buttons['secondary']}
      type="button"
      role={menuItem ? 'menuitem' : undefined}
      aria-label={`Duplicate ${name}`}
      disabled={duplicate.isPending}
      onClick={() => {
        duplicate.mutate(undefined, {
          onSuccess: (copyId) => {
            navigate(nodeHref(NODE_TYPE[type], copyId));
          },
        });
      }}
    >
      <Icon name="copy" />
      <span>{duplicate.isPending ? 'Copying…' : 'Duplicate'}</span>
    </button>
  );
}
