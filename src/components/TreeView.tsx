// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  DndContext,
  type DragEndEvent,
  DragOverlay,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import { type KeyboardEvent, useMemo, useState } from 'react';
import { useLocation } from 'wouter';
import {
  brokenLinks,
  type ClientIndex,
  describeConnection,
  indexClient,
  movedIndex,
  viewConnection,
} from '../../shared/connections.ts';
import { groupRoomsByFloor, NO_FLOOR_LABEL } from '../../shared/floors.ts';
import { isContainer } from '../../shared/item-types.ts';
import { propertyIcon } from '../../shared/place-icons.ts';
import { itemStatusMark } from '../../shared/status-marks.ts';
import { inTopologyOrder } from '../../shared/topology.ts';
import { type CountableType, useMoveItemById } from '../api/hooks.ts';
import { useMayWrite } from '../auth/session.ts';
import { t } from '../i18n/index.ts';
import { nodeHref } from '../navigation.ts';
import buttons from '../styles/buttons.module.css';
import confirm from '../styles/confirm.module.css';
import surfaces from '../styles/surfaces.module.css';
import { DeleteConfirm } from './ConfirmDelete.tsx';
import { errorsFromApi } from './form/validation.ts';
import { Icon, type IconName, itemIcon } from './Icon.tsx';
import { Sheet } from './Sheet.tsx';
import { StatusMark } from './StatusMark.tsx';
import { opensRowMenu, TreeNodeMenu } from './TreeNodeMenu.tsx';
import styles from './TreeView.module.css';
import type { NodeType } from '../../shared/schemas/common.ts';
import type { Connection } from '../../shared/schemas/connection.ts';
import type { Item, ItemMove } from '../../shared/schemas/item.ts';
import type { ClientTree, RoomTree } from '../../shared/schemas/responses.ts';
import type { StatusMark as Mark } from '../../shared/status-marks.ts';

// WAI-ARIA tree of one client: properties → rooms (nested) → racks → items,
// plus drops. Arrow keys move and expand/collapse, Enter opens the node's
// page, and a roving tabindex keeps a single tab stop. Items drag (pointer)
// onto rooms, racks, shelves, and drawers of the same property; the drop is
// confirmed first, with the links the move would break listed. Keyboard
// users move items with "Move device" on the item's page, which previews the
// same list.

export interface FlatNode {
  readonly id: string;
  readonly href: string;
  readonly label: string;
  readonly identifier?: string;
  readonly kind: string;
  readonly nodeType: NodeType;
  readonly icon: IconName;
  readonly depth: number;
  readonly parentId: string | null;
  readonly hasChildren: boolean;
  readonly propertyId: string;
  /** The move an item dropped here would make; containers only. */
  readonly drop: ItemMove | null;
  /** Items can be dragged; everything else stays put. */
  readonly draggable: boolean;
  /** A chip beside the label: the story a room sits on. */
  readonly tag?: string;
  /** A state mark beside the label: an item's status when it is not the norm. */
  readonly mark?: Mark | null;
}

const KIND_LABELS: Readonly<Record<NodeType, string>> = {
  client: 'Client',
  property: 'Property',
  room: 'Room',
  rack: 'Rack',
  item: 'Device',
  drop: 'Cable run',
};

const KIND_ICONS: Readonly<Record<NodeType, IconName>> = {
  client: 'building',
  property: 'map-pin',
  room: 'door',
  rack: 'rack',
  item: 'device',
  drop: 'cable',
};

/** Pointer moves this far before a drag starts, so a click still opens the node. */
const DRAG_START_DISTANCE = 8;
const DRAG_PREFIX = 'drag:';
const DROP_PREFIX = 'drop:';

/** Device identity is the same in a room and a rack; placement supplies the remaining fields. */
function itemNode(item: Item): Omit<FlatNode, 'depth' | 'parentId' | 'propertyId' | 'drop'> {
  return {
    id: item.id,
    href: nodeHref('item', item.id),
    label: item.name,
    identifier: item.identifier,
    kind: KIND_LABELS.item,
    nodeType: 'item',
    icon: itemIcon(item.type),
    hasChildren: false,
    draggable: true,
    mark: itemStatusMark(item.status),
  };
}

