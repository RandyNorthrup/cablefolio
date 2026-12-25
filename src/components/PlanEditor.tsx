// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'wouter';
import {
  type CapacityBand,
  capacityBand,
  countBand,
  type RoomCapacity,
} from '../../shared/capacity.ts';
import {
  CAMERA_FOV_ANGLE_PRESETS,
  CAMERA_FOV_HEADING_MAX,
  CAMERA_FOV_MAX_ANGLE,
  CAMERA_FOV_MIN_ANGLE,
  CAMERA_FOV_MIN_RANGE,
  PLAN_CORNER_STEP_UNITS,
  PLAN_UNITS_WIDE,
} from '../../shared/constants.ts';
import {
  calibrateScale,
  enclosingRooms,
  formatLength,
  type PlanPoint,
  type PlanScale,
  type ScaleUnit,
} from '../../shared/plan-geometry.ts';
import { chainFrom, type PlanLegendRow, planConnectionLines } from '../../shared/plan-lines.ts';
import { attachmentLabel } from '../../shared/schemas/attachment.ts';
import {
  cameraFovSchema,
  type CameraFovValue,
  DEFAULT_CAMERA_FOV,
  type Floor,
  type FloorAlignment,
  isCameraShape,
  isMarkupKind,
  PLAN_SCALE_UNITS,
  type PlanShape,
  type PlanShapeInput,
  type PlanShapeNodeType,
} from '../../shared/schemas/plan-floor.ts';
import { isPlanImage, isPlanPdf } from '../../shared/schemas/plan.ts';
import { CAPACITY_LEGEND_MARKS } from '../../shared/status-marks.ts';
import { useAttachments, useUploadAttachment } from '../api/attachments.ts';
import { useChecklist, useChecklists } from '../api/checklists.ts';
import {
  useCreateFloor,
  useCreateShape,
  useDeleteFloor,
  useDeleteShape,
  useFloors,
  useReorderFloors,
  useShapes,
  useUpdateFloor,
  useUpdateShape,
} from '../api/plan-floors.ts';
import { useMayWrite } from '../auth/session.ts';
import { DESKTOP_WIDTH_QUERY, PLAN_NUDGE_RATIO, PLAN_SAVE_DELAY_MS } from '../constants.ts';
import { useDelayedSave } from '../hooks/use-delayed-save.ts';
import { useEditorPanels } from '../hooks/use-editor-panels.ts';
import { type HeldMove, useHeldMove } from '../hooks/use-held-move.ts';
import { useMediaQuery } from '../hooks/use-media-query.ts';
import { t } from '../i18n/index.ts';
import { nodeHref } from '../navigation.ts';
import { PinCamera } from '../photos/PinCamera.tsx';
import buttons from '../styles/buttons.module.css';
import surfaces from '../styles/surfaces.module.css';
import { UploadSheet } from './Attachments.tsx';
import { EditorFrame, type EditorPanels, PanelsToggle } from './EditorFrame.tsx';
import { FloorSwitcher } from './FloorSwitcher.tsx';
import { SelectField, TextField } from './form/fields.tsx';
import { Icon } from './Icon.tsx';
import { NudgePad } from './NudgePad.tsx';
import {
  defaultShapePoints,
  hasCorners,
  linkTypesFor,
  movePlanCorner,
  nudgePlanPoints,
  placeableDeviceOptions,
  toolById,
  type ToolId,
} from './plan-tools.ts';
import canvasStyles from './PlanCanvas.module.css';
import { lineInk, PlanCanvas } from './PlanCanvas.tsx';
import styles from './PlanEditor.module.css';
import { PlanPalette } from './PlanPalette.tsx';
import { Sheet } from './Sheet.tsx';
import { StatusLegend } from './StatusMark.tsx';
import { StatusMessage } from './StatusMessage.tsx';
import { useToast } from './Toast.tsx';
import type { ClientIndex } from '../../shared/connections.ts';
import type { ItemType } from '../../shared/item-types.ts';
import type { CableDrop } from '../../shared/schemas/cable-drop.ts';
import type { Connection } from '../../shared/schemas/connection.ts';
import type { PinTarget, RoomChoice } from '../../shared/tree.ts';

// The floor-plan editor: the floors of a property (a switcher to add, order,
// and choose between them) and, for the chosen floor, the drawing board. The
// board holds the drawing session — the tool, the selected shape, the device a
// marker will link to, and a pending scale measurement — and turns each
// finished shape into a write. It remounts per floor (keyed by the floor id),
// so its session resets cleanly when the technician moves to another story.
// The single-image PlanView (a plan photo with device pins) still hangs
// beneath every room's page; this is what a property's own floors are drawn on.

// Lazy-loaded so pdfjs-dist stays out of the main bundle until a technician
// picks a PDF sheet.
const PdfSheetPicker = lazy(async () => {
  const module = await import('./PdfSheetPicker.tsx');
  return { default: module.PdfSheetPicker };
});

interface PlanEditorProps {
  readonly propertyId: string;
  /** Everything under the property a marker can link to (devices, racks, runs). */
  readonly targets: readonly PinTarget[];
  /** The property's rooms, for linking a drawn outline to the room it draws. */
  readonly rooms: readonly RoomChoice[];
  /** The client's links, for drawing patch/user lines between pinned devices. */
  readonly connections?: readonly Connection[];
  /** The client's cable runs, for drawing dashed run lines between pinned devices. */
  readonly drops?: readonly CableDrop[];
  /** How full each room of the property is, for the color modes. */
  readonly capacities?: ReadonlyMap<string, RoomCapacity>;
  /** The client index, so a marker or a run line shows the shared card. */
  readonly index?: ClientIndex | undefined;
}

