// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { Link } from 'wouter';
import { ACTIVITY_DAYS } from '../../shared/constants.ts';
import { formatFigure } from '../../shared/number-format.ts';
import { isArchived } from '../../shared/schemas/client.ts';
import { useClients, useCreateClient, useOverview } from '../api/hooks.ts';
import { ShowArchived } from '../components/Archive.tsx';
import { Bars, ChartCard, Columns, Wheel } from '../components/Charts.tsx';
import { ClientTable } from '../components/ClientTable.tsx';
import { PinnedStrip } from '../components/Favourites.tsx';
import { ClientForm } from '../components/forms/ClientForm.tsx';
import { History } from '../components/History.tsx';
import { Icon } from '../components/Icon.tsx';
import { LocationCards } from '../components/LocationCards.tsx';
import { PageHeader } from '../components/PageHeader.tsx';
import { PageLayout } from '../components/PageLayout.tsx';
import { Section } from '../components/Section.tsx';
import { SegmentedControl } from '../components/SegmentedControl.tsx';
import { GetStarted } from '../components/starter/GetStarted.tsx';
import { type Stat, StatList } from '../components/Summary.tsx';
import { useReportCurrentClient } from '../context/current-client.tsx';
import { useDocumentTitle } from '../hooks/use-document-title.ts';
import { t } from '../i18n/index.ts';
import surfaces from '../styles/surfaces.module.css';
import styles from './ClientsPage.module.css';
import {
  activityPoints,
  cableCentre,
  cableNote,
  cableSlices,
  CHART_CARDS,
  gapHref,
  gapLines,
  gaugeCentre,
  gaugeNote,
  pendingTotals,
  propertySlices,
  topClients,
  totals,
  typeSlices,
} from './dashboard.ts';
import { QueryState } from './query-state.tsx';
import type { Overview } from '../../shared/schemas/overview.ts';
import type { ClientListEntry } from '../../shared/schemas/responses.ts';

interface DashboardProps {
  readonly overview: Overview;
  readonly clients: readonly ClientListEntry[];
}

function Tiles({ stats, busy }: { readonly stats: Stat[]; readonly busy: boolean }) {
  return (
    <section
      className={`${surfaces['panel'] ?? ''} ${styles['overview'] ?? ''}`}
      aria-label={t('clients_page.across_every_client')}
      aria-busy={busy}
    >
      <StatList stats={stats} />
    </section>
  );
}

/**
 * The dashboard's shape while its figures load: the tiles and the cards at
 * their final size, so the page keeps its length when the figures land.
 */
function DashboardPending() {
  return (
    <>
      <Tiles stats={pendingTotals()} busy />
      <div className={styles['charts-frame']}>
        <div className={styles['charts']} aria-busy="true">
          {CHART_CARDS.map((card) => (
            <ChartCard key={card.title} title={card.title} wide={card.wide ?? false}>
              <div className={styles['pending']} />
            </ChartCard>
          ))}
        </div>
      </div>
    </>
  );
}

/**
 * What is missing a detail across every client, each line the way to its
 * list. It sits beside the clients, since it is work to do rather than a
 * figure to look at.
 */
function NeedsAttention({ overview }: { readonly overview: Overview | undefined }) {
  const gaps = overview === undefined ? [] : gapLines(overview);
  let body = <div className={styles['pending']} aria-busy="true" />;
  if (gaps.length > 0) {
    body = (
      <ul className={styles['gaps']} aria-label={t('clients_page.what_is_missing_a_detail')}>
        {gaps.map((gap) => (
          <li key={gap.kind}>
            <Link className={styles['gap']} href={gapHref(gap.kind)}>
              <Icon name={gap.icon} size="1rem" />
              {gap.text}
              <Icon name="chevron-right" size="1rem" className={styles['gap-end']} />
            </Link>
          </li>
        ))}
      </ul>
    );
  } else if (overview !== undefined) {
    body = (
      <p className={styles['all-set']}>
        <Icon name="check" size="1rem" />
        {t('attention_page.every_device_run_and_property')}
      </p>
    );
  }
  return <Section title={t('attention_page.needs_attention')}>{body}</Section>;
}

