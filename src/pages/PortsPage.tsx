// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  closestCenter,
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import { useMemo, useState } from 'react';
import {
  indexClient,
  PORT_SIDE_LABELS,
  portCapacity,
  tracePath,
} from '../../shared/connections.ts';
import { type Cassette, hasTransceiver, isPanel, panelCassettes } from '../../shared/item-types.ts';
import { identifierPath } from '../../shared/naming.ts';
import { portHistories } from '../../shared/port-history.ts';
import { portConnectionState } from '../../shared/port-state.ts';
import { itemPaths } from '../../shared/tree.ts';
import { portUsage } from '../../shared/unused-ports.ts';
import { vlanNamesByTag } from '../../shared/vlan.ts';
import { useHistory } from '../api/history.ts';
import {
  useClientTree,
  useConnections,
  useCreateConnection,
  useDeleteConnection,
  useItem,
  useUpdateItem,
} from '../api/hooks.ts';
import { describeApiFailure } from '../api/http.ts';
import { useVlans } from '../api/vlans.ts';
import { useMayWrite } from '../auth/session.ts';
import { Breadcrumb } from '../components/Breadcrumb.tsx';
import { ConfirmSheet } from '../components/ConfirmSheet.tsx';
import { EditorFrame, PanelsToggle } from '../components/EditorFrame.tsx';
import fields from '../components/form/fields.module.css';
import { ConnectForm } from '../components/forms/ConnectForm.tsx';
import {
  EMPTY_PORT_ROW,
  initialItemState,
  isPortRows,
  type PortRow,
  toItemInput,
} from '../components/forms/item-form-state.ts';
import { PortsTable } from '../components/forms/PortsTable.tsx';
import { findProperty, propertyItems } from '../components/forms/property-nodes.ts';
import { Help } from '../components/Help.tsx';
import { Icon } from '../components/Icon.tsx';
import { LinkEditSheet } from '../components/LinkEditSheet.tsx';
import { PageHeader } from '../components/PageHeader.tsx';
import { CassetteEditor } from '../components/ports/CassetteEditor.tsx';
import {
  parsePatchPortId,
  patchConnectionInput,
  patchTargetDevices,
} from '../components/ports/drag-patch.ts';
import { type PortHolder, portHolders } from '../components/ports/holders.ts';
import {
  type BulkChanges,
  applyBulk,
  clampRange,
  type PortRange,
  rangePorts,
} from '../components/ports/port-bulk.ts';
import { PortBulkEdit } from '../components/ports/PortBulkEdit.tsx';
import { PortFaceplate } from '../components/ports/PortFaceplate.tsx';
import { PortList } from '../components/ports/PortList.tsx';
import { type MenuPoint, PortMenu } from '../components/ports/PortMenu.tsx';
import {
  type SwitchTableApplyResult,
  SwitchTableSheet,
} from '../components/ports/SwitchTableSheet.tsx';
import { Section } from '../components/Section.tsx';
import { SegmentedControl } from '../components/SegmentedControl.tsx';
import { Sheet } from '../components/Sheet.tsx';
import { Toolbar, ToolbarSearch } from '../components/Toolbar.tsx';
import { TracePath } from '../components/TracePath.tsx';
import { DESKTOP_WIDTH_QUERY } from '../constants.ts';
import { useReportCurrentClient } from '../context/current-client.tsx';
import { GUIDE_SECTIONS } from '../docs/guide-sections.ts';
import { useDocumentTitle } from '../hooks/use-document-title.ts';
import { useEditorPanels } from '../hooks/use-editor-panels.ts';
import { useMediaQuery } from '../hooks/use-media-query.ts';
import { t } from '../i18n/index.ts';
import { sectionHref } from '../navigation.ts';
import buttons from '../styles/buttons.module.css';
import confirm from '../styles/confirm.module.css';
import surfaces from '../styles/surfaces.module.css';
import styles from './PortsPage.module.css';
import { QueriesState, QueryState } from './query-state.tsx';
import type { Connection } from '../../shared/schemas/connection.ts';
import type { Item } from '../../shared/schemas/item.ts';
import type { ClientTree } from '../../shared/schemas/responses.ts';
import type { Vlan } from '../../shared/schemas/vlan.ts';
import type { ProposedLink, ProposedPortUpdate } from '../../shared/switch-table.ts';