export function PlanEditor({
  propertyId,
  targets,
  rooms,
  connections = [],
  drops = [],
  capacities = new Map<string, RoomCapacity>(),
  index,
}: PlanEditorProps) {
  const floorsQuery = useFloors(propertyId);
  const createFloor = useCreateFloor(propertyId);
  const reorder = useReorderFloors(propertyId);
  const removeFloor = useDeleteFloor();
  // A field seat reads the floors and photographs from them; adding, ordering,
  // and removing floors is not a capture.
  const mayWrite = useMayWrite();
  const addsFloor = mayWrite({ method: 'POST', path: `/api/properties/${propertyId}/floors` });
  const ordersFloors = mayWrite({
    method: 'PUT',
    path: `/api/properties/${propertyId}/floors/order`,
  });
  const removesFloor = mayWrite({ method: 'DELETE', path: '/api/floors/:id' });
  const [selectedFloorId, setSelectedFloorId] = useState('');

  const floors = floorsQuery.data?.floors ?? [];
  // The chosen floor, falling back to the first when none is chosen yet or the
  // chosen one has since gone, so the board always draws a floor that exists.
  const floor = floors.find((entry) => entry.id === selectedFloorId) ?? floors[0];
  // The board's side panels are hidden and shown from the floor switcher's row:
  // the switcher outlives each floor's board, which remounts per floor, so the
  // state lives here and the board's frame is handed it.
  const wide = useMediaQuery(DESKTOP_WIDTH_QUERY);
  const panelsToggled = wide && floor !== undefined;
  const panels = useEditorPanels(panelsToggled);

  if (floorsQuery.isError) {
    return <StatusMessage tone="error">{t('plan_editor.the_floors_could_not_be')}</StatusMessage>;
  }

  const busy = createFloor.isPending || reorder.isPending || removeFloor.isPending;

  const moveFloor = (id: string, direction: -1 | 1) => {
    const order = floors.map((entry) => entry.id);
    const from = order.indexOf(id);
    const to = from + direction;
    if (from === -1 || to < 0 || to >= order.length) {
      return;
    }
    const [moved] = order.splice(from, 1);
    if (moved !== undefined) {
      order.splice(to, 0, moved);
    }
    reorder.mutate({ ids: order });
  };

  return (
    <div className={styles['editor']}>
      {/* With no floor and no way to add one, there is no strip to show. */}
      {floor === undefined && !addsFloor ? null : (
        <div className={styles['toolbar']}>
          <FloorSwitcher
            floors={floors}
            selectedId={floor?.id ?? ''}
            onSelect={setSelectedFloorId}
            onAdd={
              addsFloor
                ? (kind) => {
                    createFloor.mutate(
                      { kind },
                      {
                        onSuccess: ({ floor: added }) => {
                          setSelectedFloorId(added.id);
                        },
                      },
                    );
                  }
                : undefined
            }
            onMove={ordersFloors ? moveFloor : undefined}
            onRemove={
              removesFloor
                ? (id) => {
                    removeFloor.mutate({ floorId: id });
                  }
                : undefined
            }
            busy={busy}
          />
          {panelsToggled ? <PanelsToggle panels={panels} /> : null}
        </div>
      )}
      {floor === undefined ? (
        <div className={surfaces['empty']}>
          <Icon name="layers" size="1.5rem" />
          <p>
            {addsFloor
              ? 'No floors yet — add one to draw its rooms, walls, and devices.'
              : 'No floors drawn yet.'}
          </p>
        </div>
      ) : (
        <FloorBoard
          key={floor.id}
          floor={floor}
          targets={targets}
          rooms={rooms}
          connections={connections}
          drops={drops}
          capacities={capacities}
          index={index}
          panels={panels}
        />
      )}
    </div>
  );
}

/** What the typed words on each markup are called in the inspector. */
const MARKUP_LABELS: Readonly<Record<string, string>> = {
  note: 'Note',
  line: 'What the line marks',
  arrow: 'What the arrow points at',
  cloud: 'What changed',
};

/** The word that describes what the active tool does, shown as a hint. */
const TOOL_HINTS: Readonly<Record<ToolId, string>> = {
  select: 'Tap a shape to select it; drag it to move it, or a corner to reshape it.',
  room: 'Tap each corner, then Finish to close the room. Corners snap square.',
  wall: 'Tap along the wall, then Finish. Ends snap to other walls.',
  outlet: 'Tap to place a wall outlet.',
  camera: 'Tap to place a camera.',
  ap: 'Tap to place an access point.',
  device: 'Choose a device to link, or a type to add, then tap the plan to place it.',
  punch: 'Tap where the work is; then write the task or the fault in its panel.',
  note: 'Tap to drop a note, then type it in its panel.',
  line: 'Tap along the line, then Finish. Nothing is linked: it is a markup.',
  arrow: 'Tap the tail, then the point it aims at, then Finish.',
  cloud: 'Tap round what changed, then Finish to close the cloud.',
  scale: 'Tap the two ends of a known distance.',
  align: 'Tap two places you know the coordinates of, then type them in below.',
};

interface FloorBoardProps {
  readonly floor: Floor;
  readonly targets: readonly PinTarget[];
  readonly rooms: readonly RoomChoice[];
  readonly connections: readonly Connection[];
  readonly drops: readonly CableDrop[];
  readonly capacities: ReadonlyMap<string, RoomCapacity>;
  /** The client index, so a marker or a run line shows the shared card. */
  readonly index: ClientIndex | undefined;
  /** The side panels' state, toggled from the floor switcher's row. */
  readonly panels: EditorPanels;
}

/** What a plan's rooms can be colored by, and what each is called. */
const COLOUR_MODES = [
  { value: 'none', label: 'No coloring' },
  { value: 'devices', label: 'Devices in the room' },
  { value: 'ports', label: 'Ports in use' },
] as const;
type ColourMode = (typeof COLOUR_MODES)[number]['value'];

/**
 * The band each room outline reads at under the chosen color mode. Device
 * counts have no ceiling of their own, so they are read against the busiest
 * room on the property; ports are read against the ports the room's devices
 * declare. A room the measure says nothing about gets no entry, so it draws
 * exactly as it always did rather than in a color that means "zero".
 */
function capacityBands(
  capacities: ReadonlyMap<string, RoomCapacity>,
  mode: ColourMode,
): Map<string, CapacityBand> {
  const bands = new Map<string, CapacityBand>();
  if (mode === 'none') {
    return bands;
  }
  const busiest = Math.max(0, ...[...capacities.values()].map((room) => room.devices));
  for (const room of capacities.values()) {
    const band =
      mode === 'devices'
        ? countBand(room.devices, busiest)
        : capacityBand(room.portsUsed, room.portsTotal);
    if (band !== 'unknown') {
      bands.set(room.roomId, band);
    }
  }
  return bands;
}

/** The overlap question: which rooms enclose the marker, and where the answer goes. */
interface RoomPrompt {
  readonly candidates: readonly string[];
  readonly send: (roomId: string) => void;
  /** Closed without an answer: nothing is saved, and a moved marker goes back. */
  readonly cancel: () => void;
}

