// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useMemo, useState } from 'react';
import { Link } from 'wouter';
import {
  childrenOffPort,
  type ConnectionView,
  describeConnection,
  indexClient,
  portCapacity,
  occupiedPorts,
  type TraceHop,
  tracePath,
  viewConnection,
} from '../../shared/connections.ts';
import { isPanel, type Port } from '../../shared/item-types.ts';
import { poeFigure } from '../../shared/poe.ts';
import { useCreateConnection, useDeleteConnection } from '../api/hooks.ts';
import { useMayWrite } from '../auth/session.ts';
import { t } from '../i18n/index.ts';
import { nodeHref } from '../navigation.ts';
import buttons from '../styles/buttons.module.css';
import confirm from '../styles/confirm.module.css';
import surfaces from '../styles/surfaces.module.css';
import { ColorSwatch } from './ColorSwatch.tsx';
import { ConfirmSheet } from './ConfirmSheet.tsx';
import { ConnectForm } from './forms/ConnectForm.tsx';
import { Icon } from './Icon.tsx';
import styles from './ItemLinks.module.css';
import { LinkEditSheet } from './LinkEditSheet.tsx';
import { PanelSchedule } from './PanelSchedule.tsx';
import { portHolders } from './ports/holders.ts';
import { PortFaceplate } from './ports/PortFaceplate.tsx';
import { RowAction } from './RowAction.tsx';
import { Section } from './Section.tsx';
import { Sheet } from './Sheet.tsx';
import { TracePath } from './TracePath.tsx';
import type { Connection } from '../../shared/schemas/connection.ts';
import type { Item } from '../../shared/schemas/item.ts';
import type { ClientTree } from '../../shared/schemas/responses.ts';

// What a device is joined to, seen from that device. Both ends of a link
// show it, each from their own side. A switch or patch panel also shows how
// many of its ports are taken and leads to its port map.

/** A space a line never breaks at: what holds a row's "·" to the words before it. */
const NO_BREAK = '\u00A0';

interface ItemLinksProps {
  readonly item: Item;
  readonly tree: ClientTree | undefined;
  readonly connections: readonly Connection[];
}

/** The link's description with the other device's name as a link to its page. */
function withDeviceLink(view: ConnectionView) {
  const text = describeConnection(view);
  const at = text.indexOf(view.otherName);
  if (at === -1) {
    return text;
  }
  return (
    <>
      {text.slice(0, at)}
      <Link href={nodeHref('item', view.otherId)}>{view.otherName}</Link>
      {text.slice(at + view.otherName.length)}
    </>
  );
}