/** The drawings across every client: what there is, how it splits, how full, how busy. */
function Dashboard({ overview, clients }: DashboardProps) {
  // The day the activity chart ends on: the one the page opened on.
  const [now] = useState(() => Date.now());
  const properties = overview.business + overview.residential;
  return (
    <>
      <Tiles stats={totals(overview)} busy={false} />
      <div className={styles['charts-frame']}>
        <div className={styles['charts']}>
          <ChartCard title={t('client_page.properties')}>
            <Wheel
              title={t('clients_page.properties_by_kind')}
              slices={propertySlices(overview)}
              centre={{
                value: formatFigure(properties),
                label: properties === 1 ? 'property' : 'properties',
              }}
              emptyText={t('sidebar_nav.no_properties_yet')}
            />
          </ChartCard>
          <ChartCard title={t('summary.devices_by_type')}>
            <Wheel
              title={t('clients_page.devices_and_parts_by_type')}
              slices={typeSlices(overview)}
              centre={{
                value: formatFigure(overview.items),
                label: overview.items === 1 ? 'device' : 'devices',
              }}
              emptyText={t('summary.no_devices_recorded_yet')}
            />
          </ChartCard>
          <ChartCard title={t('panel_schedule.cable')} note={cableNote(overview)}>
            <Wheel
              title={t('clients_page.cable_drops_by_cable_type')}
              slices={cableSlices(overview)}
              centre={cableCentre(overview)}
              emptyText={t('clients_page.no_cable_drops_yet')}
            />
          </ChartCard>
          <ChartCard
            title={t('clients_page.switch_ports')}
            note={gaugeNote(overview.switchPorts, 'ports carry a link or a run')}
          >
            <Wheel
              title={t('clients_page.switch_ports_in_use')}
              slices={[{ label: 'In use', value: overview.switchPorts.used }]}
              outOf={overview.switchPorts.capacity}
              centre={gaugeCentre(overview.switchPorts, 'ports')}
              emptyText={t('clients_page.no_switch_has_its_ports')}
            />
          </ChartCard>
          <ChartCard
            title={t('clients_page.rack_space')}
            note={gaugeNote(
              overview.rackUnits,
              `rack units taken across ${formatFigure(overview.racks)} ${overview.racks === 1 ? 'rack' : 'racks'}`,
            )}
          >
            <Wheel
              title={t('clients_page.rack_units_in_use')}
              slices={[{ label: 'In use', value: overview.rackUnits.used }]}
              outOf={overview.rackUnits.capacity}
              centre={gaugeCentre(overview.rackUnits, 'units')}
              emptyText={t('clients_page.no_rack_has_its_height')}
            />
          </ChartCard>
          <ChartCard
            title={t('clients_page.poe_in_use')}
            note={gaugeNote(overview.poeWatts, 'W of PoE budget in use')}
          >
            <Wheel
              title={t('clients_page.poe_watts_in_use')}
              slices={[{ label: 'In use', value: overview.poeWatts.used }]}
              outOf={overview.poeWatts.capacity}
              centre={gaugeCentre(overview.poeWatts, 'W')}
              emptyText={t('clients_page.no_switch_has_a_poe')}
            />
          </ChartCard>
          {/* Wide, because the row is a client's name and a figure, and a name
            needs the room to be read. */}
          <ChartCard title={t('clients_page.devices_per_client')} wide>
            <Bars
              title={t('clients_page.clients_by_devices_and_parts')}
              unit="devices"
              bars={topClients(clients).map((client) => ({
                key: client.id,
                label: (
                  <Link href={`/clients/${client.id}`} data-tooltip={client.name}>
                    {client.name}
                  </Link>
                ),
                value: client.summary.items,
              }))}
              emptyText={t('summary.no_devices_recorded_yet')}
            />
          </ChartCard>
          <ChartCard
            title={t('clients_page.activity')}
            note={`Changes per day, last ${String(ACTIVITY_DAYS)} days`}
            wide="full"
          >
            <Columns
              title={`Changes per day over the last ${String(ACTIVITY_DAYS)} days`}
              points={activityPoints(overview, now)}
              unit="changes"
            />
          </ChartCard>
        </div>
      </div>
    </>
  );
}

export function ClientsPage() {
  useReportCurrentClient(null);
  useDocumentTitle('Clients');
  const clients = useClients();
  const overview = useOverview();
  const create = useCreateClient();
  const [listMode, setListMode] = useState('table');
  // Archived clients stay out of the list until asked for.
  const [showArchived, setShowArchived] = useState(false);
  // The way the clients are seen, on the list's own toolbar.
  const all = clients.data?.clients ?? [];
  // With no client at all there is nothing to see one way or another.
  const tools =
    all.length === 0 ? undefined : (
      <>
        <SegmentedControl
          label={t('clients_page.client_view')}
          value={listMode}
          onChange={setListMode}
          options={[
            { value: 'table', label: 'Table', icon: 'table' },
            { value: 'cards', label: 'Cards', icon: 'grid' },
          ]}
        />
        <ShowArchived pressed={showArchived} onChange={setShowArchived} />
      </>
    );
  const live = all.filter((client) => !isArchived(client));
  const listed = showArchived ? all : live;
  const archivedCount = all.length - live.length;
  const nothingListed =
    archivedCount > 0 && !showArchived
      ? `Every client is archived — turn on Show archived to see ${String(archivedCount)}.`
      : 'No clients yet — add the first one to start mapping a site.';

  return (
    <>
      <PageHeader title={t('breadcrumb.clients')} />
      {/* The guided path to a first documented site, and the sample client. */}
      <GetStarted />
      <PageLayout
        aside={
          <>
            {/* The places this account starred and viewed lately, on this device. */}
            <PinnedStrip />
            {/* Left out when the figures could not be read: they say so themselves. */}
            {overview.isError ? null : <NeedsAttention overview={overview.data} />}
            <Section title={t('clients_page.recent_changes')}>
              <History scope={null} />
            </Section>
          </>
        }
      >
        <Section
          title={t('sidebar_nav.all_clients')}
          count={clients.data === undefined ? undefined : listed.length}
          addLabel={t('get_started.add_client')}
          addForm={(close) => (
            <ClientForm
              mutation={create}
              submitLabel={t('get_started.add_client')}
              onSaved={close}
              onCancel={close}
            />
          )}
        >
          <QueryState
            query={clients}
            what="client list"
            render={() =>
              listMode === 'cards' ? (
                <LocationCards
                  type="client"
                  ids={listed.map((entry) => entry.id)}
                  tools={tools}
                  emptyText={nothingListed}
                />
              ) : (
                <ClientTable tools={tools} clients={listed} emptyText={nothingListed} />
              )
            }
          />
        </Section>
        {/* After the clients: the page is opened to go to one, and on a phone the
            drawings were a long scroll to get past first. */}
        <Section title={t('summary.at_a_glance')}>
          {overview.isPending ? (
            <DashboardPending />
          ) : (
            <QueryState
              query={overview}
              what="overview"
              // The figures leave archived clients out, so the chart beside them
              // does too.
              render={(data) => <Dashboard overview={data} clients={live} />}
            />
          )}
        </Section>
      </PageLayout>
    </>
  );
}