function devices(count: number): string {
  return count === 1 ? '1 device' : `${String(count)} devices`;
}

/** What a redrawn outline did to the devices under it, for the toast. */
function rehomedNotice(rehomed: number, held: number): string {
  const moved =
    rehomed === 0
      ? ''
      : `${devices(rehomed)} moved to the room${rehomed === 1 ? ' its marker now sits in' : 's their markers now sit in'}`;
  const kept =
    held === 0
      ? ''
      : `${devices(held)} kept ${held === 1 ? 'its' : 'their'} room: the short ID is already used where the marker sits`;
  return [moved, kept].filter((part) => part !== '').join('; ');
}

/** The board for one floor: its palette, canvas, inspector, scale, and underlay. */
function FloorBoard({
  floor,
  targets,
  rooms,
  connections,
  drops,
  capacities,
  index,
  panels,
}: FloorBoardProps) {
  const shapesQuery = useShapes(floor.id);
  const createShape = useCreateShape(floor.id);
  const updateShape = useUpdateShape(floor.id);
  const deleteShape = useDeleteShape();
  const updateFloor = useUpdateFloor(floor.id);
  const attachments = useAttachments('property', floor.propertyId);
  const uploadUnderlay = useUploadAttachment('property', floor.propertyId);
  // A field seat reads the drawing, follows a marker's links, and photographs
  // from it; drawing, moving, relabeling, and the floor's own settings are not
  // captures. A shape's routes are asked by their shape, as the tools stand
  // before one is chosen.
  const mayWrite = useMayWrite();
  const draws = mayWrite({ method: 'POST', path: `/api/floors/${floor.id}/shapes` });
  const changesShapes = mayWrite({ method: 'PATCH', path: '/api/shapes/:id' });
  const setsFloor = mayWrite({ method: 'PATCH', path: `/api/floors/${floor.id}` });
  const inputRef = useRef<HTMLInputElement>(null);

  const [activeTool, setActiveTool] = useState<ToolId>('select');
  const [selectedShapeId, setSelectedShapeId] = useState<string | null>(null);
  const [deviceLink, setDeviceLink] = useState('');
  const [deviceCreateType, setDeviceCreateType] = useState<ItemType | ''>('');
  const [measured, setMeasured] = useState<number | null>(null);
  /** The two plan points tapped for the map alignment, waiting for their coordinates. */
  const [aligning, setAligning] = useState<readonly [PlanPoint, PlanPoint] | null>(null);
  const [picked, setPicked] = useState<File | null>(null);
  const [pdfPickerOpen, setPdfPickerOpen] = useState(false);
  const [roomChoice, setRoomChoice] = useState<RoomPrompt | null>(null);
  /** Which measure the room outlines are colored by; none by default. */
  const [colourMode, setColourMode] = useState<ColourMode>('none');
  /** The corner the inspector moves, of the shape it was picked on. */
  const [pickedCorner, setPickedCorner] = useState({ shapeId: '', index: 0 });
  const { notify } = useToast();
  const savedShapes = useMemo(() => shapesQuery.data?.shapes ?? [], [shapesQuery.data]);

  /** Whether this floor is still on screen: a move may be saved just after it is left. */
  const onScreen = useRef(true);
  useEffect(() => {
    onScreen.current = true;
    return () => {
      onScreen.current = false;
    };
  }, []);

  // Overlapping room outlines: a marker landing where more than one encloses it
  // asks which room its device files in; the answer travels as `roomId`.
  // Anywhere else the write goes as it is, and so does one saved after the floor
  // was left, when nobody is there to ask: the server files it in the topmost
  // room, and the toast says that the device moved.
  const withRoomChoice = (
    point: PlanPoint | undefined,
    excludeId: string | null,
    send: (roomId?: string) => void,
    cancel?: () => void,
  ) => {
    const candidates = point === undefined ? [] : enclosingRooms(point, savedShapes, excludeId);
    if (candidates.length > 1 && onScreen.current) {
      setRoomChoice({
        candidates,
        send: (roomId) => {
          setRoomChoice(null);
          send(roomId);
        },
        cancel: () => {
          setRoomChoice(null);
          cancel?.();
        },
      });
    } else {
      send();
    }
  };

  /** Save where a shape has been moved to; it is drawn there from the move on. */
  const saveMove = ({ id, points }: HeldMove, release: () => void) => {
    const send = (roomId?: string) => {
      // As a promise: `mutate` drops an earlier write's callbacks when another
      // follows it, and a move that failed must still go back.
      void updateShape
        .mutateAsync({
          id,
          patch: roomId === undefined ? { points: [...points] } : { points: [...points], roomId },
        })
        .then(({ rehomed, held: kept }) => {
          if (rehomed > 0 || kept > 0) {
            notify(rehomedNotice(rehomed, kept));
          }
        })
        .catch(() => {
          // The write has already said that it failed (`toastFailure`).
        })
        .finally(release);
    };
    if (savedShapes.find((shape) => shape.id === id)?.kind === 'marker') {
      withRoomChoice(points[0], id, send, release);
    } else {
      send();
    }
  };

  const moves = useHeldMove(saveMove);
  const { held } = moves;
  const shapes = useMemo(
    () =>
      savedShapes.map((shape) =>
        shape.id === held?.id ? { ...shape, points: [...held.points] } : shape,
      ),
    [savedShapes, held],
  );
  /** Shapes erased here: words typed on one just before are not sent after it. */
  const erased = useRef(new Set<string>());
  const erase = (id: string) => {
    erased.current.add(id);
    moves.forget(id);
    deleteShape.mutateAsync({ id }).catch(() => {
      // It is still there, and the write has already said that it failed.
      erased.current.delete(id);
    });
  };
  const selected = shapes.find((shape) => shape.id === selectedShapeId) ?? null;
  const corner =
    selected?.id === pickedCorner.shapeId
      ? Math.min(pickedCorner.index, selected.points.length - 1)
      : 0;
  const planImages = (attachments.data?.attachments ?? []).filter((entry) => isPlanImage(entry));
  const planPdfs = (attachments.data?.attachments ?? []).filter((entry) => isPlanPdf(entry));
  // A device marker either links an existing device or creates a new one of the
  // chosen type on drop; the two pickers are mutually exclusive.
  const activeLink =
    activeTool === 'device' && deviceCreateType === '' ? parseLink(deviceLink) : null;
  const createType = activeTool === 'device' && deviceCreateType !== '' ? deviceCreateType : null;

  // D5: the run and link lines derived from the model, and the chain of the
  // selected marker's device highlighted over them.
  const { lines, legend } = useMemo(
    () => planConnectionLines(shapes, connections, drops),
    [shapes, connections, drops],
  );
  const tracedLineIds = useMemo(
    () =>
      selected?.kind === 'marker' && selected.nodeType === 'item' && selected.nodeId !== null
        ? chainFrom(lines, selected.nodeId)
        : new Set<string>(),
    [lines, selected],
  );

  const commit = (input: PlanShapeInput) => {
    const send = (roomId?: string) => {
      createShape.mutate(roomId === undefined ? input : { ...input, roomId }, {
        onSuccess: ({ shape }) => {
          setSelectedShapeId(shape.id);
        },
      });
    };
    if (input.kind === 'marker') {
      withRoomChoice(input.points[0], null, send);
    } else {
      send();
    }
  };

  const pickCorner = (index: number) => {
    setPickedCorner({ shapeId: selectedShapeId ?? '', index });
  };

  const pickUnderlay = () => {
    setPicked(null);
    if (inputRef.current !== null) {
      inputRef.current.value = '';
    }
  };

  const chosenTool = toolById(activeTool);
  const deviceChoiceMissing =
    chosenTool.kind === 'marker' &&
    chosenTool.marker === 'device' &&
    activeLink === null &&
    createType === null;

  const placeAtCenter = () => {
    if (chosenTool.kind === null || deviceChoiceMissing) {
      return;
    }
    const points = defaultShapePoints(chosenTool.kind, floor.width, floor.height);
    if (chosenTool.kind === 'marker') {
      commit({
        kind: 'marker',
        points,
        markerKind: chosenTool.marker,
        ...activeLink,
        ...(activeLink === null && createType !== null ? { createType } : {}),
      });
      return;
    }
    if (chosenTool.kind === 'note') {
      commit({ kind: 'note', points, label: 'Note' });
      return;
    }
    commit({ kind: chosenTool.kind, points });
  };

  const palette = (
    <div className={styles['tools']}>
      <PlanPalette
        activeTool={activeTool}
        onPick={(tool) => {
          setActiveTool(tool);
          setSelectedShapeId(null);
          setMeasured(null);
          setAligning(null);
        }}
        onUndo={() => {
          const last = shapes.at(-1);
          if (last !== undefined) {
            erase(last.id);
          }
        }}
        canUndo={shapes.length > 0}
      />
      <p className={styles['hint']}>{TOOL_HINTS[activeTool]}</p>
      {activeTool === 'device' ? (
        <div className={styles['device-picks']}>
          <SelectField
            label={t('plan_editor.device_to_place')}
            value={deviceLink}
            onChange={(value) => {
              setDeviceLink(value);
              if (value !== '') {
                setDeviceCreateType('');
              }
            }}
            options={[
              { value: '', label: 'Choose a device…' },
              ...targets
                .filter((target) => linkTypesFor('device').includes(target.type))
                .map((target) => ({
                  value: `${target.type}:${target.id}`,
                  label: target.name,
                })),
            ]}
          />
          <SelectField
            label={t('plan_editor.or_add_a_new_device')}
            value={deviceCreateType}
            onChange={(value) => {
              setDeviceCreateType(value as ItemType | '');
              if (value !== '') {
                setDeviceLink('');
              }
            }}
            options={[
              { value: '', label: 'Choose a type…' },
              ...placeableDeviceOptions().map((option) => ({
                value: option.value,
                label: option.label,
              })),
            ]}
          />
        </div>
      ) : null}
      {chosenTool.kind === null ? null : (
        <button
          type="button"
          className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
          disabled={deviceChoiceMissing}
          onClick={placeAtCenter}
        >
          {t('a11y.place_at_center')}
        </button>
      )}
    </div>
  );
  const canvas = (
    <>
      {shapesQuery.isError ? (
        <StatusMessage tone="error">{t('plan_editor.the_shapes_on_this_floor')}</StatusMessage>
      ) : null}
      <PlanCanvas
        floor={floor}
        shapes={shapes}
        activeTool={activeTool}
        selectedId={selectedShapeId}
        activeLink={activeLink}
        createType={createType}
        lines={lines}
        tracedLineIds={tracedLineIds}
        bands={capacityBands(capacities, colourMode)}
        index={index}
        connections={connections}
        onSelect={setSelectedShapeId}
        onCommit={commit}
        corner={corner}
        onPickCorner={pickCorner}
        onMoveShape={
          changesShapes
            ? (id, points) => {
                moves.drop({ id, points });
              }
            : undefined
        }
        onStepShape={(id, points) => {
          moves.step({ id, points });
        }}
        onMeasure={setMeasured}
        onAlign={(a, b) => {
          setAligning([a, b]);
        }}
      />
    </>
  );
  const inspector =
    selected === null ? undefined : (
      <ShapeInspector
        // Another shape's words and lists start afresh.
        key={selected.id}
        shape={selected}
        changes={changesShapes}
        targets={targets}
        rooms={rooms}
        propertyId={floor.propertyId}
        scale={floor.scale}
        shapes={shapes}
        onRetie={(shape, checklistItemId) => {
          updateShape.mutate({ id: shape.id, patch: { checklistItemId } });
        }}
        onSetFov={(shape, fov) => {
          updateShape.mutate({ id: shape.id, patch: { fov } });
        }}
        onRelink={(shape, value) => {
          const link = parseLink(value);
          updateShape.mutate({
            id: shape.id,
            patch: link ?? { nodeType: null, nodeId: null },
          });
        }}
        onRelabel={(shape, label) => {
          if (!erased.current.has(shape.id)) {
            updateShape.mutate({ id: shape.id, patch: { label } });
          }
        }}
        onMove={(dx, dy) => {
          moves.step({
            id: selected.id,
            points: nudgePlanPoints(
              selected.points,
              dx * floor.width * PLAN_NUDGE_RATIO,
              dy * floor.height * PLAN_NUDGE_RATIO,
              floor.width,
              floor.height,
            ),
          });
        }}
        corner={corner}
        onPickCorner={pickCorner}
        onMoveCorner={(dx, dy) => {
          const from = selected.points[corner];
          if (from !== undefined) {
            moves.step({
              id: selected.id,
              points: movePlanCorner(
                selected.points,
                corner,
                {
                  x: from.x + dx * PLAN_CORNER_STEP_UNITS,
                  y: from.y + dy * PLAN_CORNER_STEP_UNITS,
                },
                floor.width,
                floor.height,
              ),
            });
          }
        }}
        onRemove={() => {
          erase(selected.id);
          setSelectedShapeId(null);
        }}
      />
    );

  return (
    <div className={styles['board']}>
      <EditorFrame
        label={t('plan_editor.floor_plan_editor')}
        // The section this sits in is called "Floor plan" too, and two
        // landmarks may not share a name; the rack names its drawing the
        // same way ("Rack drawing").
        canvasLabel="Floor plan drawing"
        paletteLabel="Drawing tools"
        inspectorLabel="Selected shape"
        panelLabel="Plan settings"
        palette={draws ? palette : undefined}
        canvas={canvas}
        inspector={inspector}
        panels={panels}
        panel={
          // The plan's settings as one row of fields, each its own width rather
          // than the screen's, with the keys on a line beneath.
          <div className={styles['settings']}>
            <div className={styles['setting']}>
              <SelectField
                label={t('plan_editor.color_rooms_by')}
                value={colourMode}
                onChange={(value) => {
                  setColourMode(value as ColourMode);
                }}
                options={COLOUR_MODES.map((mode) => ({ value: mode.value, label: mode.label }))}
              />
            </div>
            {setsFloor ? (
              <div className={`${styles['setting'] ?? ''} ${styles['underlay'] ?? ''}`}>
                <SelectField
                  label={t('plan_editor.underlay_image')}
                  value={floor.underlayAttachmentId ?? ''}
                  onChange={(id) => {
                    updateFloor.mutate({ underlayAttachmentId: id === '' ? null : id });
                  }}
                  options={[
                    { value: '', label: 'No image' },
                    ...planImages.map((image) => ({
                      value: image.id,
                      label: attachmentLabel(image),
                    })),
                  ]}
                />
                <div className={styles['underlay-actions']}>
                  <button
                    type="button"
                    className={buttons['secondary']}
                    onClick={() => {
                      inputRef.current?.click();
                    }}
                  >
                    <Icon name="upload" />
                    <span>{t('plan_editor.upload_image')}</span>
                  </button>
                  <button
                    type="button"
                    className={buttons['secondary']}
                    onClick={() => {
                      setPdfPickerOpen(true);
                    }}
                  >
                    <Icon name="file-text" />
                    <span>{t('plan_editor.pdf_sheet')}</span>
                  </button>
                </div>
              </div>
            ) : null}
            {colourMode === 'none' && legend.length === 0 ? null : (
              <div className={styles['keys']}>
                {colourMode === 'none' ? null : (
                  <StatusLegend
                    label={t('plan_editor.capacity_key')}
                    marks={CAPACITY_LEGEND_MARKS}
                  />
                )}
                {legend.length === 0 ? null : <PlanLineLegend rows={legend} />}
              </div>
            )}
          </div>
        }
      />
      {roomChoice === null ? null : (
        <Sheet title={t('plan_editor.which_room')} onClose={roomChoice.cancel}>
          <p className={styles['hint']}>{t('plan_editor.the_marker_sits_where_these')}</p>
          <div className={styles['device-picks']}>
            {roomChoice.candidates.map((id) => (
              <button
                key={id}
                type="button"
                className={buttons['secondary']}
                onClick={() => {
                  roomChoice.send(id);
                }}
              >
                {rooms.find((room) => room.id === id)?.name ?? 'A room no longer listed'}
              </button>
            ))}
          </div>
        </Sheet>
      )}
      {aligning === null ? null : (
        <AlignPrompt
          floor={floor}
          points={aligning}
          onSet={(alignment) => {
            updateFloor.mutate({ alignment });
            setAligning(null);
            setActiveTool('select');
          }}
          onCancel={() => {
            setAligning(null);
          }}
        />
      )}
      {measured === null ? null : (
        <ScalePrompt
          onSet={(length, unit) => {
            const scale = calibrateScale(measured, length, unit);
            if (scale !== null) {
              updateFloor.mutate({ scale });
            }
            setMeasured(null);
            setActiveTool('select');
          }}
        />
      )}
      {setsFloor ? (
        <input
          ref={inputRef}
          className={surfaces['file-input']}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          aria-label={t('plan_editor.choose_a_plan_image_to')}
          onChange={(event) => {
            setPicked(event.target.files?.[0] ?? null);
          }}
        />
      ) : null}
      {picked === null ? null : (
        <UploadSheet
          file={picked}
          initialKind="plan"
          onUpload={(kind, title, durationSeconds) => {
            const file = picked;
            pickUnderlay();
            void uploadUnderlay
              .mutateAsync({ file, kind, title, durationSeconds })
              .then(({ attachment }) => {
                updateFloor.mutate({ underlayAttachmentId: attachment.id });
              });
          }}
          onCancel={pickUnderlay}
        />
      )}
      {pdfPickerOpen ? (
        <Suspense fallback={null}>
          <PdfSheetPicker
            floorName={floor.name}
            planPdfs={planPdfs}
            onUseSheet={async (file, title) => {
              const { attachment } = await uploadUnderlay.mutateAsync({
                file,
                kind: 'plan',
                title,
                durationSeconds: null,
              });
              updateFloor.mutate({ underlayAttachmentId: attachment.id });
            }}
            onClose={() => {
              setPdfPickerOpen(false);
            }}
          />
        </Suspense>
      ) : null}
    </div>
  );
}

