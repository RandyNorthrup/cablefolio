// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { type PointerEvent as ReactPointerEvent, useRef, useState } from 'react';
import { Link } from 'wouter';
import {
  ATTACHMENT_CONTENT_TYPES,
  IMAGE_CONTENT_TYPE_PREFIX,
  PIN_NUDGE,
} from '../../shared/constants.ts';
import {
  type Attachment,
  attachmentFileHref,
  attachmentLabel,
} from '../../shared/schemas/attachment.ts';
import {
  clampFraction,
  isPlanImage,
  type PlanPin,
  type PlanPinNodeType,
  planPinPercent,
} from '../../shared/schemas/plan.ts';
import {
  useAttachmentRevisions,
  useAttachments,
  useUploadAttachment,
  useUploadRevision,
} from '../api/attachments.ts';
import { usePlanPins, useRemovePin, useSavePin } from '../api/plans.ts';
import { useMayWrite } from '../auth/session.ts';
import { type HeldMove, useHeldMove } from '../hooks/use-held-move.ts';
import { t } from '../i18n/index.ts';
import { nodeHref, nodeSegment } from '../navigation.ts';
import { PinCamera } from '../photos/PinCamera.tsx';
import buttons from '../styles/buttons.module.css';
import surfaces from '../styles/surfaces.module.css';
import { UploadSheet } from './Attachments.tsx';
import { SelectField } from './form/fields.tsx';
import { Icon } from './Icon.tsx';
import { NudgePad } from './NudgePad.tsx';
import { PlanEditor } from './PlanEditor.tsx';
import styles from './PlanView.module.css';
import { StatusMessage } from './StatusMessage.tsx';
import type { RoomCapacity } from '../../shared/capacity.ts';
import type { ClientIndex } from '../../shared/connections.ts';
import type { CableDrop } from '../../shared/schemas/cable-drop.ts';
import type { Connection } from '../../shared/schemas/connection.ts';
import type { PinTarget, RoomChoice } from '../../shared/tree.ts';

// A floor plan with the devices on it: the plan image (an attachment of
// kind `plan`, served through the session-only file route) with a marker
// wherever a device, rack, or run was put. Positions are fractions of the
// image, so the same plan reads on a phone column and a desktop panel.
//
// Reading, every marker is a link to its node's page. Under "Edit pins" a
// marker becomes a handle: drag it with a pointer, nudge it with the arrow
// keys or the arrow buttons, or pick a node and tap the plan to place it. A drag
// saves when it is let go and a run of nudges once it stops
// (use-held-move.ts), and leaving the page saves what is still waiting.

/** How far a key press moves a pin, and which way each arrow goes. */
const NUDGES: Readonly<Record<string, { readonly dx: number; readonly dy: number }>> = {
  ArrowLeft: { dx: -PIN_NUDGE, dy: 0 },
  ArrowRight: { dx: PIN_NUDGE, dy: 0 },
  ArrowUp: { dx: 0, dy: -PIN_NUDGE },
  ArrowDown: { dx: 0, dy: PIN_NUDGE },
};

/** Plans are pictures; the picker offers exactly the image types the Worker stores. */
const PLAN_ACCEPT = ATTACHMENT_CONTENT_TYPES.filter((type: string) =>
  type.startsWith(IMAGE_CONTENT_TYPE_PREFIX),
).join(',');

/** Where a keyboard-placed pin lands, having no pointer position of its own: the middle. */
const PLAN_CENTRE: PlanPoint = { x: 0.5, y: 0.5 };

/** One key for a pinned node, so a pin can be found without a compound comparison. */
function targetKey(nodeType: PlanPinNodeType, nodeId: string): string {
  return `${nodeType}:${nodeId}`;
}

/** Where a pointer landed, as fractions of the image; null before the image has a size. */
function fractionAt(element: HTMLElement, clientX: number, clientY: number): PlanPoint | null {
  const rect = element.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) {
    return null;
  }
  return {
    x: clampFraction((clientX - rect.left) / rect.width),
    y: clampFraction((clientY - rect.top) / rect.height),
  };
}

interface PlanPoint {
  readonly x: number;
  readonly y: number;
}

