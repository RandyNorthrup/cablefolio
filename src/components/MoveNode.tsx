// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { useClients, useMapProperties } from '../api/hooks.ts';
import { describeApiFailure } from '../api/http.ts';
import { movePath, useMoveNode, useMovePreview } from '../api/moves.ts';
import { useMayWrite } from '../auth/session.ts';
import { t } from '../i18n/index.ts';
import buttons from '../styles/buttons.module.css';
import { type MoveDestination, MoveSubtreeForm } from './forms/MoveSubtreeForm.tsx';
import { Icon } from './Icon.tsx';
import { Sheet } from './Sheet.tsx';
import type { MoveKind } from '../../shared/schemas/move.ts';

// The "Move" action of a room and of a property: a button that opens the move
// sheet, which reads the possible destinations only once it is open, previews
// the chosen one, and moves.

interface MoveNodeProps {
  readonly kind: MoveKind;
  readonly id: string;
  readonly name: string;
  /** The parent it is under now, which the destination list leaves out. */
  readonly parentId: string;
}

const TITLE: Readonly<Record<MoveKind, string>> = { room: 'Move room', property: 'Move property' };

/** The other properties, named with their client, for a room; undefined until known. */
function useRoomDestinations(propertyId: string): MoveDestination[] | undefined {
  const properties = useMapProperties();
  return properties.data?.properties
    .filter((property) => property.id !== propertyId)
    .map((property) => ({ id: property.id, label: `${property.name} · ${property.clientName}` }));
}

/** The other clients, for a property; undefined until known. */
function useClientDestinations(clientId: string): MoveDestination[] | undefined {
  const clients = useClients();
  return clients.data?.clients
    .filter((client) => client.id !== clientId)
    .map((client) => ({ id: client.id, label: client.name }));
}

interface MoveBodyProps extends MoveNodeProps {
  readonly destinations: MoveDestination[] | undefined;
  readonly onClose: () => void;
}

/** The sheet's inside: the destinations once known, the preview of the chosen one, the move. */
function MoveBody({ kind, id, destinations, onClose }: MoveBodyProps) {
  const [targetId, setTargetId] = useState<string | null>(null);
  const preview = useMovePreview(kind, id, targetId);
  const mutation = useMoveNode(kind, id);
  if (destinations === undefined) {
    return <p>{t('move_node.loading_destinations')}</p>;
  }
  return (
    <MoveSubtreeForm
      kind={kind}
      destinations={destinations}
      targetId={targetId}
      onTargetChange={setTargetId}
      summary={preview.data?.summary}
      previewPending={preview.isFetching}
      previewError={preview.error === null ? null : describeApiFailure(preview.error)}
      mutation={mutation}
      onSaved={onClose}
      onCancel={onClose}
    />
  );
}

function RoomMoveBody(props: Omit<MoveBodyProps, 'destinations'>) {
  return <MoveBody {...props} destinations={useRoomDestinations(props.parentId)} />;
}

function PropertyMoveBody(props: Omit<MoveBodyProps, 'destinations'>) {
  return <MoveBody {...props} destinations={useClientDestinations(props.parentId)} />;
}

/** The page button that opens the move sheet; none for a field seat, which moves nothing. */
export function MoveNodeButton(props: MoveNodeProps) {
  const [open, setOpen] = useState(false);
  const mayWrite = useMayWrite();
  const close = () => {
    setOpen(false);
  };
  if (!mayWrite({ method: 'POST', path: movePath(props.kind, props.id) })) {
    return null;
  }
  return (
    <>
      <button
        className={buttons['secondary']}
        type="button"
        aria-label={`Move ${props.name}`}
        onClick={() => {
          setOpen(true);
        }}
      >
        <Icon name="move" />
        <span>{t('move_node.move')}</span>
      </button>
      {open ? (
        <Sheet
          title={`${TITLE[props.kind]}: ${props.name}`}
          onClose={close}
          initialFocus="first-field"
        >
          {props.kind === 'room' ? (
            <RoomMoveBody {...props} onClose={close} />
          ) : (
            <PropertyMoveBody {...props} onClose={close} />
          )}
        </Sheet>
      ) : null}
    </>
  );
}