interface PlanLineLegendProps {
  readonly rows: readonly PlanLegendRow[];
}

/**
 * The plan's cable key: a swatch and the cable type it stands for, one list
 * item per row. It is a real list (a `role="list"` carries only listitems), and
 * the label is text in the text token — never a colored fill read as text — so
 * it meets AA contrast in both themes. Runs and links share these colors with
 * the wiring map and the report. A swatch is inked the way the plan's lines are
 * (`lineInk` and the canvas's `ink` class), so on the dark ground it shows the
 * lifted color the lines are drawn in.
 */
function PlanLineLegend({ rows }: PlanLineLegendProps) {
  return (
    <ul className={styles['legend']} aria-label={t('plan_editor.cable_key')}>
      {rows.map((row) => (
        <li key={row.type} className={styles['legend-row']}>
          <span
            className={`${canvasStyles['ink'] ?? ''} ${styles['legend-swatch'] ?? ''}`}
            style={lineInk(row.color)}
            aria-hidden="true"
          />
          <span className={styles['legend-label']}>{row.label}</span>
        </li>
      ))}
    </ul>
  );
}

/** "item:<id>" splits into the link a shape stores, or null when nothing is chosen. */
function parseLink(value: string): { nodeType: PlanShapeNodeType; nodeId: string } | null {
  const separator = value.indexOf(':');
  if (separator <= 0) {
    return null;
  }
  return {
    nodeType: value.slice(0, separator) as PlanShapeNodeType,
    nodeId: value.slice(separator + 1),
  };
}