function flattenRoom(
  room: RoomTree,
  depth: number,
  parentId: string,
  propertyId: string,
  out: FlatNode[],
  /** The story this room sits on, shown as its chip; '' for none. */
  storey = '',
): void {
  const hasChildren =
    room.rooms.length + room.racks.length + room.items.length + room.drops.length > 0;
  out.push({
    id: room.room.id,
    href: nodeHref('room', room.room.id),
    label: room.room.name,
    identifier: room.room.identifier,
    kind: KIND_LABELS.room,
    nodeType: 'room',
    icon: room.room.spaceType === 'external' ? 'external' : KIND_ICONS.room,
    depth,
    parentId,
    hasChildren,
    propertyId,
    drop: { roomId: room.room.id },
    draggable: false,
    ...(storey === '' ? {} : { tag: storey }),
  });
  for (const sub of room.rooms) {
    flattenRoom(sub, depth + 1, room.room.id, propertyId, out);
  }
  for (const rack of room.racks) {
    out.push({
      id: rack.rack.id,
      href: nodeHref('rack', rack.rack.id),
      label: rack.rack.name,
      identifier: rack.rack.identifier,
      kind: KIND_LABELS.rack,
      nodeType: 'rack',
      icon: KIND_ICONS.rack,
      depth: depth + 1,
      parentId: room.room.id,
      hasChildren: rack.items.length > 0,
      propertyId,
      drop: { rackId: rack.rack.id },
      draggable: false,
    });
    for (const item of inTopologyOrder(rack.items)) {
      out.push({
        ...itemNode(item),
        depth: depth + 2,
        parentId: rack.rack.id,
        propertyId,
        drop: isContainer(item.type) ? { rackId: rack.rack.id, parentItemId: item.id } : null,
      });
    }
  }
  for (const item of inTopologyOrder(room.items)) {
    out.push({
      ...itemNode(item),
      depth: depth + 1,
      parentId: room.room.id,
      propertyId,
      drop: null,
    });
  }
  for (const drop of room.drops) {
    out.push({
      id: drop.id,
      href: nodeHref('drop', drop.id),
      label: drop.label,
      identifier: drop.identifier,
      kind: KIND_LABELS.drop,
      nodeType: 'drop',
      icon: KIND_ICONS.drop,
      depth: depth + 1,
      parentId: room.room.id,
      hasChildren: false,
      propertyId,
      drop: null,
      draggable: false,
    });
  }
}

/** Depth-first list of every node in the tree with its parent, for rendering. */
export function flattenTree(tree: ClientTree): FlatNode[] {
  const out: FlatNode[] = [];
  for (const property of tree.properties) {
    out.push({
      id: property.property.id,
      href: nodeHref('property', property.property.id),
      label: property.property.name,
      identifier: property.property.identifier,
      kind: KIND_LABELS.property,
      nodeType: 'property',
      icon: propertyIcon(property.property.kind),
      depth: 0,
      parentId: null,
      hasChildren: property.rooms.length > 0,
      propertyId: property.property.id,
      drop: null,
      draggable: false,
    });
    // The property's rooms read grouped by the floor they sit on, floors
    // ground-up and then whatever sits on none, each room chipped with its
    // story. The tree stays a tree of real nodes — a floor is not one of the
    // six node kinds and gets no row of its own — so nothing about selection,
    // dragging, or the drop rules changes.
    for (const group of groupRoomsByFloor(
      property.rooms,
      property.floors ?? [],
      (room) => room.room,
    )) {
      for (const room of group.rooms) {
        flattenRoom(
          room,
          1,
          property.property.id,
          property.property.id,
          out,
          group.floor === null && group.label === NO_FLOOR_LABEL ? '' : group.label,
        );
      }
    }
  }
  return out;
}

export interface PlannedMove {
  readonly item: FlatNode;
  readonly target: FlatNode;
  readonly destination: ItemMove;
}

/**
 * What dropping `activeId` on `overId` means, or null when nothing should
 * happen: not an item, not a container, the item's own container, itself,
 * or a different property (the API refuses that move).
 */
export function planMove(
  nodes: readonly FlatNode[],
  activeId: string | number,
  overId: string | number,
): PlannedMove | null {
  const item = nodes.find((node) => `${DRAG_PREFIX}${node.id}` === String(activeId));
  const target = nodes.find((node) => `${DROP_PREFIX}${node.id}` === String(overId));
  if (item === undefined || !item.draggable || target?.drop == null) {
    return null;
  }
  const ownContainer = target.id === item.id || target.id === item.parentId;
  if (ownContainer || target.propertyId !== item.propertyId) {
    return null;
  }
  return { item, target, destination: target.drop };
}

