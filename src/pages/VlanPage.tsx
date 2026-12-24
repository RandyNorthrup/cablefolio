// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useMemo } from 'react';
import { Link } from 'wouter';
import { ITEM_TYPE_DEFINITIONS } from '../../shared/item-types.ts';
import {
  portsOnVlan,
  vlanDhcpRangeText,
  vlanScopeLabel,
  type VlanPortUse,
} from '../../shared/vlan.ts';
import { useClientTree } from '../api/hooks.ts';
import { useVlan } from '../api/vlans.ts';
import { Breadcrumb } from '../components/Breadcrumb.tsx';
import { EntityHeader } from '../components/EntityHeader.tsx';
import { Icon } from '../components/Icon.tsx';
import { Abreast } from '../components/PageLayout.tsx';
import { Section } from '../components/Section.tsx';
import { ReserveAddress, SubnetAddresses } from '../components/SubnetAddresses.tsx';
import { EditVlanForm } from '../components/Vlans.tsx';
import { useReportCurrentClient } from '../context/current-client.tsx';
import { useDocumentTitle } from '../hooks/use-document-title.ts';
import { t } from '../i18n/index.ts';
import { sectionHref } from '../navigation.ts';
import surfaces from '../styles/surfaces.module.css';
import { QueryState } from './query-state.tsx';
import styles from './VlanPage.module.css';
import type { PathEntry } from '../../shared/schemas/common.ts';
import type { ClientTree } from '../../shared/schemas/responses.ts';
import type { Vlan } from '../../shared/schemas/vlan.ts';

// One VLAN of a client: what it is, and every port carrying the tag across the
// client — its native VLAN, one of a trunk's tagged VLANs, or a WAN link's tag.
// The list is derived from the client's own tree, so it is always what the
// devices say rather than a second record of it.

/** How a port carries the tag, in words. */
const HOW_LABELS: Readonly<Record<VlanPortUse['how'], string>> = {
  native: 'Native',
  tagged: 'Tagged',
  wan: 'WAN link',
};

/**
 * Client → (the property, when the VLAN is one property's own) → the VLAN.
 * The last entry is the page itself, so its id is only what the back arrow
 * steps up from.
 */
function trail(vlan: Vlan, tree: ClientTree | undefined, propertyName: string): PathEntry[] {
  return [
    ...(tree === undefined
      ? []
      : [{ type: 'client' as const, id: tree.client.id, name: tree.client.name }]),
    ...(vlan.propertyId === null
      ? []
      : [{ type: 'property' as const, id: vlan.propertyId, name: propertyName }]),
    { type: 'client' as const, id: vlan.clientId, name: `VLAN ${String(vlan.tag)}` },
  ];
}

function PortsOnVlan({ uses }: { readonly uses: readonly VlanPortUse[] }) {
  if (uses.length === 0) {
    return (
      <div className={surfaces['empty']}>
        <Icon name="switch" size="1.5rem" />
        <p>{t('vlan_page.no_port_carries_this_tag')}</p>
      </div>
    );
  }
  // In a card, as each subnet's address table above it is, so the two sections'
  // tables start and end on the same edges; on a phone each port is a card of
  // its own (surfaces .stack) rather than five columns squeezed into one
  // screen.
  return (
    <div className={surfaces['card']}>
      <div className={surfaces['scroll']}>
        <table
          className={`${surfaces['table'] ?? ''} ${surfaces['stack'] ?? ''}`}
          aria-label={t('vlan_page.ports_on_this_vlan')}
        >
          <thead>
            <tr>
              <th scope="col">{t('devices_connections_panel.device')}</th>
              <th scope="col">{t('rack_page.where')}</th>
              <th scope="col">{t('vlan_page.how')}</th>
              <th scope="col">{t('work_order_template_form.room')}</th>
              <th scope="col">{t('resources_page.property')}</th>
            </tr>
          </thead>
          <tbody>
            {uses.map((use) => (
              <tr key={`${use.itemId}:${use.where}:${use.how}`}>
                <td data-label="Device">
                  {/* One piece, so a phone's card keeps the type beside the
                      name rather than under the column's word. */}
                  <span>
                    <Link href={`/items/${use.itemId}`}>{use.itemName}</Link>{' '}
                    <span className={styles['type']}>
                      {ITEM_TYPE_DEFINITIONS[use.itemType].label}
                    </span>
                  </span>
                </td>
                <td className={styles['where']} data-label="Where">
                  {use.where}
                </td>
                <td data-label="How">{HOW_LABELS[use.how]}</td>
                <td data-label="Room">{use.roomName}</td>
                <td data-label="Property">
                  <Link href={`/properties/${use.propertyId}`}>{use.propertyName}</Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function VlanPage({ id }: { readonly id: string }) {
  const vlan = useVlan(id);
  const clientId = vlan.data?.vlan.clientId ?? null;
  useReportCurrentClient(clientId);
  const tree = useClientTree(clientId);
  useDocumentTitle(
    vlan.data === undefined
      ? undefined
      : `VLAN ${String(vlan.data.vlan.tag)} · ${vlan.data.vlan.name}`,
  );
  const properties = tree.data?.properties;
  const tag = vlan.data === undefined ? '' : String(vlan.data.vlan.tag);
  const vlanProperty = vlan.data?.vlan.propertyId ?? null;
  const uses = useMemo(
    () =>
      portsOnVlan(
        // A property's own VLAN is on that property alone; another property may
        // give the same tag to something else.
        (properties ?? []).filter(
          (entry) => vlanProperty === null || entry.property.id === vlanProperty,
        ),
        tag,
      ),
    [properties, tag, vlanProperty],
  );
  return (
    <QueryState
      query={vlan}
      what="VLAN"
      render={({ vlan: row }) => {
        const propertyName =
          tree.data?.properties.find((entry) => entry.property.id === row.propertyId)?.property
            .name ?? 'One property';
        return (
          <>
            <Breadcrumb
              path={trail(row, tree.data, propertyName)}
              back={
                row.propertyId === null
                  ? sectionHref('client', row.clientId, 'network')
                  : sectionHref('property', row.propertyId, 'network')
              }
            />
            <EntityHeader
              kind={`VLAN ${String(row.tag)}`}
              icon="layers"
              name={row.name}
              summary={[
                { label: 'Scope', value: vlanScopeLabel(row, propertyName) },
                { label: 'Subnet', value: row.subnet },
                { label: 'Gateway', value: row.gateway },
                { label: 'IPv6 subnet', value: row.subnet6 },
                { label: 'IPv6 gateway', value: row.gateway6 },
                { label: 'DHCP range', value: vlanDhcpRangeText(row), wide: true },
                { label: 'Purpose', value: row.purpose, wide: true },
                { label: 'Notes', value: row.notes, wide: true },
              ]}
              editWrite={{ method: 'PATCH', path: `/api/vlans/${row.id}` }}
              editForm={(close) => <EditVlanForm vlan={row} onClose={close} />}
            />
            <Abreast>
              <Section
                title={t('vlan_page.addresses')}
                addLabel={t('subnet_addresses.reserve_an_address')}
                addForm={(close) => <ReserveAddress vlanId={row.id} onDone={close} />}
              >
                <SubnetAddresses vlanId={row.id} />
              </Section>
              <Section title={t('vlan_page.ports_on_this_vlan')} count={uses.length}>
                <QueryState
                  query={tree}
                  what="devices"
                  render={() => <PortsOnVlan uses={uses} />}
                />
              </Section>
            </Abreast>
          </>
        );
      }}
    />
  );
}