// Port management for a switch or patch panel: every numbered port at once
// (a filter narrows the list only when asked for), labels and VLANs edited
// in place and saved together, and links made or removed per port.

interface PortsPageProps {
  readonly id: string;
}

const FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'free', label: 'Free' },
  { key: 'used', label: 'In use' },
] as const;
type Filter = (typeof FILTERS)[number]['key'];

/** Pointer moves this far before a port drag starts, so a tap still opens the Link sheet. */
const PATCH_DRAG_DISTANCE = 6;

/** One row per port up to the device's capacity, seeded from what is recorded. */
function baseRows(item: Item, capacity: number): PortRow[] {
  const recorded = initialItemState(item.type, item).details['ports'];
  const known = isPortRows(recorded) ? recorded : [];
  return Array.from({ length: capacity }, (_, at) => {
    const number = String(at + 1);
    return known.find((row) => row.number === number) ?? { ...EMPTY_PORT_ROW, number };
  });
}

function hasContent(row: PortRow): boolean {
  return (
    row.label !== '' ||
    row.vlan !== '' ||
    row.connectedTo !== '' ||
    row.poe ||
    row.poeWatts !== '' ||
    row.connector !== '' ||
    row.speed !== '' ||
    row.duplex !== '' ||
    !row.enabled ||
    row.mode !== 'access' ||
    row.taggedVlans !== '' ||
    row.poeMode !== 'off' ||
    // A breakout port is worth keeping even when nothing else is set on it.
    (row.positions.trim() !== '' && Number(row.positions) > 1) ||
    // So is a port with a module in its cage.
    hasTransceiver(row.module)
  );
}

/** The port a link holds and what it says there, for the unlink confirm. */
interface HeldLink {
  readonly id: string;
  readonly port: number;
  readonly side: string;
  readonly text: string;
}

/** The table only offers unlink for links it drew from `holders`, so one is always found. */
function heldLink(holders: ReadonlyMap<number, PortHolder>, linkId: string): HeldLink {
  for (const [port, holder] of holders) {
    const link = holder.links.find((entry) => entry.id === linkId);
    if (link !== undefined) {
      return { id: linkId, port, side: link.side, text: holder.text };
    }
  }
  throw new Error(`Link ${linkId} is not on any port of this device`);
}

function matches(row: PortRow, holder: PortHolder | undefined, search: string): boolean {
  const needle = search.trim().toLowerCase();
  if (needle === '') {
    return true;
  }
  return [row.number, row.label, row.vlan, row.connectedTo, holder?.text ?? ''].some((text) =>
    text.toLowerCase().includes(needle),
  );
}

interface PortsEditorProps {
  readonly item: Item;
  readonly tree: ClientTree;
  readonly connections: readonly Connection[];
  /** The property's VLAN table: the tag cells suggest it and the faceplate names it. */
  readonly vlans: readonly Vlan[];
}