interface PinMarkerProps {
  readonly pin: PlanPin;
  readonly icon: PinTarget['icon'];
  readonly at: PlanPoint;
  readonly editing: boolean;
  readonly selected: boolean;
  readonly onSelect: () => void;
  readonly onDrag: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  readonly onNudge: (dx: number, dy: number) => void;
}

/** One marker: a link to the node while reading, a drag handle while editing. */
function PinMarker({
  pin,
  icon,
  at,
  editing,
  selected,
  onSelect,
  onDrag,
  onNudge,
}: PinMarkerProps) {
  const className = `${styles['pin'] ?? ''} ${selected ? (styles['selected'] ?? '') : ''}`;
  const position = { left: planPinPercent(at.x), top: planPinPercent(at.y) };
  const inside = (
    <>
      <Icon name={icon} />
      <span className={styles['name']}>{pin.name}</span>
    </>
  );
  if (!editing) {
    return (
      <Link
        className={className}
        style={position}
        href={nodeHref(pin.nodeType, pin.nodeId)}
        data-tooltip={pin.name}
        aria-label={`Open ${pin.name}`}
      >
        {inside}
      </Link>
    );
  }
  return (
    <button
      className={className}
      style={position}
      type="button"
      data-tooltip={pin.name}
      aria-label={`Move the pin for ${pin.name}`}
      onPointerDown={onDrag}
      onClick={onSelect}
      onFocus={onSelect}
      onKeyDown={(event) => {
        const nudge = NUDGES[event.key];
        if (nudge !== undefined) {
          event.preventDefault();
          onNudge(nudge.dx, nudge.dy);
        }
      }}
    >
      {inside}
    </button>
  );
}

interface PlanViewProps {
  readonly plan: Attachment;
  /** Everything under the plan's node that a pin may point at. */
  readonly targets: readonly PinTarget[];
}