interface ScalePromptProps {
  readonly onSet: (length: number, unit: ScaleUnit) => void;
}

/** After measuring a distance, ask what it is in the real world and fix the scale. */
function ScalePrompt({ onSet }: ScalePromptProps) {
  const [length, setLength] = useState('');
  const [unit, setUnit] = useState<ScaleUnit>('ft');
  const value = Number(length);
  return (
    <div
      className={styles['scale-prompt']}
      role="group"
      aria-label={t('plan_editor.set_the_scale')}
    >
      <TextField
        label={t('plan_editor.that_distance_is')}
        value={length}
        onChange={setLength}
        inputMode="decimal"
      />
      <SelectField
        label={t('plan_editor.unit')}
        value={unit}
        onChange={(next) => {
          setUnit(next as ScaleUnit);
        }}
        options={PLAN_SCALE_UNITS.map((entry) => ({ value: entry, label: entry }))}
      />
      <button
        type="button"
        className={`${buttons['accent'] ?? ''} ${buttons['small'] ?? ''}`}
        disabled={!Number.isFinite(value) || value <= 0}
        onClick={() => {
          onSet(value, unit);
        }}
      >
        {t('plan_editor.save_scale')}
      </button>
    </div>
  );
}

/** A typed coordinate as a number; NaN when it is not one, which the form refuses. */
function readCoordinate(text: string): number {
  return Number(text.trim());
}

