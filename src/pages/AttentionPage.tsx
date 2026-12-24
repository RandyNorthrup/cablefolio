// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useEffect, useState } from 'react';
import {
  ATTENTION_RECORD_DAYS,
  ATTENTION_WARRANTY_DAYS,
  VERIFY_STALE_MONTHS,
} from '../../shared/constants.ts';
import { nodeHref } from '../../shared/navigation.ts';
import {
  ATTENTION_GAPS,
  BACKUPS_HREF,
  type AttentionGap,
  type AttentionList,
  type Attention,
} from '../../shared/schemas/attention.ts';
import { useAttention } from '../api/hooks.ts';
import { ShowArchived } from '../components/Archive.tsx';
import { Icon } from '../components/Icon.tsx';
import { nodeIcon } from '../components/node-kinds.ts';
import { NodeList } from '../components/NodeList.tsx';
import { PageHeader } from '../components/PageHeader.tsx';
import { Section } from '../components/Section.tsx';
import { ShowMore, usePagedRows } from '../components/ShowMore.tsx';
import { ATTENTION_PAGE_ROWS } from '../constants.ts';
import { useDocumentTitle } from '../hooks/use-document-title.ts';
import { t } from '../i18n/index.ts';
import surfaces from '../styles/surfaces.module.css';
import styles from './AttentionPage.module.css';
import { GAP_ANCHORS } from './dashboard.ts';
import { QueryState } from './query-state.tsx';
import search from './SearchPage.module.css';

// The page behind the dashboard's "Needs attention" counts: one list per
// gap, each row a link to the page where the missing detail can be added.
// A count on the dashboard links here at its own list; the page is empty
// only when nothing is missing.

interface GapSection {
  readonly title: string;
  /** Why the gap matters, and what closes it. */
  readonly why: string;
}