/** The plan image with its pins, and the controls that place and move them. */
export function PlanView({ plan, targets }: PlanViewProps) {
  const pins = usePlanPins(plan.id);
  const save = useSavePin(plan.id);
  const remove = useRemovePin(plan.id);
  // A field seat reads the pins and opens what they point at; placing, moving,
  // and removing pins is not a capture. Pins are asked by their route's
  // shape, as Edit pins stands before one is chosen.
  const mayWrite = useMayWrite();
  const pinsWrite = mayWrite({
    method: 'PUT',
    path: `/api/attachments/${plan.id}/pins/:nodeType/:nodeId`,
  });
  const sheetRef = useRef<HTMLDivElement>(null);
  const [editing, setEditing] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [placing, setPlacing] = useState('');
  const [dragged, setDragged] = useState<{ key: string; at: PlanPoint } | null>(null);

  const saved = pins.data?.pins ?? [];
  /** Save where a pin has been moved to; it is drawn there from the move on. */
  const saveMove = ({ id, points: [at] }: HeldMove, release: () => void) => {
    const pin = saved.find(({ nodeType, nodeId }) => targetKey(nodeType, nodeId) === id);
    if (pin === undefined || at === undefined) {
      release();
      return;
    }
    save
      .mutateAsync({ nodeType: pin.nodeType, nodeId: pin.nodeId, x: at.x, y: at.y })
      .catch(() => {
        // The write has already said that it failed (`toastFailure`).
      })
      .finally(release);
  };
  const moves = useHeldMove(saveMove);
  const { held } = moves;
  const list = saved.map((pin) =>
    targetKey(pin.nodeType, pin.nodeId) === held?.id ? { ...pin, ...held.points[0] } : pin,
  );
  const pinned = new Set(list.map((pin) => targetKey(pin.nodeType, pin.nodeId)));
  const iconOf = new Map(targets.map((target) => [targetKey(target.type, target.id), target.icon]));
  const unpinned = targets.filter((target) => !pinned.has(targetKey(target.type, target.id)));
  const chosen = unpinned.find((target) => targetKey(target.type, target.id) === placing);
  const selectedPin = list.find((pin) => targetKey(pin.nodeType, pin.nodeId) === selected);

  const nudge = (pin: PlanPin, dx: number, dy: number) => {
    moves.step({
      id: targetKey(pin.nodeType, pin.nodeId),
      points: [{ x: clampFraction(pin.x + dx), y: clampFraction(pin.y + dy) }],
    });
  };

  /**
   * A pointer drag on a pin. The moves are tracked on the window so the
   * pointer may leave the marker (it is smaller than a fingertip), and only
   * a drag that actually moved saves: a plain tap selects the pin and
   * writes nothing.
   */
  const dragPin = (pin: PlanPin) => (event: ReactPointerEvent<HTMLButtonElement>) => {
    const sheet = sheetRef.current;
    if (sheet === null || event.button !== 0) {
      return;
    }
    const key = targetKey(pin.nodeType, pin.nodeId);
    setSelected(key);
    setDragged({ key, at: { x: pin.x, y: pin.y } });
    let landed: PlanPoint | null = null;
    const move = (moved: PointerEvent) => {
      const at = fractionAt(sheet, moved.clientX, moved.clientY);
      if (at !== null) {
        landed = at;
        setDragged({ key, at });
      }
    };
    const end = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      setDragged(null);
      if (landed !== null) {
        moves.drop({ id: key, points: [landed] });
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
  };

  return (
    <div className={styles['plan']}>
      {pinsWrite ? (
        <div className={styles['toolbar']}>
          <button
            className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
            type="button"
            aria-pressed={editing}
            onClick={() => {
              setEditing((was) => !was);
              setSelected(null);
            }}
          >
            <Icon name="pencil" />
            <span>{t('plan_view.edit_pins')}</span>
          </button>
          {editing ? (
            <span className={styles['hint']}>{t('plan_view.tap_the_plan_to_place')}</span>
          ) : null}
        </div>
      ) : null}
      {editing ? (
        <SelectField
          label={t('plan_view.node_to_place')}
          value={placing}
          onChange={setPlacing}
          options={[
            {
              value: '',
              label:
                unpinned.length === 0 ? 'Everything is pinned' : 'Choose a device, rack, or run…',
            },
            ...unpinned.map((target) => ({
              value: targetKey(target.type, target.id),
              label: target.name,
            })),
          ]}
        />
      ) : null}
      {pins.isError ? (
        <StatusMessage tone="error">{t('plan_view.the_pins_on_this_plan')}</StatusMessage>
      ) : null}
      <div ref={sheetRef} className={styles['sheet']}>
        <img
          className={styles['image']}
          src={attachmentFileHref(plan.id)}
          alt={`Floor plan: ${attachmentLabel(plan)}`}
        />
        {editing && chosen !== undefined ? (
          // A real button over the picture, so placing works by tap, by
          // mouse, and from the keyboard: activated by key it has no
          // position of its own and the pin starts in the middle, where the
          // arrow keys take over.
          <button
            className={styles['target']}
            type="button"
            aria-label={`Place ${chosen.name} on the plan`}
            onClick={(event) => {
              const at =
                event.detail === 0
                  ? PLAN_CENTRE
                  : fractionAt(event.currentTarget, event.clientX, event.clientY);
              if (at !== null) {
                save.mutate({ nodeType: chosen.type, nodeId: chosen.id, x: at.x, y: at.y });
                setPlacing('');
                setSelected(targetKey(chosen.type, chosen.id));
              }
            }}
          />
        ) : null}
        {list.map((pin) => {
          const key = targetKey(pin.nodeType, pin.nodeId);
          return (
            <PinMarker
              key={key}
              pin={pin}
              icon={iconOf.get(key) ?? 'map-pin'}
              at={dragged?.key === key ? dragged.at : { x: pin.x, y: pin.y }}
              editing={editing}
              selected={selected === key}
              onSelect={() => {
                setSelected(key);
              }}
              onDrag={dragPin(pin)}
              onNudge={(dx, dy) => {
                nudge(pin, dx, dy);
              }}
            />
          );
        })}
      </div>
      <PlanRevisions plan={plan} />
      {selectedPin === undefined ? null : (
        <div className={styles['caption']}>
          <span>{selectedPin.name}</span>
          {/* Standing in front of the device, file the photo on it rather than walking back through the tree to its page. */}
          <PinCamera
            nodeType={selectedPin.nodeType}
            nodeId={selectedPin.nodeId}
            name={selectedPin.name}
          />
          {editing ? (
            <NudgePad
              label={t('plan_view.move_pin')}
              onMove={(dx, dy) => {
                nudge(selectedPin, dx * PIN_NUDGE, dy * PIN_NUDGE);
              }}
            />
          ) : null}
          {editing ? (
            <button
              className={`${buttons['danger'] ?? ''} ${buttons['small'] ?? ''}`}
              type="button"
              disabled={remove.isPending}
              onClick={() => {
                moves.forget(targetKey(selectedPin.nodeType, selectedPin.nodeId));
                remove.mutate({ nodeType: selectedPin.nodeType, nodeId: selectedPin.nodeId });
                setSelected(null);
              }}
            >
              {t('plan_view.remove_pin')}
            </button>
          ) : null}
        </div>
      )}
    </div>
  );
}

interface PlanRevisionsProps {
  readonly plan: Attachment;
}

/**
 * A plan's revisions. "New revision" uploads the sheet that replaces this one:
 * it becomes the current plan, every pin is carried over to it at the same
 * position, and any floor that traced this sheet follows to the new one. The
 * sheets it replaced stay listed underneath, newest first, and each still opens
 * — a superseded drawing is history, not rubbish.
 */
function PlanRevisions({ plan }: PlanRevisionsProps) {
  const revisions = useAttachmentRevisions(plan.id);
  const upload = useUploadRevision(plan.id);
  // A field seat reads the earlier sheets and files no new one.
  const mayWrite = useMayWrite();
  const revises = mayWrite({ method: 'POST', path: `/api/attachments/${plan.id}/revision` });
  const inputRef = useRef<HTMLInputElement>(null);
  const [picked, setPicked] = useState<File | null>(null);
  const older = revisions.data?.revisions ?? [];

  const clearPick = () => {
    setPicked(null);
    if (inputRef.current !== null) {
      inputRef.current.value = '';
    }
  };

  return (
    <div className={styles['revisions']}>
      {revises || older.length > 0 ? (
        <div className={styles['toolbar']}>
          {revises ? (
            <button
              className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
              type="button"
              disabled={upload.isPending}
              onClick={() => {
                inputRef.current?.click();
              }}
            >
              <Icon name="upload" />
              <span>{upload.isPending ? 'Uploading…' : 'New revision'}</span>
            </button>
          ) : null}
          {older.length === 0 ? null : (
            <span className={styles['hint']}>
              {t('plan_view.revision')} {String(older.length + 1)}{' '}
              {t('plan_view.of_this_plan_the_pins')}
            </span>
          )}
        </div>
      ) : null}
      {revises ? (
        <input
          ref={inputRef}
          className={surfaces['file-input']}
          type="file"
          accept={PLAN_ACCEPT}
          aria-label={t('plan_view.choose_the_new_revision_of')}
          disabled={upload.isPending}
          onChange={(event) => {
            setPicked(event.target.files?.[0] ?? null);
          }}
        />
      ) : null}
      {older.length === 0 ? null : (
        <ul className={styles['revision-list']} aria-label={t('plan_view.earlier_revisions')}>
          {older.map((revision, index) => (
            <li key={revision.id}>
              <a
                className={buttons['ghost']}
                href={attachmentFileHref(revision.id)}
                target="_blank"
                rel="noopener noreferrer"
              >
                <Icon name="image" />
                <span>
                  {t('plan_view.revision')} {String(older.length - index)}:{' '}
                  {attachmentLabel(revision)}
                </span>
              </a>
            </li>
          ))}
        </ul>
      )}
      {picked === null ? null : (
        <UploadSheet
          file={picked}
          initialKind="plan"
          onUpload={(_kind, title) => {
            const file = picked;
            clearPick();
            upload.mutate({ file, title });
          }}
          onCancel={clearPick}
        />
      )}
    </div>
  );
}

interface FloorPlanProps {
  readonly nodeType: 'property' | 'room';
  readonly nodeId: string;
  /** Everything under the node a pin may point at, from the client tree. */
  readonly targets: readonly PinTarget[];
  /** A property's rooms, so a drawn room outline can be linked to the room it draws. */
  readonly rooms?: readonly RoomChoice[];
  /** The client's links, for drawing patch/user lines between pinned devices. */
  readonly connections?: readonly Connection[];
  /** The client's cable runs, for drawing dashed run lines between pinned devices. */
  readonly drops?: readonly CableDrop[];
  /** How full each room is, for the plan's color modes. */
  readonly capacities?: ReadonlyMap<string, RoomCapacity>;
  /** The client index, so a marker or a run line shows the shared card. */
  readonly index?: ClientIndex | undefined;
}

/**
 * The Floor plan section of a node's page. A property draws on the floor-plan
 * editor: floors, scaled drawings, rooms, walls, outlets, and device pins
 * (`PlanEditor`), with the runs and links between pinned devices drawn on it.
 * A room keeps the lighter surface — a plan photo with device pins on it
 * (`RoomPlan`) — the way it always has.
 */
export function FloorPlan({
  nodeType,
  nodeId,
  targets,
  rooms,
  connections,
  drops,
  capacities,
  index,
}: FloorPlanProps) {
  if (nodeType === 'property') {
    return (
      <PlanEditor
        propertyId={nodeId}
        targets={targets}
        rooms={rooms ?? []}
        connections={connections ?? []}
        drops={drops ?? []}
        capacities={capacities ?? new Map()}
        index={index}
      />
    );
  }
  return <RoomPlan nodeType={nodeType} nodeId={nodeId} targets={targets} />;
}

interface RoomPlanProps {
  readonly nodeType: 'property' | 'room';
  readonly nodeId: string;
  readonly targets: readonly PinTarget[];
}

/**
 * A node's plan images (a picker when it has more than one), or an empty state
 * that uploads one through the same sheet the Files section uses, preset to
 * the plan kind, with the device pins drawn on the chosen image.
 */
function RoomPlan({ nodeType, nodeId, targets }: RoomPlanProps) {
  const attachments = useAttachments(nodeType, nodeId);
  const upload = useUploadAttachment(nodeType, nodeId);
  // A plan image is a file, and a field seat files a run's tester files only.
  const mayWrite = useMayWrite();
  const uploads = mayWrite({
    method: 'POST',
    path: `/api/${nodeSegment(nodeType)}/${nodeId}/attachments`,
  });
  const inputRef = useRef<HTMLInputElement>(null);
  const [picked, setPicked] = useState<File | null>(null);
  const [chosenId, setChosenId] = useState('');

  const plans = (attachments.data?.attachments ?? []).filter((entry) => isPlanImage(entry));
  const plan = plans.find((entry) => entry.id === chosenId) ?? plans[0];

  const clearPick = () => {
    setPicked(null);
    if (inputRef.current !== null) {
      inputRef.current.value = '';
    }
  };

  return (
    <div className={styles['plan']}>
      {uploads ? (
        <input
          ref={inputRef}
          className={surfaces['file-input']}
          type="file"
          accept={PLAN_ACCEPT}
          aria-label={t('plan_view.choose_a_plan_image')}
          disabled={upload.isPending}
          onChange={(event) => {
            setPicked(event.target.files?.[0] ?? null);
          }}
        />
      ) : null}
      {attachments.isPending ? (
        <StatusMessage landing>{t('plan_view.loading_the_floor_plan')}</StatusMessage>
      ) : null}
      {attachments.isError ? (
        <StatusMessage tone="error">{t('plan_view.the_floor_plan_could_not')}</StatusMessage>
      ) : null}
      {attachments.data !== undefined && plan === undefined ? (
        <div className={styles['empty']}>
          {uploads ? (
            <>
              <p>{t('plan_view.no_floor_plan_yet_upload')}</p>
              <button
                className={`${buttons['accent'] ?? ''} ${buttons['small'] ?? ''}`}
                type="button"
                disabled={upload.isPending}
                onClick={() => {
                  inputRef.current?.click();
                }}
              >
                <Icon name="plus" />
                <span>{upload.isPending ? 'Uploading…' : 'Add a plan'}</span>
              </button>
            </>
          ) : (
            <p>{t('plan_view.no_floor_plan_yet')}</p>
          )}
        </div>
      ) : null}
      {plans.length > 1 ? (
        <SelectField
          label={t('plan_view.plan')}
          value={plan?.id ?? ''}
          onChange={setChosenId}
          options={plans.map((entry) => ({ value: entry.id, label: attachmentLabel(entry) }))}
        />
      ) : null}
      {plan === undefined ? null : <PlanView plan={plan} targets={targets} />}
      {picked === null ? null : (
        <UploadSheet
          file={picked}
          initialKind="plan"
          onUpload={(kind, title, durationSeconds) => {
            const file = picked;
            clearPick();
            upload.mutate({ file, kind, title, durationSeconds });
          }}
          onCancel={clearPick}
        />
      )}
    </div>
  );
}