/** The links `plan` would break, described from the item's side. */
export function breakingLinks(
  index: ClientIndex,
  connections: readonly Connection[],
  plan: PlannedMove,
): string[] {
  const placement =
    'roomId' in plan.destination
      ? { propertyId: plan.item.propertyId, roomId: plan.destination.roomId, rackId: null }
      : {
          propertyId: plan.item.propertyId,
          roomId: index.rackRooms.get(plan.destination.rackId) ?? '',
          rackId: plan.destination.rackId,
        };
  return brokenLinks(movedIndex(index, plan.item.id, placement), connections, plan.item.id).map(
    (link) => describeConnection(viewConnection(index, link, plan.item.id)),
  );
}

interface MoveConfirmProps {
  readonly plan: PlannedMove;
  readonly breaking: readonly string[];
  readonly pending: boolean;
  readonly error: string | undefined;
  readonly onConfirm: () => void;
  readonly onClose: () => void;
}

/** The sheet a drop opens: where the item goes, what breaks, and the choice. */
export function MoveConfirm({
  plan,
  breaking,
  pending,
  error,
  onConfirm,
  onClose,
}: MoveConfirmProps) {
  return (
    <Sheet title={`Move ${plan.item.label}?`} onClose={onClose}>
      <div role="group" aria-label={`Confirm moving ${plan.item.label}`}>
        <p className={confirm['text']}>
          <strong>{plan.item.label}</strong> {t('tree_view.moves_to')}{' '}
          <strong>
            {plan.target.kind}: {plan.target.label}
          </strong>
          .
          {breaking.length === 0
            ? ' Its links stay as they are.'
            : ` This breaks ${String(breaking.length)} ${breaking.length === 1 ? 'link' : 'links'} the rules no longer allow:`}
        </p>
        {breaking.length === 0 ? null : (
          <ul className={confirm['text']}>
            {breaking.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        )}
        {error === undefined ? null : (
          <p className={confirm['error']} role="alert">
            {error}
          </p>
        )}
        <div className={confirm['buttons']}>
          <button
            className={breaking.length === 0 ? buttons['primary'] : buttons['danger-filled']}
            type="button"
            disabled={pending}
            onClick={onConfirm}
          >
            {pending ? 'Moving…' : 'Move'}
          </button>
          <button className={buttons['secondary']} type="button" onClick={onClose}>
            {t('checklist_steps.cancel')}
          </button>
        </div>
      </div>
    </Sheet>
  );
}

/** Which delete endpoint a tree node maps to, for the row's Delete action. */
const DELETABLE: Readonly<Record<NodeType, CountableType | 'drops'>> = {
  client: 'clients',
  property: 'properties',
  room: 'rooms',
  rack: 'racks',
  item: 'items',
  drop: 'drops',
};

/**
 * Which ancestor guide lines pass through a row: entry k is true when the
 * ancestor at depth k has another child after this row's branch, so its
 * line carries on downwards; false when this branch is the last under it,
 * so the line ends at this row's elbow. Computed from the visible rows,
 * bottom up: a row at depth d resets every level from d up (a later node
 * that shallow ends those lines) and opens level d - 1 (it is a later child
 * of its parent for every row above it).
 */
export function guideLines(rows: readonly { readonly depth: number }[]): boolean[][] {
  const open: boolean[] = [];
  const lines: boolean[][] = [];
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    const depth = rows[i]?.depth ?? 0;
    lines[i] = Array.from({ length: depth }, (_, level) => open[level] === true);
    open.fill(false, depth);
    if (depth > 0) {
      open[depth - 1] = true;
    }
  }
  return lines;
}

interface RowProps {
  readonly node: FlatNode;
  /** Per ancestor level, whether its guide line carries on past this row. */
  readonly lines: readonly boolean[];
  readonly expanded: boolean | undefined;
  /** The row may be dragged to move its device: a draggable node, for an account that moves. */
  readonly movable: boolean;
  readonly onToggle: (open: boolean) => void;
  readonly onOpen: () => void;
  readonly menuOpen: boolean;
  readonly onMenuOpenChange: (open: boolean) => void;
  readonly onDelete: (node: FlatNode) => void;
}