interface AlignPromptProps {
  readonly floor: Floor;
  readonly points: readonly [PlanPoint, PlanPoint];
  /** The four coordinates, or null to take the floor off the map again. */
  readonly onSet: (alignment: FloorAlignment | null) => void;
  readonly onCancel: () => void;
}

/**
 * Where the two tapped places are on the earth. Two points fix the whole
 * floor's rotation, scale, and offset, so the property map can draw its pinned
 * devices. A floor is aligned or it is not: nothing is saved until all four
 * coordinates read as real numbers, and "Take off the map" removes all four
 * rather than leaving a half-set one.
 */
function AlignPrompt({ floor, points, onSet, onCancel }: AlignPromptProps) {
  const existing = floor.alignment;
  const [first, setFirst] = useState({
    latitude: existing === null ? '' : String(existing.a.latitude),
    longitude: existing === null ? '' : String(existing.a.longitude),
  });
  const [second, setSecond] = useState({
    latitude: existing === null ? '' : String(existing.b.latitude),
    longitude: existing === null ? '' : String(existing.b.longitude),
  });
  const anchors = [
    {
      point: points[0],
      latitude: readCoordinate(first.latitude),
      longitude: readCoordinate(first.longitude),
    },
    {
      point: points[1],
      latitude: readCoordinate(second.latitude),
      longitude: readCoordinate(second.longitude),
    },
  ] as const;
  const complete =
    [first.latitude, first.longitude, second.latitude, second.longitude].every(
      (value) => value.trim() !== '',
    ) &&
    anchors.every(
      (anchor) => Number.isFinite(anchor.latitude) && Number.isFinite(anchor.longitude),
    );
  return (
    <div
      className={styles['scale-prompt']}
      role="group"
      aria-label={t('plan_editor.place_the_floor_on_the')}
    >
      <TextField
        label={t('plan_editor.first_point_latitude')}
        value={first.latitude}
        onChange={(latitude) => {
          setFirst((was) => ({ ...was, latitude }));
        }}
        inputMode="decimal"
      />
      <TextField
        label={t('plan_editor.first_point_longitude')}
        value={first.longitude}
        onChange={(longitude) => {
          setFirst((was) => ({ ...was, longitude }));
        }}
        inputMode="decimal"
      />
      <TextField
        label={t('plan_editor.second_point_latitude')}
        value={second.latitude}
        onChange={(latitude) => {
          setSecond((was) => ({ ...was, latitude }));
        }}
        inputMode="decimal"
      />
      <TextField
        label={t('plan_editor.second_point_longitude')}
        value={second.longitude}
        onChange={(longitude) => {
          setSecond((was) => ({ ...was, longitude }));
        }}
        inputMode="decimal"
      />
      <button
        type="button"
        className={`${buttons['accent'] ?? ''} ${buttons['small'] ?? ''}`}
        disabled={!complete}
        onClick={() => {
          onSet({ a: anchors[0], b: anchors[1] });
        }}
      >
        {t('plan_editor.place_on_map')}
      </button>
      {existing === null ? null : (
        <button
          type="button"
          className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
          onClick={() => {
            onSet(null);
          }}
        >
          {t('plan_editor.take_off_the_map')}
        </button>
      )}
      <button
        type="button"
        className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
        onClick={onCancel}
      >
        {t('checklist_steps.cancel')}
      </button>
    </div>
  );
}

interface PunchStepProps {
  readonly shape: PlanShape;
  readonly propertyId: string;
  readonly onRetie: (shape: PlanShape, checklistItemId: string | null) => void;
}

/**
 * The checklist step a punch pin stands for: the property's checklists, then
 * that list's steps. The pin keeps only the step's id, so what it shows is the
 * step's own words as they read now; untying leaves the pin where it is,
 * because the deficiency is still on the wall.
 */