export function ItemLinks({ item, tree, connections }: ItemLinksProps) {
  const index = useMemo(() => (tree === undefined ? null : indexClient(tree)), [tree]);
  const create = useCreateConnection(tree?.client.id ?? '');
  const remove = useDeleteConnection();
  // A field seat traces links and makes, edits, and removes none.
  const mayWrite = useMayWrite();
  const changes = (id: string): boolean =>
    mayWrite({ method: 'PATCH', path: `/api/connections/${id}` }) &&
    mayWrite({ method: 'DELETE', path: `/api/connections/${id}` });
  const [tracing, setTracing] = useState<{ title: string; hops: TraceHop[] } | null>(null);
  const [selectedPort, setSelectedPort] = useState<number | null>(null);
  const [clearing, setClearing] = useState<{ ids: readonly string[]; label: string } | null>(null);
  // The link whose details are being edited, by id.
  const [editing, setEditing] = useState<string | null>(null);
  if (index === null) {
    return null;
  }
  const views = connections
    .filter((connection) => connection.a.itemId === item.id || connection.b.itemId === item.id)
    .map((connection) => viewConnection(index, connection, item.id));
  const editingLink = connections.find((connection) => connection.id === editing);
  const capacity = portCapacity(item);
  const taken = capacity === null ? 0 : occupiedPorts(index, connections, item.id).size;
  const poe = poeFigure(item);
  const holders = portHolders(item, index, connections);
  const portRows: readonly Port[] = Array.isArray(item.details['ports'])
    ? (item.details['ports'] as Port[])
    : [];
  const selectedRow =
    selectedPort === null ? undefined : portRows.find((row) => row.number === selectedPort);
  const selectedHolder = selectedPort === null ? undefined : holders.get(selectedPort);
  const selectedChildren =
    selectedPort === null ? [] : childrenOffPort(index, item.id, selectedPort);

  // A trace starts at a numbered port: this device's, or the far end's when
  // this one has none (an access point); a mesh or VPN link is just its ends.
  const traceFor = (view: (typeof views)[number]): TraceHop[] => {
    if (view.localPort !== null) {
      return tracePath(index, connections, item.id, view.localPort);
    }
    if (view.otherPort !== null) {
      // Walked from the far end: turn it round so this device comes first.
      const hops = tracePath(index, connections, view.otherId, view.otherPort);
      return hops[0]?.itemId === item.id ? hops : hops.toReversed();
    }
    return [
      {
        itemId: item.id,
        itemName: item.name,
        port: null,
        side: null,
        dropLabel: null,
        roomName: null,
      },
      {
        itemId: view.otherId,
        itemName: view.otherName,
        port: null,
        side: null,
        dropLabel: null,
        roomName: null,
      },
    ];
  };

  return (
    <>
      {editingLink === undefined ? null : (
        <LinkEditSheet
          connection={editingLink}
          index={index}
          fromItemId={item.id}
          onClose={() => {
            setEditing(null);
          }}
        />
      )}
      {tracing === null ? null : (
        <Sheet
          title={t('item_links.cable_trace')}
          onClose={() => {
            setTracing(null);
          }}
        >
          <p className={styles['line']}>{tracing.title}</p>
          <TracePath hops={tracing.hops} />
        </Sheet>
      )}
      {selectedPort === null ? null : (
        <Sheet
          title={`Port ${String(selectedPort)}`}
          onClose={() => {
            setSelectedPort(null);
          }}
        >
          <dl className={styles['port-props']}>
            <div className={styles['port-prop']}>
              <dt>{t('item_links.label')}</dt>
              <dd>
                {selectedRow?.label === undefined || selectedRow.label === ''
                  ? '—'
                  : selectedRow.label}
              </dd>
            </div>
            <div className={styles['port-prop']}>
              <dt>{t('devices_connections_panel.vlan')}</dt>
              <dd>
                {selectedRow?.vlan === undefined || selectedRow.vlan === ''
                  ? '—'
                  : selectedRow.vlan}
              </dd>
            </div>
            <div className={styles['port-prop']}>
              <dt>{t('item_links.poe')}</dt>
              <dd>{selectedRow?.poe === true ? 'Yes' : 'No'}</dd>
            </div>
            <div className={styles['port-prop']}>
              <dt>{t('item_links.poe_w')}</dt>
              <dd>{selectedRow?.poeWatts ?? '—'}</dd>
            </div>
            <div className={styles['port-prop']}>
              <dt>{t('item_links.connected')}</dt>
              <dd>
                {selectedHolder === undefined
                  ? selectedRow?.connectedTo === undefined || selectedRow.connectedTo === ''
                    ? 'Nothing connected'
                    : selectedRow.connectedTo
                  : selectedHolder.text}
              </dd>
            </div>
          </dl>
          <div className={styles['port-actions']}>
            {selectedHolder?.ends.map((end) =>
              end.itemId === null ? null : (
                <Link
                  key={end.linkId ?? end.itemId}
                  href={nodeHref('item', end.itemId)}
                  className={buttons['secondary']}
                  onClick={() => {
                    setSelectedPort(null);
                  }}
                >
                  <Icon name="device" />
                  <span>{end.name}</span>
                  {end.color ? <ColorSwatch color={end.color} /> : null}
                </Link>
              ),
            )}
            {selectedChildren.map((child) => (
              <Link
                key={`child-${child.id}`}
                href={nodeHref('item', child.id)}
                className={buttons['secondary']}
                onClick={() => {
                  setSelectedPort(null);
                }}
              >
                <Icon name="device" />
                <span>
                  {child.name} {t('item_links.off_this_port')}
                </span>
              </Link>
            ))}
            <Link
              href={`/items/${item.id}/ports`}
              className={buttons['secondary']}
              onClick={() => {
                setSelectedPort(null);
              }}
            >
              <Icon name="grid" />
              <span>{t('item_links.manage_ports')}</span>
            </Link>
          </div>
        </Sheet>
      )}
      {clearing === null ? null : (
        <ConfirmSheet
          title={clearing.ids.length > 1 ? 'Clear all links?' : `Unlink ${clearing.label}?`}
          groupLabel="Confirm removing links"
          confirmLabel={clearing.ids.length > 1 ? 'Clear all' : 'Unlink'}
          disabled={remove.isPending}
          onConfirm={() => {
            for (const id of clearing.ids) {
              remove.mutate(id);
            }
            setClearing(null);
          }}
          onClose={() => {
            setClearing(null);
          }}
        >
          <p className={confirm['text']}>
            {t('attachments.this_removes')}{' '}
            {clearing.ids.length > 1 ? (
              <strong>{clearing.label}</strong>
            ) : (
              <>
                {t('item_links.the_link_to')} <strong>{clearing.label}</strong>
              </>
            )}{' '}
            {t('item_links.on')} {item.name}
            {t('item_links.this_cannot_be_undone')}
          </p>
        </ConfirmSheet>
      )}
      {capacity === null ? null : (
        <Section title={t('item_links.ports')} count={capacity}>
          <div className={`${surfaces['card'] ?? ''} ${styles['ports'] ?? ''}`}>
            <PortFaceplate
              item={item}
              capacity={capacity}
              holders={holders}
              index={index}
              connections={connections}
              compact
              onSelect={setSelectedPort}
            />
            <p className={styles['line']}>
              {taken} {t('completeness.of')} {capacity} {t('item_links.ports_in_use')}
              {poe === null ? null : (
                <>
                  <br />
                  {t('item_links.poe_2')} {poe}
                </>
              )}
            </p>
            <Link href={`/items/${item.id}/ports`} className={buttons['secondary']}>
              <Icon name="grid" />
              <span>{t('item_links.manage_ports')}</span>
            </Link>
          </div>
        </Section>
      )}
      {isPanel(item.type) && tree !== undefined ? (
        <PanelSchedule panel={item} tree={tree} connections={connections} />
      ) : null}
      <Section
        title={t('item_links.links')}
        count={views.length}
        addLabel={t('item_links.add_link')}
        addForm={(close) => (
          <ConnectForm
            index={index}
            connections={connections}
            from={item}
            mutation={create}
            onSaved={close}
            onCancel={close}
          />
        )}
      >
        {views.length === 0 ? (
          <div className={surfaces['empty']}>
            <Icon name="info" size="1.5rem" />
            <p>{t('item_links.no_links_yet_add_one')}</p>
          </div>
        ) : (
          <>
            <ul className={surfaces['rows']} aria-label={t('item_links.links')}>
              {views.map((view) => (
                <li key={view.id} className={surfaces['row']}>
                  <div className={`${surfaces['row-text'] ?? ''} ${styles['text'] ?? ''}`}>
                    <p className={styles['line']}>
                      {view.color === null ? null : (
                        <>
                          <ColorSwatch color={view.color} />{' '}
                        </>
                      )}
                      {withDeviceLink(view)}
                      {/* Each "·" is held to the words before it (a no-break
                          space), so a narrow row breaks after it and never
                          starts a line with it. */}
                      {view.groupNote === '' ? null : (
                        <span className={styles['tag']}>
                          {NO_BREAK}· {view.groupNote}
                        </span>
                      )}
                      {view.overLength ? (
                        <span className={styles['warn']}>
                          {NO_BREAK}
                          {t('item_links.over_length')}
                        </span>
                      ) : null}
                      {/* A cord too short for the rack units between its ends. */}
                      {view.shortCord === '' ? null : (
                        <span className={styles['warn']}>
                          {NO_BREAK}
                          {t('item_links.cord')} {view.shortCord}
                        </span>
                      )}
                    </p>
                    {view.notes === '' ? null : <p className={styles['notes']}>{view.notes}</p>}
                  </div>
                  {/* The row's own actions together at its end, not spread across it. */}
                  <div className={surfaces['row-actions']}>
                    <button
                      className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
                      type="button"
                      aria-label={`Trace ${view.otherName}`}
                      onClick={() => {
                        setTracing({ title: describeConnection(view), hops: traceFor(view) });
                      }}
                    >
                      {t('item_links.trace')}
                    </button>
                    {changes(view.id) ? (
                      <>
                        <RowAction
                          kind="edit"
                          label={`Edit link to ${view.otherName}`}
                          onClick={() => {
                            setEditing(view.id);
                          }}
                        />
                        <RowAction
                          kind="remove"
                          label={`Unlink ${view.otherName}`}
                          onClick={() => {
                            setClearing({ ids: [view.id], label: view.otherName });
                          }}
                        />
                      </>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
            {views.length > 1 && views.every((view) => changes(view.id)) ? (
              <div className={styles['clear']}>
                <button
                  className={`${buttons['ghost'] ?? ''} ${buttons['small'] ?? ''}`}
                  type="button"
                  onClick={() => {
                    setClearing({
                      ids: views.map((view) => view.id),
                      label: `all ${String(views.length)} links`,
                    });
                  }}
                >
                  <Icon name="trash" />
                  <span>{t('item_links.clear_all')}</span>
                </button>
              </div>
            ) : null}
          </>
        )}
      </Section>
    </>
  );
}