/** One tree row: a drag source when it is an item, a drop target when it can hold one. */
function Row({
  node,
  lines,
  expanded,
  movable,
  onToggle,
  onOpen,
  menuOpen,
  onMenuOpenChange,
  onDelete,
}: RowProps) {
  const drag = useDraggable({ id: `${DRAG_PREFIX}${node.id}`, disabled: !movable });
  const drop = useDroppable({ id: `${DROP_PREFIX}${node.id}`, disabled: node.drop === null });
  return (
    <div
      ref={(element) => {
        drag.setNodeRef(element);
        drop.setNodeRef(element);
      }}
      className={styles['row']}
      data-depth={node.depth}
      data-dragging={drag.isDragging ? '' : undefined}
      data-over={drop.isOver ? '' : undefined}
      {...drag.listeners}
    >
      {lines.map((carriesOn, level) =>
        // An outer line that ended above this row is not drawn; the innermost
        // always is, stopping at the elbow when this is the last child.
        carriesOn || level === node.depth - 1 ? (
          <span
            key={`level-${String(level)}`}
            className={styles['guide']}
            data-level={level}
            data-ends={carriesOn ? undefined : ''}
            data-elbow={level === node.depth - 1 ? '' : undefined}
            aria-hidden="true"
          />
        ) : null,
      )}
      {node.hasChildren ? (
        <button
          type="button"
          className={styles['toggle']}
          tabIndex={-1}
          aria-label={`${expanded === true ? 'Collapse' : 'Expand'} ${node.label}`}
          onClick={() => {
            onToggle(expanded !== true);
          }}
        >
          <Icon name={expanded === true ? 'chevron-down' : 'chevron-right'} size="1rem" />
        </button>
      ) : (
        <span className={styles['spacer']} aria-hidden="true" />
      )}
      <a
        className={styles['link']}
        href={node.href}
        tabIndex={-1}
        onClick={(event) => {
          event.preventDefault();
          onOpen();
        }}
      >
        <Icon name={node.icon} className={styles['icon']} size="1rem" />
        <span className={styles['kind']}>{node.kind} </span>
        <span className={styles['identity']}>
          <span className={styles['label']} title={node.label}>
            {node.label}
          </span>
          {/* The short ID and the story chip go under a name that needs the
              line: held beside it, the chip cut "Open studio" to "Open st…". */}
          {(node.identifier === undefined || node.identifier === '') &&
          (node.tag === undefined || node.tag === '') ? null : (
            <span className={styles['sub']}>
              {node.identifier === undefined || node.identifier === '' ? null : (
                <code className={styles['identifier']} data-tooltip={node.identifier}>
                  {node.identifier}
                </code>
              )}
              {node.tag === undefined || node.tag === '' ? null : (
                <span className={`${surfaces['tag'] ?? ''} ${styles['storey'] ?? ''}`}>
                  {node.tag}
                </span>
              )}
            </span>
          )}
        </span>
        {node.mark === undefined || node.mark === null ? null : (
          <StatusMark mark={node.mark} as="chip" />
        )}
      </a>
      <TreeNodeMenu
        node={node}
        open={menuOpen}
        onOpenChange={onMenuOpenChange}
        onDelete={onDelete}
      />
    </div>
  );
}

interface TreeViewProps {
  readonly tree: ClientTree;
  readonly currentId: string | null;
  /** The client's links, for the "this move breaks" list. */
  readonly connections?: readonly Connection[] | undefined;
}