function PortsEditor({ item, tree, connections, vlans }: PortsEditorProps) {
  const index = useMemo(() => indexClient(tree), [tree]);
  const path = useMemo(() => identifierPath(itemPaths(tree).get(item.id) ?? []), [tree, item.id]);
  const update = useUpdateItem(item.id);
  const create = useCreateConnection(tree.client.id);
  const remove = useDeleteConnection();
  // A field seat edits a device's ports, which are its facts, and makes, edits,
  // and removes no link between devices. A link's routes are asked by their
  // shape, as the faceplate stands before one is chosen.
  const mayWrite = useMayWrite();
  const links = mayWrite({ method: 'POST', path: `/api/clients/${tree.client.id}/connections` });
  // Pasting a switch's table saves its ports' facts; the links it proposes
  // beside them are offered only where a link may be made.
  const pastes = mayWrite({ method: 'PATCH', path: `/api/items/${item.id}` });
  const changesLinks =
    mayWrite({ method: 'PATCH', path: '/api/connections/:id' }) &&
    mayWrite({ method: 'DELETE', path: '/api/connections/:id' });
  const [draft, setDraft] = useState<ReadonlyMap<string, PortRow>>(new Map());
  // Which ports the list shows; until one is picked, the ports in use to read
  // and every port to edit.
  const [picked, setPicked] = useState<Filter | null>(null);
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState(false);
  const [pastingTable, setPastingTable] = useState(false);
  const [linkingPort, setLinkingPort] = useState<number | null>(null);
  const [tracingPort, setTracingPort] = useState<number | null>(null);
  const [unlinking, setUnlinking] = useState<HeldLink | null>(null);
  // The port whose Connect/Disconnect menu is open, and where.
  const [menu, setMenu] = useState<{ port: number; at: MenuPoint } | null>(null);
  // The link whose details are being edited from a port's menu, by id.
  const [editingLink, setEditingLink] = useState<string | null>(null);
  // The bulk-edit range and the anchor a Shift-click extends from.
  const [range, setRange] = useState<PortRange | null>(null);
  const [anchor, setAnchor] = useState<number | null>(null);
  // The reason a port drag could not be patched, spoken to the user.
  const [patchProblem, setPatchProblem] = useState<string | null>(null);
  const patchSensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: PATCH_DRAG_DISTANCE } }),
    useSensor(KeyboardSensor),
  );
  const patchTargets = useMemo(
    () => patchTargetDevices(index, connections, item.id),
    [index, connections, item.id],
  );
  const history = useHistory({ type: 'item', id: item.id });
  const portTimeline = useMemo(
    () => portHistories(history.data?.changes ?? []),
    [history.data?.changes],
  );
  const switchPropertyItems = useMemo(() => {
    const propertyId = index.placements.get(item.id)?.propertyId;
    return propertyId === undefined ? [] : propertyItems(findProperty(tree, propertyId));
  }, [index, item.id, tree]);
  const wide = useMediaQuery(DESKTOP_WIDTH_QUERY);
  const canPatch = links && patchTargets.length > 0;
  // Only while there are devices in reach drawn beside the faceplate to hide.
  const panels = useEditorPanels(wide && canPatch && !editing);
  const capacity = portCapacity(item);
  if (capacity === null) {
    return (
      <>
        <PageHeader title={item.name} />
        <div className={surfaces['empty']}>
          <p>{t('ports_page.this_device_has_no_numbered')}</p>
        </div>
      </>
    );
  }

  const holders = portHolders(item, index, connections);
  const editedLink = connections.find((connection) => connection.id === editingLink);
  // How the device's ports split — free, run landed but not linked, never used
  // — from the same port-state rule the faceplate colors use.
  const linkedPorts = new Set<number>();
  const landedPorts = new Set<number>();
  for (let port = 1; port <= capacity; port += 1) {
    const state = portConnectionState(index, connections, item, port);
    if (state === 'complete' || state === 'incomplete') {
      linkedPorts.add(port);
    } else if (state === 'landed') {
      landedPorts.add(port);
    }
  }
  const filter = picked ?? (editing || holders.size === 0 ? 'all' : 'used');
  const usage = portUsage(capacity, linkedPorts, landedPorts);
  const recorded = baseRows(item, capacity);
  const rows = recorded.map((row) => draft.get(row.number) ?? row);
  // Out of Edit mode the list is what is recorded: an edit shown there before it
  // is saved reads as one that has been.
  const visible = (editing ? rows : recorded).filter((row) => {
    const holder = holders.get(Number(row.number));
    if (filter === 'free' && holder !== undefined) {
      return false;
    }
    if (filter === 'used' && holder === undefined) {
      return false;
    }
    return matches(row, holder, search);
  });
  const dirty = draft.size > 0;
  const save = () => {
    const state = initialItemState(item.type, item);
    update.mutate(
      toItemInput({
        ...state,
        details: { ...state.details, ports: rows.filter((row) => hasContent(row)) },
      }),
      {
        onSuccess: () => {
          setDraft(new Map());
        },
      },
    );
  };
  const closeSheet = () => {
    setLinkingPort(null);
  };
  // The cassettes a modular panel is built of are saved into the same details
  // JSON the ports live in, so they travel with an edit and drive the panel's
  // capacity (portCapacity reads them).
  const saveCassettes = (cassettes: readonly Cassette[]) => {
    const state = initialItemState(item.type, item);
    update.mutate(
      toItemInput({ ...state, details: { ...state.details, cassettes: [...cassettes] } }),
    );
  };
  // Write a bulk edit into the same per-port draft a single edit uses, so Save
  // ports and Discard changes carry the range with the rest.
  const applyBulkEdit = (changes: BulkChanges) => {
    if (range === null) {
      return;
    }
    const ports = new Set(rangePorts(range));
    setDraft((previous) => {
      const next = new Map(previous);
      for (const row of rows) {
        if (ports.has(Number(row.number))) {
          next.set(row.number, applyBulk(row, changes));
        }
      }
      return next;
    });
  };
  const selectedPorts = range === null ? undefined : new Set(rangePorts(range));
  // Setting the range from the steppers moves the anchor to its start, so a
  // later Shift-click grows the same range rather than one from a stale point.
  const changeRange = (next: PortRange | null) => {
    setRange(next);
    setAnchor(next?.from ?? null);
  };
  // Backspace or Delete on a held port, and Disconnect on its menu, ask to
  // unlink what holds it — the same confirm the table's Unlink button opens,
  // never a silent delete. A panel port carrying a front patch and a rear run
  // is asked about its first; the table names each side.
  const askToUnlink = (port: number) => {
    const holder = holders.get(port);
    const link = holder?.links[0];
    if (holder === undefined || link === undefined) {
      return;
    }
    setUnlinking({ id: link.id, port, side: link.side, text: holder.text });
  };
  // A port dragged onto another port makes the link the Link form would,
  // through the same create path; an illegal target is spoken, not made.
  const onPatchDragEnd = (event: DragEndEvent) => {
    setPatchProblem(null);
    const over = event.over?.id;
    if (over === undefined) {
      return;
    }
    const from = parsePatchPortId(String(event.active.id));
    const to = parsePatchPortId(String(over));
    if (from === null || to === null) {
      return;
    }
    const result = patchConnectionInput(index, connections, from, to);
    if ('reason' in result) {
      setPatchProblem(result.reason);
      return;
    }
    create.mutate(result.input);
  };

  const faceplate = (
    <PortFaceplate
      path={path}
      item={item}
      capacity={capacity}
      holders={holders}
      vlanNames={vlanNamesByTag(vlans)}
      index={index}
      connections={connections}
      history={portTimeline}
      selected={selectedPorts}
      patch={canPatch}
      onMenu={
        links || changesLinks
          ? (port, at) => {
              setMenu({ port, at });
            }
          : undefined
      }
      onRemove={changesLinks ? askToUnlink : undefined}
      onSelect={(port, extend) => {
        // The first Shift-click anchors a bulk-edit range, the next grows it; a
        // plain press links a free port (or a panel port with a free side) or
        // traces a held one, exactly as before.
        if (extend) {
          const start = anchor ?? port;
          setAnchor(start);
          setRange(clampRange(start, port, capacity));
          return;
        }
        const holder = holders.get(port);
        if (links && (holder === undefined || holder.open)) {
          setLinkingPort(port);
        } else if (holder !== undefined) {
          setTracingPort(port);
        }
      }}
    />
  );
  const patchPalette = canPatch ? (
    <Section
      title={t('ports_page.devices_in_reach')}
      help={
        <Help label={t('ports_page.patch_to_a_device_within')} guide={GUIDE_SECTIONS.ports}>
          <p>{t('ports_page.drag_a_port_onto_another')}</p>
        </Help>
      }
    >
      {patchProblem === null ? null : (
        <p className={styles['patch-error']} role="alert">
          {patchProblem}
        </p>
      )}
      <ul className={styles['patch-targets']} aria-label={t('ports_page.patch_to_a_device_within')}>
        {patchTargets.map((target) => (
          <li key={target.id}>
            <span className={styles['patch-target-name']}>{target.name}</span>
            <PortFaceplate
              item={target}
              capacity={portCapacity(target) ?? 0}
              holders={portHolders(target, index, connections)}
              vlanNames={vlanNamesByTag(vlans)}
              index={index}
              connections={connections}
              compact
              patch
            />
          </li>
        ))}
      </ul>
    </Section>
  ) : undefined;
  const applySwitchTable = async (
    portUpdates: readonly ProposedPortUpdate[],
    proposedLinks: readonly ProposedLink[],
  ): Promise<SwitchTableApplyResult> => {
    const errors: string[] = [];
    let portsUpdated = 0;
    let linksCreated = 0;

    if (portUpdates.length > 0) {
      const patches = new Map(portUpdates.map((entry) => [String(entry.port), entry.patch]));
      const merged = baseRows(item, capacity).map((row) => {
        const patch = patches.get(row.number);
        return patch === undefined ? row : { ...row, ...patch };
      });
      const state = initialItemState(item.type, item);
      try {
        await update.mutateAsync(
          toItemInput({
            ...state,
            details: { ...state.details, ports: merged.filter((row) => hasContent(row)) },
          }),
        );
        portsUpdated = portUpdates.length;
        setDraft((previous) => {
          const next = new Map(previous);
          for (const key of patches.keys()) {
            next.delete(key);
          }
          return next;
        });
      } catch (error) {
        errors.push(t('switch_table.port_updates_failed', { reason: describeApiFailure(error) }));
      }
    }

    for (const link of proposedLinks) {
      try {
        await create.mutateAsync(link.input);
        linksCreated += 1;
      } catch (error) {
        errors.push(
          t('switch_table.link_failed', {
            port: link.localPort,
            device: link.remoteItemName,
            reason: describeApiFailure(error),
          }),
        );
      }
    }

    return { portsUpdated, linksCreated, errors };
  };

  // What the device's ports are doing, and what can be done to all of them.
  const heading = (
    <PageHeader
      title={
        <>
          {item.name} {t('ports_page.ports')}
        </>
      }
      lead={
        <>
          {holders.size} {t('completeness.of')} {capacity} {t('ports_page.ports_in_use')}{' '}
          {usage.neverUsed} {t('ports_page.free')}
          {usage.landedNotLinked > 0
            ? ` · ${String(usage.landedNotLinked)} with a run landed, not linked`
            : ''}
        </>
      }
      // Which side of a panel is which is worth knowing once, not on every
      // visit, so it sits behind the help icon.
      help={
        isPanel(item.type) ? (
          <Help label={t('ports_page.the_two_sides_of_a')} guide={GUIDE_SECTIONS.patchPanels}>
            <p>
              {PORT_SIDE_LABELS.front} {t('ports_page.faces_the_devices_and_the')}{' '}
              {PORT_SIDE_LABELS.rear} {t('ports_page.is_where_runs_land_one')}
            </p>
          </Help>
        ) : undefined
      }
      actions={
        <>
          {wide && canPatch && !editing ? <PanelsToggle panels={panels} inHeader /> : null}
          {isPanel(item.type) || !pastes ? null : (
            <button
              className={buttons['secondary']}
              type="button"
              onClick={() => {
                setPastingTable(true);
              }}
            >
              <Icon name="clipboard" />
              {t('switch_table.paste_table')}
            </button>
          )}
          <button
            className={editing ? buttons['primary'] : buttons['secondary']}
            type="button"
            aria-pressed={editing}
            onClick={() => {
              setEditing((was) => !was);
            }}
          >
            <Icon name={editing ? 'check' : 'pencil'} />
            {editing ? 'Done editing' : 'Edit ports'}
          </button>
        </>
      }
    />
  );
  // Edits made and not yet sent, with the two things to do about them: under the
  // table while it is typed in, and over the list once it is not.
  const unsaved =
    editing || dirty ? (
      <>
        {update.isError ? (
          <p className={fields['error']} role="alert">
            {update.error.message}
          </p>
        ) : null}
        <div className={styles['footer']}>
          {editing ? null : (
            <p className={styles['unsaved']} role="status">
              {t('ports_page.edits_not_saved')}
            </p>
          )}
          {dirty ? (
            <button
              className={buttons['secondary']}
              type="button"
              onClick={() => {
                setDraft(new Map());
              }}
            >
              {t('ports_page.discard_changes')}
            </button>
          ) : null}
          <button
            className={buttons['primary']}
            type="button"
            disabled={!dirty || update.isPending}
            onClick={save}
          >
            {update.isPending ? 'Saving…' : 'Save ports'}
          </button>
        </div>
      </>
    ) : null;
  // What is on each port: a list to read, and in Edit mode the table to type in.
  const table = (
    <Section title={t('ports_page.port_table')} count={visible.length}>
      <Toolbar
        label={t('ports_page.port_table_toolbar')}
        // The ports' own short IDs, said once for all of them rather than in every row.
        end={<code className={styles['paths']}>{`${path}/1–${String(capacity)}`}</code>}
      >
        <SegmentedControl
          label={t('ports_page.show_ports')}
          value={filter}
          onChange={setPicked}
          options={FILTERS.map((entry) => ({ value: entry.key, label: entry.label }))}
        />
        <ToolbarSearch
          label={t('ports_page.filter_ports')}
          placeholder={t('ports_page.filter_by_label_vlan_or')}
          value={search}
          onChange={setSearch}
        />
      </Toolbar>
      {editing ? (
        <>
          {isPanel(item.type) ? (
            <CassetteEditor
              cassettes={panelCassettes(item.details)}
              onSave={saveCassettes}
              pending={update.isPending}
            />
          ) : null}
          <PortBulkEdit
            capacity={capacity}
            range={range}
            onRangeChange={changeRange}
            vlans={vlans}
            onApply={applyBulkEdit}
          />
          <PortsTable
            rows={visible}
            holders={holders}
            vlans={vlans}
            onChange={(row) => {
              setDraft((previous) => new Map(previous).set(row.number, row));
            }}
            onLink={links ? setLinkingPort : undefined}
            onUnlink={
              changesLinks
                ? (linkId) => {
                    setUnlinking(heldLink(holders, linkId));
                  }
                : undefined
            }
            onTrace={setTracingPort}
          />
          {unsaved}
        </>
      ) : (
        <>
          {unsaved}
          <PortList
            rows={visible}
            holders={holders}
            panel={isPanel(item.type)}
            vlanNames={vlanNamesByTag(vlans)}
            onLink={links ? setLinkingPort : undefined}
            onTrace={setTracingPort}
          />
        </>
      )}
    </Section>
  );
  // The list stands right under the faceplate, in its column beside the devices
  // in reach; while editing, the table has the whole width below.

  return (
    <>
      {heading}
      <DndContext
        sensors={patchSensors}
        collisionDetection={closestCenter}
        onDragEnd={onPatchDragEnd}
      >
        <EditorFrame
          label={t('ports_page.ports_editor')}
          canvasLabel="Port faceplate"
          paletteLabel={t('ports_page.devices_in_reach')}
          // The device's own faceplate leads on a phone; what it can be
          // patched to follows it rather than pushing it down the page.
          canvasFirst
          // A faceplate is as wide as its ports; the palette stands beside it
          // rather than across the screen.
          fit={editing}
          panels={panels}
          // While the table is being edited it stands right under the faceplate.
          palette={editing ? undefined : patchPalette}
          canvas={
            editing ? (
              faceplate
            ) : (
              <div className={styles['ports']}>
                {faceplate}
                {table}
              </div>
            )
          }
        />
      </DndContext>
      {editing ? table : null}
      {menu === null ? null : (
        <PortMenu
          port={menu.port}
          at={menu.at}
          canConnect={(() => {
            const holder = holders.get(menu.port);
            return links && (holder === undefined || holder.open);
          })()}
          canEdit={changesLinks ? (holders.get(menu.port)?.links.length ?? 0) === 1 : false}
          canDisconnect={changesLinks ? (holders.get(menu.port)?.links.length ?? 0) > 0 : false}
          onConnect={() => {
            setMenu(null);
            setLinkingPort(menu.port);
          }}
          onEdit={() => {
            setMenu(null);
            setEditingLink(holders.get(menu.port)?.links[0]?.id ?? null);
          }}
          onDisconnect={() => {
            setMenu(null);
            askToUnlink(menu.port);
          }}
          onClose={() => {
            setMenu(null);
          }}
        />
      )}
      {editedLink === undefined ? null : (
        <LinkEditSheet
          connection={editedLink}
          index={index}
          fromItemId={item.id}
          onClose={() => {
            setEditingLink(null);
          }}
        />
      )}
      {unlinking === null ? null : (
        <ConfirmSheet
          title={`Unlink port ${String(unlinking.port)}?`}
          groupLabel={`Confirm unlinking port ${String(unlinking.port)}`}
          confirmLabel={t('item_links.unlink')}
          onConfirm={() => {
            remove.mutate(unlinking.id);
            setUnlinking(null);
          }}
          onClose={() => {
            setUnlinking(null);
          }}
        >
          <p className={confirm['text']}>
            {t('ports_page.this_removes_the_link_on')} {unlinking.port}
            {unlinking.side === '' ? '' : ` (${sideLabel(unlinking.side)})`}:{' '}
            <strong>{unlinking.text}</strong>
            {t('item_links.this_cannot_be_undone')}
          </p>
        </ConfirmSheet>
      )}
      {tracingPort === null ? null : (
        <Sheet
          title={`Trace port ${String(tracingPort)}`}
          onClose={() => {
            setTracingPort(null);
          }}
        >
          <p className={styles['hint']}>
            <code>
              {path}/{tracingPort}
            </code>
          </p>
          <TracePath hops={tracePath(index, connections, item.id, tracingPort)} />
        </Sheet>
      )}
      {pastingTable ? (
        <SwitchTableSheet
          switchItem={item}
          capacity={capacity}
          currentRows={baseRows(item, capacity)}
          index={index}
          connections={connections}
          propertyItems={switchPropertyItems}
          offersLinks={links}
          onApply={applySwitchTable}
          onClose={() => {
            setPastingTable(false);
          }}
        />
      ) : null}
      {linkingPort === null ? null : (
        <Sheet
          title={`Link port ${String(linkingPort)}`}
          onClose={closeSheet}
          initialFocus="first-field"
        >
          <p className={styles['hint']}>
            <code>
              {path}/{linkingPort}
            </code>
          </p>
          <ConnectForm
            index={index}
            connections={connections}
            from={item}
            fromPort={linkingPort}
            mutation={create}
            onSaved={closeSheet}
            onCancel={closeSheet}
          />
        </Sheet>
      )}
    </>
  );
}