function PunchStep({ shape, propertyId, onRetie }: PunchStepProps) {
  const [listId, setListId] = useState('');
  const checklists = useChecklists(propertyId);
  const lists = checklists.data?.checklists ?? [];
  return (
    <div className={styles['device-picks']}>
      {shape.checklistItemText === '' ? null : (
        <p className={styles['hint']}>
          {t('plan_editor.step')} {shape.checklistItemText}
        </p>
      )}
      <SelectField
        label={t('plan_editor.checklist')}
        value={listId}
        onChange={setListId}
        options={[
          { value: '', label: lists.length === 0 ? 'No checklists yet' : 'Choose a checklist…' },
          ...lists.map((list) => ({ value: list.id, label: list.name })),
        ]}
      />
      {/* The steps are only fetched once a list is chosen, so a punch pin that
          is not being tied to anything costs no request. */}
      {listId === '' ? null : <PunchStepChoice shape={shape} listId={listId} onRetie={onRetie} />}
    </div>
  );
}

interface PunchStepChoiceProps {
  readonly shape: PlanShape;
  readonly listId: string;
  readonly onRetie: (shape: PlanShape, checklistItemId: string | null) => void;
}

/** The steps of the chosen checklist, and which of them this pin stands for. */
function PunchStepChoice({ shape, listId, onRetie }: PunchStepChoiceProps) {
  const chosen = useChecklist(listId);
  const steps = chosen.data?.items ?? [];
  return (
    <SelectField
      label={t('plan_editor.step_2')}
      value={shape.checklistItemId ?? ''}
      onChange={(value) => {
        onRetie(shape, value === '' ? null : value);
      }}
      options={[
        { value: '', label: 'Not tied to a step' },
        ...steps.map((step) => ({ value: step.id, label: step.text })),
      ]}
    />
  );
}

/** Field-of-view controls for a selected camera marker. */
function CameraFovControls({
  shape,
  scale,
  onSetFov,
}: {
  readonly shape: PlanShape;
  readonly scale: PlanScale | null;
  readonly onSetFov: (shape: PlanShape, fov: CameraFovValue | null) => void;
}) {
  const current = shape.fov;
  const [heading, setHeading] = useState(() =>
    String(current?.heading ?? DEFAULT_CAMERA_FOV.heading),
  );
  const [angle, setAngle] = useState(() => String(current?.angle ?? DEFAULT_CAMERA_FOV.angle));
  const [range, setRange] = useState(() => String(current?.range ?? DEFAULT_CAMERA_FOV.range));
  const [error, setError] = useState<string | undefined>();

  if (current === null) {
    return (
      <div className={styles['fov-box']}>
        <button
          type="button"
          className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
          onClick={() => {
            setHeading(String(DEFAULT_CAMERA_FOV.heading));
            setAngle(String(DEFAULT_CAMERA_FOV.angle));
            setRange(String(DEFAULT_CAMERA_FOV.range));
            setError(undefined);
            onSetFov(shape, DEFAULT_CAMERA_FOV);
          }}
        >
          {t('plan_editor.show_field_of_view')}
        </button>
      </div>
    );
  }

  const parsedRange = Number(range);
  const scaledReach =
    Number.isFinite(parsedRange) && parsedRange > 0 ? formatLength(parsedRange, scale) : '';

  const commit = (rawHeading: string, rawAngle: string, rawRange: string) => {
    const h = Number(rawHeading);
    const normalizedHeading = Number.isFinite(h) && h === CAMERA_FOV_HEADING_MAX ? 0 : h;
    const candidate = {
      heading: normalizedHeading,
      angle: Number(rawAngle),
      range: Number(rawRange),
    };
    const checked = cameraFovSchema.safeParse(candidate);
    if (!checked.success) {
      setError(checked.error.issues[0]?.message ?? t('plan_editor.invalid_field_of_view'));
      return;
    }
    setError(undefined);
    onSetFov(shape, checked.data);
  };

  return (
    <div
      className={styles['fov-box']}
      role="group"
      aria-label={t('plan_editor.camera_field_of_view')}
    >
      <div className={styles['fov-head']}>
        <span className={styles['fov-title']}>{t('plan_editor.field_of_view')}</span>
        {scaledReach === '' ? null : <span className={styles['hint']}>{scaledReach}</span>}
      </div>
      <div className={styles['fov-grid']}>
        <TextField
          label={t('plan_editor.heading')}
          value={heading}
          onChange={setHeading}
          hint={t('plan_editor.heading_hint')}
        />
        <TextField
          label={t('plan_editor.angle')}
          value={angle}
          onChange={setAngle}
          hint={t('plan_editor.angle_range', {
            min: CAMERA_FOV_MIN_ANGLE,
            max: CAMERA_FOV_MAX_ANGLE,
          })}
        />
        <TextField
          label={t('plan_editor.range_units')}
          value={range}
          onChange={setRange}
          hint={`${String(CAMERA_FOV_MIN_RANGE)}–${String(PLAN_UNITS_WIDE)}`}
        />
      </div>
      <div
        className={styles['fov-presets']}
        role="group"
        aria-label={t('plan_editor.lens_angle_presets')}
      >
        {CAMERA_FOV_ANGLE_PRESETS.map((preset) => (
          <button
            key={preset}
            type="button"
            className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
            aria-pressed={current.angle === preset}
            onClick={() => {
              const next = String(preset);
              setAngle(next);
              commit(heading, next, range);
            }}
          >
            {t('plan_editor.degrees', { angle: preset })}
          </button>
        ))}
      </div>
      {error === undefined ? null : (
        <p className={styles['fov-error']} role="alert">
          {error}
        </p>
      )}
      <div className={styles['fov-actions']}>
        <button
          type="button"
          className={`${buttons['accent'] ?? ''} ${buttons['small'] ?? ''}`}
          onClick={() => {
            commit(heading, angle, range);
          }}
        >
          {t('plan_editor.apply_cone')}
        </button>
        <button
          type="button"
          className={`${buttons['ghost'] ?? ''} ${buttons['small'] ?? ''}`}
          onClick={() => {
            setError(undefined);
            onSetFov(shape, null);
          }}
        >
          {t('plan_editor.clear_cone')}
        </button>
      </div>
    </div>
  );
}