export function TreeView({ tree, currentId, connections = [] }: TreeViewProps) {
  const nodes = useMemo(() => flattenTree(tree), [tree]);
  const index = useMemo(() => indexClient(tree), [tree]);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [dragging, setDragging] = useState<FlatNode | null>(null);
  const [pending, setPending] = useState<PlannedMove | null>(null);
  const [deleting, setDeleting] = useState<FlatNode | null>(null);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [, navigate] = useLocation();
  const move = useMoveItemById();
  // A field seat moves no device, so no row of its tree drags.
  const mayWrite = useMayWrite();
  const moves = mayWrite({ method: 'POST', path: '/api/items/:id/move' });
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: DRAG_START_DISTANCE } }),
  );

  const hiddenByCollapse = useMemo(() => {
    const hidden = new Set<string>();
    for (const node of nodes) {
      let ancestor = node.parentId;
      while (ancestor !== null) {
        if (collapsed.has(ancestor)) {
          hidden.add(node.id);
          break;
        }
        const parent = nodes.find((candidate) => candidate.id === ancestor);
        ancestor = parent?.parentId ?? null;
      }
    }
    return hidden;
  }, [nodes, collapsed]);

  const visible = nodes.filter((node) => !hiddenByCollapse.has(node.id));
  const guides = useMemo(() => guideLines(visible), [visible]);
  const activeId = focusedId ?? currentId ?? visible[0]?.id ?? null;

  const toggle = (id: string, open: boolean) => {
    setCollapsed((previous) => {
      const next = new Set(previous);
      if (open) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>, node: FlatNode) => {
    if (opensRowMenu(event)) {
      event.preventDefault();
      setMenuFor(node.id);
      return;
    }
    const at = visible.findIndex((candidate) => candidate.id === node.id);
    const focusAt = (target: number) => {
      const next = visible[target];
      if (next !== undefined) {
        setFocusedId(next.id);
        document.querySelector<HTMLElement>(`[id="tree-${CSS.escape(next.id)}"]`)?.focus();
      }
    };
    switch (event.key) {
      case 'ArrowDown': {
        focusAt(at + 1);
        break;
      }
      case 'ArrowUp': {
        focusAt(at - 1);
        break;
      }
      case 'Home': {
        focusAt(0);
        break;
      }
      case 'End': {
        focusAt(visible.length - 1);
        break;
      }
      case 'ArrowRight': {
        if (node.hasChildren && collapsed.has(node.id)) {
          toggle(node.id, true);
        } else if (node.hasChildren) {
          focusAt(at + 1);
        }
        break;
      }
      case 'ArrowLeft': {
        if (node.hasChildren && !collapsed.has(node.id)) {
          toggle(node.id, false);
        } else if (node.parentId !== null) {
          const parentIndex = visible.findIndex((candidate) => candidate.id === node.parentId);
          focusAt(parentIndex);
        }
        break;
      }
      case 'Enter': {
        navigate(node.href);
        break;
      }
      default: {
        return;
      }
    }
    event.preventDefault();
  };

  const onDragEnd = (event: DragEndEvent) => {
    setDragging(null);
    if (event.over === null) {
      return;
    }
    const plan = planMove(nodes, event.active.id, event.over.id);
    if (plan !== null) {
      setPending(plan);
    }
  };
  const closePending = () => {
    setPending(null);
    move.reset();
  };
  const breaking = pending === null ? [] : breakingLinks(index, connections, pending);
  const moveError = move.isError ? errorsFromApi(move.error)['_form'] : undefined;

  return (
    <DndContext
      sensors={sensors}
      onDragStart={(event) => {
        setDragging(nodes.find((node) => `${DRAG_PREFIX}${node.id}` === event.active.id) ?? null);
      }}
      onDragCancel={() => {
        setDragging(null);
      }}
      onDragEnd={onDragEnd}
    >
      <div className={styles['tree']} role="tree" aria-label={`${tree.client.name} tree`}>
        {visible.map((node, index) => {
          const expanded = node.hasChildren ? !collapsed.has(node.id) : undefined;
          const lines = guides[index] ?? [];
          return (
            <div
              key={node.id}
              id={`tree-${node.id}`}
              role="treeitem"
              aria-level={node.depth + 1}
              aria-expanded={expanded}
              aria-selected={node.id === currentId}
              aria-current={node.id === currentId ? 'page' : undefined}
              tabIndex={node.id === activeId ? 0 : -1}
              className={styles['node']}
              onKeyDown={(event) => {
                onKeyDown(event, node);
              }}
              onFocus={() => {
                setFocusedId(node.id);
              }}
            >
              <Row
                node={node}
                lines={lines}
                expanded={expanded}
                movable={node.draggable ? moves : false}
                onToggle={(open) => {
                  toggle(node.id, open);
                }}
                onOpen={() => {
                  navigate(node.href);
                }}
                menuOpen={menuFor === node.id}
                onMenuOpenChange={(open) => {
                  setMenuFor(open ? node.id : null);
                }}
                onDelete={setDeleting}
              />
            </div>
          );
        })}
      </div>
      <DragOverlay dropAnimation={null}>
        {dragging === null ? null : (
          <span className={styles['ghost']}>
            <Icon name={dragging.icon} size="1rem" />
            {dragging.label}
          </span>
        )}
      </DragOverlay>
      {pending === null ? null : (
        <MoveConfirm
          plan={pending}
          breaking={breaking}
          pending={move.isPending}
          error={moveError}
          onConfirm={() => {
            move.mutate(
              { id: pending.item.id, destination: pending.destination },
              { onSuccess: closePending },
            );
          }}
          onClose={closePending}
        />
      )}
      {deleting === null ? null : (
        <DeleteConfirm
          type={DELETABLE[deleting.nodeType]}
          id={deleting.id}
          name={deleting.label}
          onDeleted={() => {
            setDeleting(null);
          }}
          onClose={() => {
            setDeleting(null);
          }}
        />
      )}
    </DndContext>
  );
}