/** "A side" / "B side" for a panel's side, or the raw word for anything else. */
function sideLabel(side: string): string {
  return side === 'front' || side === 'rear' ? PORT_SIDE_LABELS[side] : side;
}

export function PortsPage({ id }: PortsPageProps) {
  const item = useItem(id);
  const clientId = item.data?.path[0]?.id ?? null;
  const propertyId = item.data?.path[1]?.id ?? null;
  useReportCurrentClient(clientId);
  const tree = useClientTree(clientId);
  const connections = useConnections(clientId);
  const vlans = useVlans(propertyId);
  useDocumentTitle(item.data === undefined ? undefined : `${item.data.item.name} ports`);

  return (
    <QueryState
      query={item}
      what="device"
      render={({ item: data, path }) => (
        <>
          <Breadcrumb
            path={[...path, { type: 'item', id: data.id, name: 'Ports' }]}
            back={sectionHref('item', data.id, 'connections')}
          />
          <QueriesState
            queries={[tree, connections, vlans]}
            what="port map"
            render={() =>
              tree.data === undefined ? null : (
                <PortsEditor
                  item={data}
                  tree={tree.data}
                  connections={connections.data?.connections ?? []}
                  vlans={vlans.data?.vlans ?? []}
                />
              )
            }
          />
        </>
      )}
    />
  );
}
