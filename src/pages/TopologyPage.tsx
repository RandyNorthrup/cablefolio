// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useSearch } from 'wouter';
import { DROP_STATUS_LABELS, DROP_STATUSES, type DropStatus } from '../../shared/cable.ts';
import { indexClient } from '../../shared/connections.ts';
import {
  CONNECTION_MEDIA,
  CONNECTION_MEDIUM_LABELS,
  type ConnectionMedium,
} from '../../shared/schemas/connection.ts';
import {
  buildL3Topology,
  buildTopology,
  fitScale,
  type LegendRow,
  movedPosition,
  type TopologyColorBy,
  topologySvg,
  topologyTally,
  withoutKey,
} from '../../shared/topology.ts';
import { walkProperties } from '../../shared/tree.ts';
import { useClient, useClientTree, useConnections } from '../api/hooks.ts';
import { ApiError } from '../api/http.ts';
import { usePresetPictures } from '../api/item-presets.ts';
import { useCreateView, useDeleteView, useTopologyViews, useUpdateView } from '../api/views.ts';
import { useClientVlans } from '../api/vlans.ts';
import { useWlans } from '../api/wlans.ts';
import { useMayWrite } from '../auth/session.ts';
import { Breadcrumb } from '../components/Breadcrumb.tsx';
import { EditorFrame } from '../components/EditorFrame.tsx';
import { type ActiveFilter, ActiveFilters } from '../components/form/ActiveFilters.tsx';
import { FormActions } from '../components/form/fields.tsx';
import { FilterMenu } from '../components/form/FilterMenu.tsx';
import { Help } from '../components/Help.tsx';
import { Icon } from '../components/Icon.tsx';
import { NudgePad } from '../components/NudgePad.tsx';
import { PageHeader } from '../components/PageHeader.tsx';
import { SavedViews } from '../components/SavedViews.tsx';
import { Sheet } from '../components/Sheet.tsx';
import { StatusMessage } from '../components/StatusMessage.tsx';
import {
  PeekCard,
  peekAt,
  PeekFacts,
  type PeekPlace,
  peekPlaceAt,
  type PeekTarget,
} from '../components/TopologyPeek.tsx';
import {
  type MapSize,
  TopologyDownloads,
  TopologyToolbar,
  type ViewMode,
  WHOLE_CLIENT,
} from '../components/TopologyToolbar.tsx';
import {
  DESKTOP_WIDTH_QUERY,
  TOPOLOGY_NUDGE_SHIFT_MULTIPLIER,
  TOPOLOGY_NUDGE_STEP,
} from '../constants.ts';
import { useReportCurrentClient } from '../context/current-client.tsx';
import { GUIDE_SECTIONS } from '../docs/guide-sections.ts';
import { useDocumentTitle } from '../hooks/use-document-title.ts';
import { useElementWidth } from '../hooks/use-element-width.ts';
import { useMediaQuery } from '../hooks/use-media-query.ts';
import { t } from '../i18n/index.ts';
import buttons from '../styles/buttons.module.css';
import surfaces from '../styles/surfaces.module.css';
import { QueriesState, QueryState } from './query-state.tsx';
import styles from './TopologyPage.module.css';
import type { TopologyPositions, TopologyView } from '../../shared/schemas/topology-view.ts';
import type {
  CSSProperties,
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent as ReactPointerEvent,
} from 'react';

// The topology map of a client, or of one of its properties: the shared SVG
// shown as an image (the page's CSP allows data: images) and saved as SVG
// or PNG. The report inlines the same SVG. The scope and the room and link
// filters can be kept as a named view; a view's id in the address brings
// it back.

interface TopologyPageProps {
  readonly id: string;
}

const NO_VIEW = '';
/** A dash whose ink run is this short or shorter reads as a dot in the key. */
const DOTTED_DASH_MAX = 3;

/**
 * A key swatch drawn as the line it stands for: the medium's own color and
 * dash, read from the one table `shared/topology.ts` draws the map from. The
 * page's stylesheet used to hold all eleven colors and dash styles by hand —
 * two places for one fact, and eleven literal colors in a component that the
 * theme could never reach.
 */