const SECTIONS: Readonly<Record<AttentionGap, GapSection>> = {
  devicesWithoutIp: {
    title: 'Network devices without an IP address',
    why: 'A device with no address is found by walking, not by reaching for it. Open each and record its IP.',
  },
  warrantyEndingSoon: {
    title: `Warranties ending within ${String(ATTENTION_WARRANTY_DAYS)} days, or ended`,
    why: 'A failure after the warranty is the client’s cost. Quote the renewal or the replacement before it lapses; retire what is gone.',
  },
  pastSupportEnd: {
    title: 'Devices past end of support',
    why: 'No more firmware means no more security fixes. Plan the replacement, or mark the device retired once it is out.',
  },
  dropsWithoutFarEnd: {
    title: 'Active runs with no far end',
    why: 'A run that goes nowhere carries no link. Set the device or room it lands at.',
  },
  dropsWithoutLength: {
    title: 'Runs without a length',
    why: 'Lengths add up to the cable a site holds; without them the totals undercount.',
  },
  propertiesWithoutAddress: {
    title: 'Properties without an address',
    why: 'Without an address there is no map and no directions to the site.',
  },
  propertiesUnplaced: {
    title: 'Addresses the map could not place',
    why: 'The address as typed found no point on the map. Check the spelling, or add the city and postal code.',
  },
  dropsNeverTested: {
    title: 'Active runs never tested',
    why: 'A run nobody has certified may not carry what it was pulled for. Test it and record the date, the result, and the measured length.',
  },
  dropsFailedTest: {
    title: 'Runs that failed their last test',
    why: 'A failed run needs re-terminating or re-pulling. Fix it, test again, and record the new result.',
  },
  dropsMarginalTest: {
    title: 'Runs marginal on their last test',
    why: 'A marginal run passed only within the tester’s limits — headroom is thin. Re-terminate or re-route it, or record a clean re-test.',
  },
  duplicateIps: {
    title: 'Devices sharing an IP address',
    why: 'Two devices on one address is a clash on site or a stale record. Check which one really holds it and correct the other.',
  },
  devicesOutOfSubnet: {
    title: 'Addresses outside every subnet',
    why: 'The device’s address is in none of the subnets its VLAN table records. Either the address is a typo, or the subnet it belongs to is not written down yet.',
  },
  portsOnUnknownVlans: {
    title: 'VLAN tags not in the property’s table',
    why: 'A port or WAN link carries a tag the property’s VLAN table does not list. Add the VLAN to the table, or correct the tag on the device.',
  },
  recordsExpiringSoon: {
    title: `Records expiring within ${String(ATTENTION_RECORD_DAYS)} days`,
    why: 'An SSL certificate, domain, license, or contract about to lapse is an outage waiting to happen. Renew it, then set the new expiry on the record.',
  },
  recordsExpired: {
    title: 'Records that have already expired',
    why: 'A lapsed certificate or domain may already be failing on site. Renew it and record the new date, or remove the record if it is gone for good.',
  },
  portsFree: {
    title: 'Switches and panels with free ports',
    why: 'Free ports are room to grow. Each device shows how many of its ports carry no link, so you can plan where the next device lands.',
  },
  portsLandedNotLinked: {
    title: 'Ports with a run landed but nothing linked',
    why: 'A keystone is punched down but no device is patched in — pulled cable doing no work. Patch a device onto it, or note why it waits.',
  },
  portsNeverUsed: {
    title: 'Ports never used',
    why: 'A port that has never carried a link or a run may be spare capacity worth knowing, or a switch bigger than the site needs.',
  },
  runsOverLength: {
    title: 'Runs longer than the cable allows',
    why: 'A run past its cable type’s recommended maximum (100 m for twisted-pair copper, less for fiber grades) may not carry link speed reliably. Shorten the run, split it with a device between, or re-check the recorded length.',
  },
  openDeficiencies: {
    title: 'Devices with an open deficiency',
    why: 'Somebody found a fault on a visit and nobody has closed it off. Open the device, read the service entry, and close it once the work is done.',
  },
  dangerFlags: {
    title: 'Danger flags',
    why: 'Somebody pinned a danger note on a site — a hazard, a device not to touch, a changed code. Open it, read the banner, and unpin the flag or lower its level once it no longer applies.',
  },
  devicesNotVerified: {
    title: `Devices not verified in ${String(VERIFY_STALE_MONTHS)} months`,
    why: 'At a site that has been audited, these devices have not been seen on a walk in that long — or ever. Find them on the next visit and verify them, or record that they have gone.',
  },
  pathwaysOverCapacity: {
    title: 'Pathways over capacity',
    why: 'A conduit or tray holding more cable than its capacity allows risks heat, bend, and no room to pull the next run. Move runs to another pathway, or raise the capacity if it was set too low.',
  },
  articlesReviewOverdue: {
    title: 'Articles past their review date',
    why: 'A runbook nobody has read through since the site changed is worse than none: it is followed. Open each, check it against the site, correct what moved, and mark it reviewed with the next date.',
  },
  checklistsOverdue: {
    title: 'Checklists past their due date',
    why: 'A list that was due and is still open is a visit that did not happen or a step nobody closed. Open it, finish what was done, or give it a new due date.',
  },
  backupsFailed: {
    title: 'Backups that failed',
    why: 'The newest backup to this destination did not finish, so the copy in your own storage is older than it should be. Open Backups, test the destination, and run it again.',
  },
  powerOverCapacity: {
    title: 'Power sources over capacity',
    why: 'A UPS, PDU, or power strip whose devices record drawing more watts than it can supply will trip or cut the runtime short. Move a device to another outlet, or check the recorded draw and capacity.',
  },
};

/** The list opened at, from the address's hash, once the lists are on the page. */
function useOpenAt(loaded: boolean): void {
  useEffect(() => {
    const anchor = window.location.hash.slice(1);
    const target = loaded && anchor !== '' ? document.querySelector(`#${anchor}`) : null;
    if (target instanceof HTMLElement) {
      // Its heading at the top of the window (a list can be taller than the window), then focus.
      target.scrollIntoView({ block: 'start' });
      target.focus({ preventScroll: true });
    }
  }, [loaded]);
}

