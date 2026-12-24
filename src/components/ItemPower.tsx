// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useMemo, useState } from 'react';
import { Link } from 'wouter';
import { capacityBand } from '../../shared/capacity.ts';
import { type ClientIndex, indexClient } from '../../shared/connections.ts';
import {
  describeOutlet,
  feedOf,
  freeOutlets,
  isPowerSource,
  outletCapacity,
  outletRows,
  type PowerLoad,
  powerLoadFigure,
  sourceCandidates,
  sourceLoad,
} from '../../shared/power.ts';
import { capacityMark } from '../../shared/status-marks.ts';
import { useCreatePowerFeed, useDeletePowerFeed } from '../api/power.ts';
import { useMayWrite } from '../auth/session.ts';
import { t } from '../i18n/index.ts';
import { nodeHref } from '../navigation.ts';
import buttons from '../styles/buttons.module.css';
import confirm from '../styles/confirm.module.css';
import surfaces from '../styles/surfaces.module.css';
import { Wheel } from './Charts.tsx';
import { ConfirmSheet } from './ConfirmSheet.tsx';
import { PowerForm } from './forms/PowerForm.tsx';
import { Icon } from './Icon.tsx';
import styles from './ItemPower.module.css';
import { Section, SectionAction } from './Section.tsx';
import { Sheet } from './Sheet.tsx';
import { StatusMark } from './StatusMark.tsx';
import type { Item } from '../../shared/schemas/item.ts';
import type { OutletRow, PowerFeed, PowerFeedView } from '../../shared/schemas/power.ts';
import type { ClientTree } from '../../shared/schemas/responses.ts';

// What powers a device, seen from that device. A UPS, PDU, or power strip
// shows its outlets and what each one feeds; every device shows the outlet
// it draws from. Both ends of a feed show it, each from their own side.

interface ItemPowerProps {
  readonly item: Item;
  readonly tree: ClientTree | undefined;
  readonly feeds: readonly PowerFeedView[];
}

/** The feed being pulled, named for the confirm. */
interface Pulling {
  readonly id: string;
  readonly label: string;
}

/**
 * The outlet rows to show: the declared ones, or, for a source whose outlet
 * count is blank, the ones in use plus the next free one, so a strip that
 * never said how many outlets it has can still take another cord.
 */
function shownOutlets(
  index: ClientIndex,
  feeds: readonly PowerFeed[],
  item: Item,
): readonly OutletRow[] {
  const rows = outletRows(index, feeds, item.id);
  if (!isPowerSource(item.type) || outletCapacity(item) !== null) {
    return rows;
  }
  const next = freeOutlets(index, feeds, item.id)[0];
  return next === undefined
    ? rows
    : [...rows, { outlet: next, feedId: null, fedItemId: null, fedName: '' }];
}

/**
 * A source's load: the watts its devices draw against what it can supply, drawn
 * as the same gauge the dashboard's PoE budget uses, with the figure in words
 * beside it and a capacity mark for its state.
 */
function LoadGauge({ load }: { readonly load: PowerLoad }) {
  const figure = powerLoadFigure(load);
  if (figure === null) {
    return null;
  }
  const capacity = load.capacity?.watts ?? null;
  return (
    <div className={styles['load']}>
      <p className={styles['line']}>
        <strong>{t('item_power.load')}</strong> {figure}{' '}
        {capacity === null ? null : (
          <StatusMark mark={capacityMark(capacityBand(load.drawn, capacity))} as="chip" />
        )}
      </p>
      {capacity === null ? null : (
        <Wheel
          title={t('item_power.power_drawn_of_its_capacity')}
          slices={[{ label: 'Drawn', value: load.drawn }]}
          outOf={capacity}
          centre={{ value: String(load.drawn), label: `of ${String(capacity)} W` }}
          emptyText={t('item_power.nothing_it_powers_records_a')}
        />
      )}
    </div>
  );
}