interface ShapeInspectorProps {
  readonly shape: PlanShape;
  /**
   * The account may relabel, relink, and remove the shape. A field seat may
   * not: it reads the shape's words and step, follows its link, and photographs
   * from it.
   */
  readonly changes: boolean;
  readonly targets: readonly PinTarget[];
  readonly rooms: readonly RoomChoice[];
  /** The property the floor belongs to, for a punch pin's checklist and photo. */
  readonly propertyId: string;
  /** The floor's scale, so a camera cone shows real distance when known. */
  readonly scale: PlanScale | null;
  /** Every shape on the floor, so a punch pin can say which room it sits in. */
  readonly shapes: readonly PlanShape[];
  readonly onRetie: (shape: PlanShape, checklistItemId: string | null) => void;
  readonly onSetFov: (shape: PlanShape, fov: CameraFovValue | null) => void;
  readonly onRelink: (shape: PlanShape, value: string) => void;
  readonly onRelabel: (shape: PlanShape, label: string) => void;
  readonly onMove: (dx: -1 | 0 | 1, dy: -1 | 0 | 1) => void;
  /** Which corner of the shape **Move corner** moves, counted from 0. */
  readonly corner: number;
  readonly onPickCorner: (corner: number) => void;
  readonly onMoveCorner: (dx: -1 | 0 | 1, dy: -1 | 0 | 1) => void;
  readonly onRemove: () => void;
}

interface ShapeWordsProps {
  readonly label: string;
  readonly value: string;
  readonly onSave: (words: string) => void;
}

/**
 * The words typed on a shape. The field holds what is being typed and saves it
 * once the typing stops: saved letter by letter against the server's answer, a
 * slow connection lost letters.
 */
function ShapeWords({ label, value, onSave }: ShapeWordsProps) {
  const [typed, setTyped] = useState<string | null>(null);
  const words = useDelayedSave(onSave, PLAN_SAVE_DELAY_MS);
  return (
    <TextField
      label={label}
      value={typed ?? value}
      onChange={(next) => {
        setTyped(next);
        words.later(next);
      }}
    />
  );
}

/** The selected shape: its link, its label, a link out to the node, and Remove. */
function ShapeInspector({
  shape,
  changes,
  targets,
  rooms,
  propertyId,
  scale,
  shapes,
  onRetie,
  onSetFov,
  onRelink,
  onRelabel,
  onMove,
  corner,
  onPickCorner,
  onMoveCorner,
  onRemove,
}: ShapeInspectorProps) {
  const cornered = hasCorners(shape.kind);
  const punch = shape.kind === 'marker' && shape.markerKind === 'punch';
  const linkable = !punch && (shape.kind === 'room' || shape.kind === 'marker');
  // A punch pin's photo files on the room its pin sits in, and on the property
  // when it sits in none: a fault has no device to hang from.
  const punchRoomId = punch
    ? enclosingRooms(shape.points[0] ?? { x: 0, y: 0 }, shapes)[0]
    : undefined;
  const punchRoom = rooms.find((room) => room.id === punchRoomId);
  const options =
    shape.kind === 'room'
      ? rooms.map((room) => ({ value: `room:${room.id}`, label: room.name }))
      : targets
          .filter((target) => linkTypesFor(shape.markerKind).includes(target.type))
          .map((target) => ({ value: `${target.type}:${target.id}`, label: target.name }));
  return (
    <div className={styles['inspector']}>
      <div className={styles['inspector-head']}>
        <span className={styles['inspector-kind']}>{punch ? 'punch pin' : shape.kind}</span>
        {punch ? (
          <PinCamera
            nodeType={punchRoom === undefined ? 'property' : 'room'}
            nodeId={punchRoom?.id ?? propertyId}
            name={punchRoom?.name ?? 'this property'}
          />
        ) : null}
        {shape.nodeType === null || shape.nodeId === null || shape.nodeName === '' ? null : (
          <>
            <Link className={buttons['secondary']} href={nodeHref(shape.nodeType, shape.nodeId)}>
              <Icon name="external" />
              <span>
                {t('node_notices.open')} {shape.nodeName}
              </span>
            </Link>
            {/* A camera on the marker: the photo is filed on the
                device the marker links to, from where the technician stands. */}
            <PinCamera nodeType={shape.nodeType} nodeId={shape.nodeId} name={shape.nodeName} />
          </>
        )}
      </div>
      {/* A markup's own words, and a punch pin's task or fault; both live
          in the `label` every shape already has. */}
      {!changes && shape.label !== '' && (punch || isMarkupKind(shape.kind)) ? (
        <p className={styles['hint']}>{shape.label}</p>
      ) : null}
      {!changes && punch && shape.checklistItemText !== '' ? (
        <p className={styles['hint']}>
          {t('plan_editor.step')} {shape.checklistItemText}
        </p>
      ) : null}
      {changes && (punch || isMarkupKind(shape.kind)) ? (
        <ShapeWords
          label={punch ? 'Task or fault' : (MARKUP_LABELS[shape.kind] ?? 'Note')}
          value={shape.label}
          onSave={(label) => {
            onRelabel(shape, label);
          }}
        />
      ) : null}
      {changes && punch ? (
        <PunchStep shape={shape} propertyId={propertyId} onRetie={onRetie} />
      ) : null}
      {changes && linkable ? (
        <SelectField
          label={shape.kind === 'room' ? 'Room' : 'Links to'}
          value={
            shape.nodeType === null || shape.nodeId === null
              ? ''
              : `${shape.nodeType}:${shape.nodeId}`
          }
          onChange={(value) => {
            onRelink(shape, value);
          }}
          options={[{ value: '', label: 'Not linked' }, ...options]}
        />
      ) : null}
      {changes && isCameraShape(shape) ? (
        <CameraFovControls key={shape.id} shape={shape} scale={scale} onSetFov={onSetFov} />
      ) : null}
      {changes ? <NudgePad label={t('a11y.move_shape')} onMove={onMove} /> : null}
      {changes && shape.points.length > 1 ? (
        <>
          <SelectField
            label={cornered ? t('plan_editor.corner_to_move') : t('plan_editor.point_to_move')}
            value={String(corner)}
            onChange={(value) => {
              onPickCorner(Number(value));
            }}
            options={shape.points.map((_point, index) => ({
              value: String(index),
              label: t('plan_editor.number_of', { number: index + 1, total: shape.points.length }),
            }))}
          />
          <NudgePad
            label={cornered ? t('a11y.move_corner') : t('a11y.move_point')}
            onMove={onMoveCorner}
          />
        </>
      ) : null}
      {changes ? (
        <button
          type="button"
          className={`${buttons['danger'] ?? ''} ${buttons['small'] ?? ''}`}
          onClick={onRemove}
        >
          {t('checklist_steps.remove')} {punch ? 'punch pin' : shape.kind}
        </button>
      ) : null}
    </div>
  );
}