function swatchLine(row: LegendRow): CSSProperties {
  return {
    borderTopColor: row.color,
    borderTopStyle: row.dash === undefined || row.dash === '' ? 'solid' : dashStyle(row.dash),
  };
}

/** Whether a dash array reads as dots or as dashes on the key's short line. */
function dashStyle(dash: string): 'dashed' | 'dotted' {
  const [on = '0'] = dash.split(' ');
  return Number(on) <= DOTTED_DASH_MAX ? 'dotted' : 'dashed';
}

function describeFailure(error: unknown, fallback: string): string {
  return error instanceof ApiError || error instanceof Error ? error.message : fallback;
}

function toggled<T>(list: readonly T[], entry: T, on: boolean): T[] {
  return on
    ? [...list.filter((item) => item !== entry), entry]
    : list.filter((item) => item !== entry);
}

/** What the page currently shows: the same shape a view keeps. */
interface Arrangement {
  readonly scope: string;
  readonly roomIds: readonly string[];
  readonly media: readonly ConnectionMedium[];
  readonly passthrough: boolean;
  readonly runStates: readonly DropStatus[];
  /** Where nodes were dragged to; empty is the automatic layout. */
  readonly positions: TopologyPositions;
}

const EVERYTHING: Arrangement = {
  scope: WHOLE_CLIENT,
  roomIds: [],
  media: [],
  passthrough: false,
  runStates: [],
  positions: {},
};

/** A node on the map is one of the SVG's own anchors. */
const MAP_NODE = 'a[href]';

function arrangementOf(view: TopologyView): Arrangement {
  return {
    scope: view.propertyId ?? WHOLE_CLIENT,
    roomIds: view.roomIds,
    media: view.media,
    passthrough: view.passthrough,
    runStates: view.runStates,
    positions: view.positions,
  };
}

/**
 * The drawing units one screen pixel covers: the SVG is drawn at its own
 * size, so the two agree unless the browser has scaled the box (a narrow
 * phone, a zoomed page). Null before the drawing has a width, when a drag
 * cannot be turned into a position and so writes nothing.
 */
function unitsPerPixel(element: HTMLElement, width: number): number | null {
  const box = element.getBoundingClientRect();
  return box.width <= 0 || width <= 0 ? null : width / box.width;
}