export function ItemPower({ item, tree, feeds }: ItemPowerProps) {
  const index = useMemo(() => (tree === undefined ? null : indexClient(tree)), [tree]);
  const rows = useMemo(() => feeds.map((view) => view.feed), [feeds]);
  const create = useCreatePowerFeed(tree?.client.id ?? '');
  const remove = useDeletePowerFeed();
  // Plugging in and unplugging are the power feeds' writes, which a field seat
  // does not make: it reads what powers what.
  const mayWrite = useMayWrite();
  const plugs = mayWrite({
    method: 'POST',
    path: `/api/clients/${tree?.client.id ?? ''}/power`,
  });
  const [connecting, setConnecting] = useState<{ outlet: number | null } | null>(null);
  const [pulling, setPulling] = useState<Pulling | null>(null);
  if (index === null) {
    return null;
  }
  const source = isPowerSource(item.type);
  const outlets = shownOutlets(index, rows, item);
  const fed = feedOf(rows, item.id);
  const sourceName = fed === undefined ? '' : (index.items.get(fed.sourceItemId)?.name ?? '');
  const canConnect = sourceCandidates(index, rows, item.id).length > 0;
  const inUse = outlets.filter((row) => row.feedId !== null).length;
  const load = sourceLoad(index, rows, item.id);

  return (
    <Section title={t('item_power.power')} count={source ? inUse : undefined}>
      {connecting === null ? null : (
        <Sheet
          title={t('item_power.connect_power')}
          onClose={() => {
            setConnecting(null);
          }}
          initialFocus="first-field"
        >
          <PowerForm
            index={index}
            feeds={rows}
            item={item}
            outlet={connecting.outlet}
            mutation={create}
            onSaved={() => {
              setConnecting(null);
            }}
            onCancel={() => {
              setConnecting(null);
            }}
          />
        </Sheet>
      )}
      {pulling === null ? null : (
        <ConfirmSheet
          title={t('item_power.disconnect_power')}
          groupLabel="Confirm disconnecting power"
          confirmLabel={t('item_power.disconnect')}
          disabled={remove.isPending}
          onConfirm={() => {
            remove.mutate(pulling.id);
            setPulling(null);
          }}
          onClose={() => {
            setPulling(null);
          }}
        >
          <p className={confirm['text']}>
            {t('item_power.this_unplugs')} <strong>{pulling.label}</strong>
            {t('item_power.the_outlet_is_free_again')}
          </p>
        </ConfirmSheet>
      )}
      <div className={styles['fed']}>
        <p className={styles['line']}>
          {fed === undefined ? (
            'Nothing recorded as powering this device.'
          ) : (
            <>
              {t('item_power.fed_by')}{' '}
              <Link href={nodeHref('item', fed.sourceItemId)}>{sourceName}</Link>{' '}
              {`outlet ${String(fed.outlet)}`}
            </>
          )}
        </p>
        {fed === undefined || !plugs ? null : (
          <button
            className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
            type="button"
            aria-label={`Disconnect ${item.name}`}
            onClick={() => {
              setPulling({ id: fed.id, label: describeOutlet(sourceName, fed.outlet) });
            }}
          >
            {t('item_power.disconnect')}
          </button>
        )}
      </div>
      {plugs && fed === undefined ? (
        <SectionAction>
          <button
            className={`${buttons['accent'] ?? ''} ${buttons['small'] ?? ''}`}
            type="button"
            disabled={!canConnect}
            onClick={() => {
              setConnecting({ outlet: null });
            }}
          >
            <Icon name="plus" />
            {t('item_power.connect_power')}
          </button>
        </SectionAction>
      ) : null}
      {load === null ? null : <LoadGauge load={load} />}
      {source ? (
        <div className={`${surfaces['scroll'] ?? ''} ${styles['scroll'] ?? ''}`}>
          <table className={surfaces['table']} aria-label={t('item_power.outlets')}>
            <thead>
              <tr>
                <th scope="col">{t('item_power.outlet')}</th>
                <th scope="col">{t('item_power.feeds')}</th>
                {plugs ? (
                  <th scope="col">
                    <span className={surfaces['visually-hidden']}>{t('item_power.action')}</span>
                  </th>
                ) : null}
              </tr>
            </thead>
            <tbody>
              {outlets.map((row) => (
                <tr key={row.outlet}>
                  <td className={styles['number']}>{row.outlet}</td>
                  <td>
                    {row.fedItemId === null ? (
                      <span className={styles['muted']}>{t('charts.free')}</span>
                    ) : (
                      <Link href={nodeHref('item', row.fedItemId)}>{row.fedName}</Link>
                    )}
                  </td>
                  {plugs ? (
                    <td className={styles['action']}>
                      {row.feedId === null ? (
                        <button
                          className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
                          type="button"
                          aria-label={`Connect outlet ${String(row.outlet)}`}
                          onClick={() => {
                            setConnecting({ outlet: row.outlet });
                          }}
                        >
                          {t('item_power.connect')}
                        </button>
                      ) : (
                        <button
                          className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
                          type="button"
                          aria-label={`Disconnect outlet ${String(row.outlet)}`}
                          onClick={() => {
                            setPulling({
                              id: row.feedId ?? '',
                              label: `${row.fedName} from ${describeOutlet(item.name, row.outlet)}`,
                            });
                          }}
                        >
                          {t('item_power.disconnect')}
                        </button>
                      )}
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </Section>
  );
}