/**
 * One gap's list: the rows the Worker sent, drawn by the shared row list, so a
 * desktop reads them as the dense table P3 asks for — the node, what it is, and
 * the path down to it — and a phone keeps the 44px rows. Only the first
 * `ATTENTION_PAGE_ROWS` are drawn, through the shared paging every long list
 * uses (`usePagedRows`): a page with twenty gaps was laying out hundreds of
 * rows nobody had scrolled to, so the rest wait behind a button that says how
 * many they are.
 */
function GapList({ kind, list }: { readonly kind: AttentionGap; readonly list: AttentionList }) {
  const { rows, total } = list;
  const paged = usePagedRows(rows, ATTENTION_PAGE_ROWS);
  return (
    // A focus target for the dashboard's link; the heading beneath it is what is read.
    <div id={GAP_ANCHORS[kind]} className={styles['target']} tabIndex={-1}>
      <Section title={SECTIONS[kind].title} count={total}>
        <p className={styles['why']}>{SECTIONS[kind].why}</p>
        <NodeList
          label={SECTIONS[kind].title}
          nameLabel="Name"
          filterable={false}
          emptyText={t('attention_page.nothing_here_needs_attention')}
          entries={paged.drawn.map((row, index) => ({
            id: row.id,
            // A record row's id is its client's, so two records of one client
            // stand for one node; the place in the list tells the rows apart.
            key: `${row.id}:${String(index)}`,
            // A row that is not a node's own page says where it opens (an
            // article, a checklist); a failed backup is no node and opens
            // Backups.
            href: row.type === 'backup' ? BACKUPS_HREF : (row.href ?? nodeHref(row.type, row.id)),
            title: row.name,
            // A device wears its own type's icon; another node, its kind's.
            icon: row.type === 'backup' ? 'drive' : nodeIcon(row.type, row.itemType),
            facts: [
              { label: 'What it is', value: row.detail },
              { label: 'Where', value: row.path.map((entry) => entry.name).join(' › ') },
            ],
          }))}
        />
        <ShowMore more={paged.more} onShowMore={paged.showMore} />
        {total > rows.length ? (
          <p className={search['hint']}>
            {t('attention_page.the_first')} {rows.length} {t('completeness.of')} {total}
            {t('attention_page.by_name_the_rest_follow')}
          </p>
        ) : null}
      </Section>
    </div>
  );
}

function Lists({ attention }: { readonly attention: Attention }) {
  const kinds = ATTENTION_GAPS.filter((kind) => attention[kind].total > 0);
  if (kinds.length === 0) {
    return (
      <div className={surfaces['empty']}>
        <Icon name="check" size="1.5rem" />
        <p>{t('attention_page.every_device_run_and_property')}</p>
      </div>
    );
  }
  // Two or three lists abreast on a wide screen, each under the one before it
  // in its own column; one column below that.
  return (
    <div className={styles['lists']}>
      {kinds.map((kind) => (
        <GapList key={kind} kind={kind} list={attention[kind]} />
      ))}
    </div>
  );
}

export function AttentionPage() {
  useDocumentTitle('Needs attention');
  // Archived clients and properties are not judged unless asked for.
  const [showArchived, setShowArchived] = useState(false);
  const attention = useAttention(showArchived);
  useOpenAt(attention.data !== undefined);
  return (
    <>
      <PageHeader
        title={t('attention_page.needs_attention')}
        lead={t('attention_page.what_is_still_missing_a')}
        actions={<ShowArchived pressed={showArchived} onChange={setShowArchived} />}
      />
      <QueryState
        query={attention}
        what="attention lists"
        render={(data) => <Lists attention={data} />}
      />
    </>
  );
}