export function TopologyPage({ id }: TopologyPageProps) {
  useReportCurrentClient(id);
  // On a desktop the chosen node's facts sit in the frame's inspector beside
  // the map; the phone keeps the slide-out sheet.
  const wide = useMediaQuery(DESKTOP_WIDTH_QUERY);
  const client = useClient(id);
  useDocumentTitle(client.data === undefined ? undefined : `${client.data.client.name} topology`);
  const tree = useClientTree(id);
  const connections = useConnections(id);
  // The client's WLANs, so a device that joined one is drawn under an access
  // point broadcasting it.
  const wlans = useWlans(id);
  // The product picture saved on each model's preset, as data URIs so the SVG
  // and PNG downloads carry it as well as the page.
  const pictures = usePresetPictures();
  const views = useTopologyViews(id);
  const createView = useCreateView(id);
  const updateView = useUpdateView();
  const deleteView = useDeleteView();
  // A field seat reads the saved views and arranges the map for itself (a drag
  // writes nothing); saving a view is not a capture.
  const mayWrite = useMayWrite();
  const savesViews = mayWrite({ method: 'POST', path: `/api/clients/${id}/views` });
  const changesViews =
    mayWrite({ method: 'PATCH', path: '/api/views/:id' }) &&
    mayWrite({ method: 'DELETE', path: '/api/views/:id' });
  const search = useSearch();
  const [, navigate] = useLocation();
  // A node on the map: the one whose panel is open, and the one under the pointer.
  const [opened, setOpened] = useState<PeekTarget | null>(null);
  // Whether the press that is ending was a drag rather than a tap, so arranging
  // a device does not also open its panel.
  const dragged = useRef(false);
  const [hovered, setHovered] = useState<PeekPlace | null>(null);
  // What is drawn: the chosen view's arrangement until a filter is touched
  // (`changed` null), then whatever the person set. A `?property=` in the
  // address starts from that property.
  const [changed, setChanged] = useState<Arrangement | null>(() => {
    const property = new URLSearchParams(search).get('property');
    return property === null ? null : { ...EVERYTHING, scope: property };
  });
  const [viewId, setViewId] = useState(() => new URLSearchParams(search).get('view') ?? NO_VIEW);
  /** The saved view about to be forgotten, while its confirmation is open. */
  const [removing, setRemoving] = useState<TopologyView | null>(null);
  const [problem, setProblem] = useState<string | undefined>();
  // The wiring map: color runs by cable type rather than by medium, with a
  // key of the cable types drawn. A per-session choice, not part of a view.
  const [colorBy, setColorBy] = useState<TopologyColorBy>('medium');
  // The layer-3 map: the same devices drawn in the subnets they are addressed
  // in rather than along the cables between them.
  const [layer3, setLayer3] = useState(false);
  const [mapSize, setMapSize] = useState<MapSize>('fit');
  // The width the map's frame leaves it, and the height the screen leaves it
  // below the header — read off a ruler the stylesheet makes that wide, since
  // the frame's own height follows the drawing — so "Fit" can size it to both.
  const [measureFrame, frameWidth] = useElementWidth(true);
  const [mapRuler, frameHeight] = useElementWidth(true);
  // The frame itself, so a map wider than it opens scrolled to its middle.
  const frame = useRef<HTMLDivElement | null>(null);
  const mapFrame = useCallback(
    (node: HTMLDivElement | null) => {
      frame.current = node;
      const stop = measureFrame(node);
      return () => {
        frame.current = null;
        stop();
      };
    },
    [measureFrame],
  );
  const vlans = useClientVlans(id);
  const wiring = colorBy === 'cableType';
  // The signal-flow and interconnect diagram: every link drawn by the kind of
  // signal it carries — picture, sound, control, network — rather than by the
  // medium it is made of. A per-session choice like the wiring map, and the two
  // are one setting, so only one is on at a time.
  const signal = colorBy === 'signal';
  // The two per-session choices read as the one thing they are on screen: which
  // of the four pictures is drawn. Nothing about the stored state changed, so a
  // saved view still carries only what it always did.
  const mode: ViewMode = layer3 ? 'layer3' : wiring ? 'wiring' : signal ? 'signal' : 'topology';
  const chooseMode = (next: ViewMode) => {
    setLayer3(next === 'layer3');
    setColorBy(next === 'wiring' ? 'cableType' : next === 'signal' ? 'signal' : 'medium');
  };

  const currentView = views.data?.views.find((view) => view.id === viewId);
  const arrangement =
    changed ?? (currentView === undefined ? EVERYTHING : arrangementOf(currentView));
  const { scope, roomIds, media, passthrough, runStates, positions } = arrangement;
  const setArrangement = setChanged;

  const topology = useMemo(
    () =>
      tree.data === undefined
        ? null
        : layer3
          ? buildL3Topology(tree.data, vlans.data?.vlans ?? [], {
              propertyId: scope === WHOLE_CLIENT ? null : scope,
              pictures,
            })
          : buildTopology(tree.data, connections.data?.connections ?? [], {
              propertyId: scope === WHOLE_CLIENT ? null : scope,
              roomIds,
              media,
              passthrough,
              runStates,
              colorBy,
              wlans: wlans.data?.wlans ?? [],
              positions,
              pictures,
            }),
    [
      tree.data,
      connections.data,
      scope,
      roomIds,
      media,
      passthrough,
      runStates,
      colorBy,
      wlans.data,
      layer3,
      vlans.data,
      positions,
      pictures,
    ],
  );
  // The downloads carry the map's key in the drawing; the page draws it
  // without, since the key is listed beside the map (`withoutKey`).
  const svg = topology === null ? '' : topologySvg(topology);
  const onScreen = useMemo(() => (topology === null ? null : withoutKey(topology)), [topology]);
  const screenSvg = onScreen === null ? '' : topologySvg(onScreen);
  // The scale "Fit" draws the map at, and whether that differs from its own
  // size — when it does not, the two choices are the same picture.
  const fitted =
    onScreen === null ? 1 : fitScale(onScreen, { width: frameWidth, height: frameHeight });
  const resizable = fitted !== 1;
  const mapScale = mapSize === 'fit' ? fitted : 1;
  // A map the frame scrolls (drawn at its own size) opens with the
  // head of its hierarchy — the topmost device, the internet above the gateway
  // — in the middle of the frame, rather than at its empty top-left corner:
  // once it is measured, and again whenever another picture is drawn (the size,
  // the scope, a filter, a saved view, or the links arriving after the
  // devices). Arranging devices by hand is not another picture, so a drag never
  // scrolls the frame away.
  const measured = frameWidth > 0 && frameHeight > 0;
  const picture = JSON.stringify([
    measured,
    mapSize,
    mode,
    scope,
    roomIds,
    media,
    passthrough,
    runStates,
    topology?.nodes.length,
    topology?.edges.length,
  ]);
  const head = topology?.nodes.toSorted((a, b) => a.y - b.y || a.x - b.x)[0];
  const drawingWidth = topology?.width ?? 0;
  const headX = head === undefined ? drawingWidth / 2 : head.x + head.w / 2;
  const centredFor = useRef('');
  // The drawing's own box, whose width says when the fitted map is laid out.
  const surface = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const box = frame.current;
    const drawing = surface.current;
    if (!measured || box === null || drawing === null || centredFor.current === picture) {
      return;
    }
    centredFor.current = picture;
    const fittedWidth = drawingWidth * mapScale;
    const centre = () => {
      const spare = box.scrollWidth - box.clientWidth;
      if (spare > 0) {
        // The drawing sits between the frame's paddings, which scroll with it.
        const inset = (box.scrollWidth - fittedWidth) / 2;
        const left = inset + headX * mapScale - box.clientWidth / 2;
        box.scrollLeft = Math.min(spare, Math.max(0, left));
      }
    };
    centre();
    // The drawing's box can take its fitted width a frame or more after it is
    // drawn (while the page's stylesheet is still arriving, the SVG keeps its
    // own size); center it again once it has, then stop listening.
    if (typeof ResizeObserver === 'undefined') {
      return;
    }
    const settled = new ResizeObserver(() => {
      if (Math.abs(drawing.getBoundingClientRect().width - fittedWidth) < 1) {
        centre();
        settled.disconnect();
      }
    });
    settled.observe(drawing);
    return () => {
      settled.disconnect();
    };
  }, [picture, measured, drawingWidth, headX, mapScale]);
  const index = useMemo(
    () => (tree.data === undefined ? null : indexClient(tree.data)),
    [tree.data],
  );
  const peekFor = (target: PeekTarget | null) =>
    index === null || target === null
      ? null
      : peekAt(index, connections.data?.connections ?? [], target);
  const openedPeek = peekFor(opened);
  const hoveredPeek = peekFor(hovered?.target ?? null);
  // One markup object per drawing: React resets the inline SVG whenever this
  // object changes, which would detach a node mid-click on every refetch.
  const markup = useMemo(() => ({ __html: screenSvg }), [screenSvg]);
  const refocusNode = useRef<string | null>(null);
  useEffect(() => {
    const idToFocus = refocusNode.current;
    if (idToFocus === null) {
      return;
    }
    refocusNode.current = null;
    const anchor = surface.current?.querySelector<HTMLElement>(
      `a[data-node-id="${CSS.escape(idToFocus)}"]`,
    );
    anchor?.focus();
  }, [markup]);

  const rooms = useMemo(() => {
    const found: { id: string; label: string }[] = [];
    if (tree.data !== undefined) {
      const properties =
        scope === WHOLE_CLIENT
          ? tree.data.properties
          : tree.data.properties.filter((entry) => entry.property.id === scope);
      walkProperties(properties, (room, context) => {
        found.push({ id: room.room.id, label: context.path.join(' › ') });
      });
    }
    return found;
  }, [tree.data, scope]);

  const setFilters = (patch: Partial<Arrangement>) => {
    setArrangement({ ...arrangement, ...patch });
  };

  /**
   * Drag a device to arrange the map by hand. The map is one SVG document
   * rather than a React element per node, so the drag is the pointer pattern
   * the floor-plan pins already use (`PlanView`): press on a node's own anchor,
   * follow the pointer on the window so it may leave the small shape, and write
   * the place it was let go of. A press that never moved writes nothing, so a
   * tap still opens the node's panel. The layer-3 map lays devices out in the
   * subnet band they are addressed in, where a place of one's own would say
   * something untrue, so it is not draggable.
   */
  const dragNode = (event: ReactPointerEvent<HTMLDivElement>) => {
    const anchor =
      event.target instanceof Element ? event.target.closest<HTMLElement>('a[data-node-id]') : null;
    const nodeId = anchor?.dataset['nodeId'] ?? null;
    const node = topology?.nodes.find((entry) => entry.id === nodeId);
    const scale = unitsPerPixel(event.currentTarget, topology?.width ?? 0);
    if (layer3 || node === undefined || nodeId === null || scale === null || event.button !== 0) {
      return;
    }
    const startX = event.clientX;
    const startY = event.clientY;
    dragged.current = false;
    const place = (at: PointerEvent) => {
      setFilters({
        positions: {
          ...positions,
          [nodeId]: movedPosition(
            node,
            (at.clientX - startX) * scale,
            (at.clientY - startY) * scale,
          ),
        },
      });
    };
    const move = (at: PointerEvent) => {
      dragged.current = true;
      place(at);
    };
    const end = (at: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      if (dragged.current) {
        place(at);
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
  };

  /**
   * Keyboard and single-pointer alternative to dragging a device node
   * (WCAG 2.2 SC 2.5.7). Ignored on Layer 3, where subnet bands decide layout.
   */
  const nudgeNode = (nodeId: string, dx: number, dy: number) => {
    const node = topology?.nodes.find((entry) => entry.id === nodeId);
    if (layer3 || node === undefined) {
      return;
    }
    setFilters({
      positions: {
        ...positions,
        [nodeId]: movedPosition(node, dx, dy),
      },
    });
  };

  const resetNodePosition = (nodeId: string) => {
    if (positions[nodeId] === undefined) {
      return;
    }
    const next = Object.fromEntries(Object.entries(positions).filter(([key]) => key !== nodeId));
    setFilters({ positions: next });
  };

  const nudgeFocusedNode = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (layer3 || !(event.target instanceof Element)) {
      return;
    }
    const anchor = event.target.closest<HTMLElement>('a[data-node-id]');
    const nodeId = anchor?.dataset['nodeId'];
    if (nodeId === undefined) {
      return;
    }
    const step = TOPOLOGY_NUDGE_STEP * (event.shiftKey ? TOPOLOGY_NUDGE_SHIFT_MULTIPLIER : 1);
    const deltas: Readonly<Record<string, readonly [number, number]>> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    const delta = deltas[event.key];
    if (delta === undefined) {
      return;
    }
    event.preventDefault();
    refocusNode.current = nodeId;
    nudgeNode(nodeId, delta[0], delta[1]);
  };

  const nodeNudge =
    !layer3 && opened?.kind === 'item' ? (
      <NudgePad
        label={t('a11y.move_device')}
        onMove={(dx, dy) => {
          nudgeNode(opened.id, dx * TOPOLOGY_NUDGE_STEP, dy * TOPOLOGY_NUDGE_STEP);
        }}
        onReset={
          positions[opened.id] === undefined
            ? undefined
            : () => {
                resetNodePosition(opened.id);
              }
        }
      />
    ) : null;
  const roomLabel = (roomId: string) => rooms.find((room) => room.id === roomId)?.label ?? roomId;
  const toggleRoom = (roomId: string) => {
    setFilters({ roomIds: toggled(roomIds, roomId, !roomIds.includes(roomId)) });
  };
  const toggleMedium = (value: string) => {
    const medium = value as ConnectionMedium;
    setFilters({ media: toggled(media, medium, !media.includes(medium)) });
  };
  const toggleRunState = (value: string) => {
    const status = value as DropStatus;
    setFilters({ runStates: toggled(runStates, status, !runStates.includes(status)) });
  };

  /** How many nodes carry a place of their own, for the pill and the Reset button. */
  const arranged = Object.keys(positions).length;
  /** Back to the automatic layout; the filters are left alone. */
  const resetLayout = () => {
    setFilters({ positions: {} });
  };

  // The applied-filter pills: one per chosen room, link kind, run state, the
  // pass-through switch, and the manual layout, each able to drop just itself.
  const activeFilters: ActiveFilter[] = [
    ...roomIds.map((roomId) => ({
      id: `room:${roomId}`,
      label: `Room: ${roomLabel(roomId)}`,
      onRemove: () => {
        setFilters({ roomIds: roomIds.filter((entry) => entry !== roomId) });
      },
    })),
    ...media.map((medium) => ({
      id: `link:${medium}`,
      label: `Link: ${CONNECTION_MEDIUM_LABELS[medium]}`,
      onRemove: () => {
        setFilters({ media: media.filter((entry) => entry !== medium) });
      },
    })),
    ...runStates.map((status) => ({
      id: `run:${status}`,
      label: `Run: ${DROP_STATUS_LABELS[status]}`,
      onRemove: () => {
        setFilters({ runStates: runStates.filter((entry) => entry !== status) });
      },
    })),
    ...(passthrough
      ? [
          {
            id: 'passthrough',
            label: 'Pass through patch panels',
            onRemove: () => {
              setFilters({ passthrough: false });
            },
          },
        ]
      : []),
    ...(arranged === 0
      ? []
      : [
          {
            id: 'positions',
            label: `Arranged by hand: ${String(arranged)} ${arranged === 1 ? 'device' : 'devices'}`,
            onRemove: resetLayout,
          },
        ]),
  ];
  const clearFilters = () => {
    setFilters({ roomIds: [], media: [], runStates: [], passthrough: false, positions: {} });
  };

  const chooseView = (nextId: string) => {
    setViewId(nextId);
    setChanged(null);
    navigate(`/clients/${id}/topology${nextId === NO_VIEW ? '' : `?view=${nextId}`}`, {
      replace: true,
    });
  };

  const viewInput = (viewName: string) => ({
    name: viewName,
    propertyId: scope === WHOLE_CLIENT ? null : scope,
    roomIds: [...roomIds],
    media: [...media],
    passthrough,
    runStates: [...runStates],
    positions: { ...positions },
  });

  const failWith = (fallback: string) => (error: unknown) => {
    setProblem(describeFailure(error, fallback));
  };
  const saveView = (name: string, onSaved: () => void) => {
    setProblem(undefined);
    createView
      .mutateAsync(viewInput(name))
      .then(({ view }) => {
        onSaved();
        chooseView(view.id);
      })
      .catch(failWith('The view could not be saved'));
  };
  const updateCurrentView = (view: TopologyView) => {
    setProblem(undefined);
    updateView
      .mutateAsync({ id: view.id, patch: viewInput(view.name) })
      .catch(failWith('The view could not be updated'));
  };

  return (
    <QueryState
      query={client}
      what="client"
      render={({ client: data, path }) => (
        <>
          <Breadcrumb path={[...path, { type: 'client', id: data.id, name: 'Topology' }]} />
          <PageHeader
            title={t('client_page.topology_map')}
            help={
              <Help label={t('topology_page.the_topology_map')} guide={GUIDE_SECTIONS.topology}>
                <p>{t('topology_page.every_device_beneath_what_it')}</p>
              </Help>
            }
          />
          <QueriesState
            queries={[tree, connections, wlans, vlans]}
            what="map"
            render={() =>
              tree.data === undefined || topology === null || views.isLoading ? (
                <StatusMessage landing>{t('topology_page.loading_the_map')}</StatusMessage>
              ) : (
                <>
                  <EditorFrame
                    label={t('topology_page.topology_editor')}
                    canvasLabel="Topology map"
                    inspectorLabel="Selected device"
                    panelLabel="Map key"
                    // The row above the map: which picture, how much of the network,
                    // and, at its end, how it is seen and taken away.
                    toolbar={
                      <TopologyToolbar
                        mode={mode}
                        onMode={chooseMode}
                        scope={scope}
                        properties={tree.data.properties.map(({ property }) => property)}
                        onScope={(next) => {
                          // Another scope draws another set of devices, so a layout
                          // arranged for this one says nothing about it: back to the
                          // automatic layout, as the rooms go back to every room.
                          setArrangement({
                            scope: next,
                            roomIds: [],
                            media,
                            passthrough,
                            runStates,
                            positions: {},
                          });
                        }}
                        filters={
                          <>
                            <FilterMenu
                              label={t('property_page.rooms')}
                              options={rooms.map((room) => ({ value: room.id, label: room.label }))}
                              selected={roomIds}
                              onToggle={toggleRoom}
                              emptyLabel="No rooms yet."
                            />
                            <FilterMenu
                              label={t('item_links.links')}
                              options={CONNECTION_MEDIA.map((medium) => ({
                                value: medium,
                                label: CONNECTION_MEDIUM_LABELS[medium],
                              }))}
                              selected={media}
                              onToggle={toggleMedium}
                            />
                            <FilterMenu
                              label={t('topology_page.runs')}
                              options={DROP_STATUSES.map((status) => ({
                                value: status,
                                label: DROP_STATUS_LABELS[status],
                              }))}
                              selected={runStates}
                              onToggle={toggleRunState}
                            />
                          </>
                        }
                        passthrough={passthrough}
                        onPassthrough={(next) => {
                          setFilters({ passthrough: next });
                        }}
                        onResetLayout={arranged === 0 ? undefined : resetLayout}
                        size={resizable ? { value: mapSize, onChange: setMapSize } : undefined}
                        savedViews={
                          <SavedViews
                            views={views.data?.views ?? []}
                            current={currentView}
                            onApply={(view) => {
                              chooseView(view.id);
                            }}
                            onLeave={() => {
                              chooseView(NO_VIEW);
                            }}
                            onSave={savesViews ? saveView : undefined}
                            saving={createView.isPending}
                            onUpdate={changesViews ? updateCurrentView : undefined}
                            onDelete={changesViews ? setRemoving : undefined}
                          />
                        }
                        downloads={
                          <TopologyDownloads topology={topology} svg={svg} onProblem={setProblem} />
                        }
                      />
                    }
                    canvas={
                      <div className={styles['stage']}>
                        <ActiveFilters filters={activeFilters} onClear={clearFilters} />
                        {/* The height the frame may take, as the ruler's width
                        (see `mapRuler`): never seen, never in the layout. */}
                        <div ref={mapRuler} className={styles['ruler']} aria-hidden="true" />
                        {problem === undefined ? null : (
                          <p className={styles['error']} role="alert">
                            {problem}
                          </p>
                        )}
                        <div
                          ref={mapFrame}
                          className={`${surfaces['card'] ?? ''} ${styles['map'] ?? ''}`}
                        >
                          {topology.nodes.length === 0 ? (
                            <p className={styles['lead']}>
                              {t('topology_page.nothing_to_draw_yet_add')}
                            </p>
                          ) : (
                            // The anchors inside the SVG are the interactive parts (native links,
                            // keyboard reachable); this wrapper delegates for them: a click opens
                            // the node's panel here rather than leaving the map, and the pointer
                            // or focus on a node shows its facts in a popover.
                            // eslint-disable-next-line jsx-a11y/no-static-element-interactions -- delegation for native <a> elements
                            <div
                              ref={surface}
                              className={styles['image']}
                              // Fitted, the drawing is scaled to the frame; a drag
                              // still lands where it is let go (unitsPerPixel).
                              style={{
                                width: (onScreen?.width ?? topology.width) * mapScale,
                                height: (onScreen?.height ?? topology.height) * mapScale,
                              }}
                              onPointerDown={dragNode}
                              onKeyDown={nudgeFocusedNode}
                              onClick={(event) => {
                                const found = peekPlaceAt(event, MAP_NODE);
                                if (found === null) {
                                  return;
                                }
                                event.preventDefault();
                                // A drag that arranged the map is not also a tap on the node.
                                if (dragged.current) {
                                  dragged.current = false;
                                  return;
                                }
                                setHovered(null);
                                setOpened(found.target);
                              }}
                              onMouseOver={(event) => {
                                setHovered(peekPlaceAt(event, MAP_NODE));
                              }}
                              onMouseOut={() => {
                                setHovered(null);
                              }}
                              onFocus={(event) => {
                                setHovered(peekPlaceAt(event, MAP_NODE));
                              }}
                              onBlur={() => {
                                setHovered(null);
                              }}
                              // The markup is our own escaped SVG (shared/topology.ts), never user HTML.
                              dangerouslySetInnerHTML={markup}
                            />
                          )}
                          {hovered !== null && hoveredPeek !== null && opened === null ? (
                            <PeekCard peek={hoveredPeek} place={hovered} />
                          ) : null}
                        </div>
                      </div>
                    }
                    inspector={
                      wide && opened !== null && openedPeek !== null ? (
                        <div className={styles['inspector']}>
                          <div className={styles['inspector-head']}>
                            <p className={styles['inspector-title']}>{openedPeek.title}</p>
                            <button
                              className={`${buttons['ghost'] ?? ''} ${buttons['icon'] ?? ''} ${buttons['small'] ?? ''}`}
                              type="button"
                              aria-label={t('topology_page.close_the_inspector')}
                              onClick={() => {
                                setOpened(null);
                              }}
                            >
                              <Icon name="x" />
                            </button>
                          </div>
                          <PeekFacts peek={openedPeek} full />
                          {nodeNudge}
                        </div>
                      ) : undefined
                    }
                    panel={
                      <div className={styles['foot']}>
                        <p className={styles['note']}>
                          {t('topology_page.tally', topologyTally(topology))}
                          {topology.hidden > 0
                            ? `; ${String(topology.hidden)} ${topology.hidden === 1 ? 'link leaves' : 'links leave'} the rooms shown and ${topology.hidden === 1 ? 'is' : 'are'} not drawn`
                            : ''}
                          {topology.filtered > 0
                            ? `; ${String(topology.filtered)} ${topology.filtered === 1 ? 'link is' : 'links are'} left out by the filters`
                            : ''}
                          {topology.spares > 0
                            ? `; ${String(topology.spares)} spare ${topology.spares === 1 ? 'run' : 'runs'}`
                            : ''}
                          .
                        </p>
                        {/* One key for every mode, holding what the map actually
                        draws: the cable types, the signal families, or the
                        media in use — never every medium the product knows
. */}
                        <ul className={styles['legend']} aria-label={t('topology_page.legend')}>
                          {topology.legend.length === 0 ? (
                            <li className={styles['key']}>
                              {wiring ? 'No runs to key yet' : 'No links to key yet'}
                            </li>
                          ) : (
                            topology.legend.map((row) => (
                              <li key={row.label} className={styles['key']}>
                                <span
                                  className={styles['swatch']}
                                  style={swatchLine(row)}
                                  aria-hidden="true"
                                />
                                {row.label}
                              </li>
                            ))
                          )}
                        </ul>
                      </div>
                    }
                  />
                  {!wide && opened !== null && openedPeek !== null ? (
                    <Sheet
                      title={openedPeek.title}
                      onClose={() => {
                        setOpened(null);
                      }}
                    >
                      <PeekFacts peek={openedPeek} full />
                      {nodeNudge}
                    </Sheet>
                  ) : null}
                  {removing === null ? null : (
                    <Sheet
                      title={t('topology_page.delete_view')}
                      onClose={() => {
                        setRemoving(null);
                      }}
                    >
                      <form
                        aria-label={t('topology_page.delete_view')}
                        onSubmit={(event) => {
                          event.preventDefault();
                          setProblem(undefined);
                          deleteView
                            .mutateAsync(removing.id)
                            .then(() => {
                              setRemoving(null);
                              if (removing.id === viewId) {
                                chooseView(NO_VIEW);
                              }
                            })
                            .catch(failWith('The view could not be deleted'));
                        }}
                      >
                        <p className={styles['confirm']}>
                          {t('topology_page.delete_the_view')}
                          {removing.name}
                          {t('topology_page.the_map_itself_is_not')}
                        </p>
                        <FormActions
                          submitLabel={t('topology_page.delete_view')}
                          pending={deleteView.isPending}
                          onCancel={() => {
                            setRemoving(null);
                          }}
                          error={problem}
                        />
                      </form>
                    </Sheet>
                  )}
                </>
              )
            }
          />
        </>
      )}
    />
  );
}
