// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { type ComponentProps, useState } from 'react';
import { Link } from 'wouter';
import { type Vlan } from '../../shared/schemas/vlan.ts';
import {
  isClientVlan,
  vlanDhcpRangeText,
  vlanGatewayText,
  vlanScopeLabel,
  vlanSubnetText,
} from '../../shared/vlan.ts';
import { useClientVlans, useDeleteVlan, useUpdateVlan, useVlans } from '../api/vlans.ts';
import { useMayWrite } from '../auth/session.ts';
import { t } from '../i18n/index.ts';
import { vlanHref } from '../navigation.ts';
import { QueryState } from '../pages/query-state.tsx';
import surfaces from '../styles/surfaces.module.css';
import { VlanForm, type VlanFormValues } from './forms/VlanForm.tsx';
import { Icon } from './Icon.tsx';
import { RemoveSheet } from './RemoveSheet.tsx';
import { EditRemove } from './RowAction.tsx';
import { Section } from './Section.tsx';
import { Sheet } from './Sheet.tsx';
import styles from './Vlans.module.css';

// The client's VLAN and subnet table: one row per VLAN by tag, so the tag typed
// on a switch port or a WAN link has a name, a subnet, and a gateway recorded
// once. A row the whole client shares is listed above the rows one property
// adds, and says which it is. Adding is the section's own button (the page owns
// that mutation); editing and removing are here, per row, and each row opens
// the page of what is on that VLAN.

/** The row as the form holds it: every cell text, the tag included. */
function formValues(vlan: Vlan): VlanFormValues {
  return {
    tag: String(vlan.tag),
    name: vlan.name,
    subnet: vlan.subnet,
    gateway: vlan.gateway,
    subnet6: vlan.subnet6,
    gateway6: vlan.gateway6,
    dhcpStart: vlan.dhcpStart,
    dhcpEnd: vlan.dhcpEnd,
    purpose: vlan.purpose,
    notes: vlan.notes,
  };
}

/** The edit form of one VLAN; its own component so the update hook is keyed to that row. */
export function EditVlanForm({
  vlan,
  onClose,
}: {
  readonly vlan: Vlan;
  readonly onClose: () => void;
}) {
  const update = useUpdateVlan(vlan.id);
  return (
    <VlanForm
      initial={formValues(vlan)}
      mutation={update}
      submitLabel={t('vlans.save_vlan')}
      onSaved={onClose}
      onCancel={onClose}
    />
  );
}

/**
 * The heading of a record table's Edit and Remove column (the VLAN, WLAN, and
 * circuit tables share it); none when no row offers them, as a field seat's
 * rows do not, so the table keeps no empty column.
 */
export function ActionsHeading({ shown }: { readonly shown: boolean }) {
  return shown ? (
    <th scope="col">
      <span className={surfaces['visually-hidden']}>{t('vlans.actions')}</span>
    </th>
  ) : null;
}

function Row({
  vlan,
  changes,
  scope,
  onEdit,
  onRemove,
}: {
  readonly vlan: Vlan;
  /** The account may edit and remove it (a field seat may not). */
  readonly changes: boolean;
  readonly scope: string;
  readonly onEdit: () => void;
  readonly onRemove: () => void;
}) {
  const dhcp = vlanDhcpRangeText(vlan);
  return (
    <tr>
      <td className={styles['tag']} data-label="Tag">
        <Link href={vlanHref(vlan.id)}>{vlan.tag}</Link>
      </td>
      <td data-label="Name">{vlan.name}</td>
      <td className={styles['scope']} data-label="Scope">
        {scope}
      </td>
      <td className={styles['subnet']} data-label="Subnet">
        {vlanSubnetText(vlan)}
      </td>
      <td className={styles['subnet']} data-label="Gateway">
        {vlanGatewayText(vlan)}
      </td>
      <td className={styles['subnet']} data-label="DHCP range">
        {dhcp}
      </td>
      <td className={styles['purpose']} data-label="Purpose">
        {vlan.purpose}
      </td>
      {changes ? (
        <td className={styles['action-cell']}>
          <span className={styles['actions']}>
            <EditRemove subject={`VLAN ${String(vlan.tag)}`} onEdit={onEdit} onRemove={onRemove} />
          </span>
        </td>
      ) : null}
    </tr>
  );
}

interface VlansProps {
  readonly clientId: string;
  /**
   * The property whose table this is: its own rows and the client's shared
   * ones. Left out on the client's page, where every row of the client is
   * listed with the property it belongs to.
   */
  readonly propertyId?: string | undefined;
  /** Property names by id, so a client-wide list can say which property a row belongs to. */
  readonly propertyNames?: ReadonlyMap<string, string> | undefined;
}

export function Vlans({ clientId, propertyId, propertyNames }: VlansProps) {
  const scoped = propertyId ?? null;
  const propertyVlans = useVlans(scoped);
  const clientVlans = useClientVlans(scoped === null ? clientId : null);
  const vlans = scoped === null ? clientVlans : propertyVlans;
  const remove = useDeleteVlan();
  const mayWrite = useMayWrite();
  const changes = (vlan: Vlan): boolean =>
    mayWrite({ method: 'PATCH', path: `/api/vlans/${vlan.id}` }) &&
    mayWrite({ method: 'DELETE', path: `/api/vlans/${vlan.id}` });
  const [editing, setEditing] = useState<Vlan | null>(null);
  const [removing, setRemoving] = useState<Vlan | null>(null);
  const scopeOf = (vlan: Vlan): string =>
    vlanScopeLabel(
      vlan,
      scoped === null
        ? (propertyNames?.get(vlan.propertyId ?? '') ?? 'This property')
        : 'This property',
    );
  return (
    <>
      <QueryState
        query={vlans}
        what="VLANs"
        render={({ vlans: list }) =>
          list.length === 0 ? (
            <div className={surfaces['empty']}>
              <Icon name="switch" size="1.5rem" />
              <p>{t('vlans.no_vlans_yet_add_one')}</p>
            </div>
          ) : (
            <div className={surfaces['scroll']}>
              <table
                className={`${surfaces['table'] ?? ''} ${surfaces['stack'] ?? ''} ${styles['table'] ?? ''}`}
                aria-label={t('vlans.vlans')}
              >
                <thead>
                  <tr>
                    <th scope="col">{t('vlans.tag')}</th>
                    <th scope="col">{t('port_groups.name')}</th>
                    <th scope="col">{t('vlans.scope')}</th>
                    <th scope="col">{t('vlans.subnet')}</th>
                    <th scope="col">{t('vlans.gateway')}</th>
                    <th scope="col">{t('vlans.dhcp_range')}</th>
                    <th scope="col">{t('vlans.purpose')}</th>
                    <ActionsHeading shown={list.some((row) => changes(row))} />
                  </tr>
                </thead>
                <tbody>
                  {list.map((vlan) => (
                    <Row
                      key={vlan.id}
                      vlan={vlan}
                      changes={changes(vlan)}
                      scope={scopeOf(vlan)}
                      onEdit={() => {
                        setEditing(vlan);
                      }}
                      onRemove={() => {
                        setRemoving(vlan);
                      }}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          )
        }
      />
      {editing === null ? null : (
        <Sheet
          title={`Edit VLAN ${String(editing.tag)}`}
          onClose={() => {
            setEditing(null);
          }}
          initialFocus="first-field"
        >
          <EditVlanForm
            vlan={editing}
            onClose={() => {
              setEditing(null);
            }}
          />
        </Sheet>
      )}
      {removing === null ? null : (
        <RemoveSheet
          title={`Remove VLAN ${String(removing.tag)}?`}
          verb="Remove"
          pendingLabel="Removing…"
          id={removing.id}
          mutation={remove}
          onClose={() => {
            setRemoving(null);
          }}
        >
          <p>
            <strong>
              {removing.tag} · {removing.name}
            </strong>{' '}
            {t('vlans.will_no_longer_be_on')}{' '}
            {isClientVlan(removing)
              ? 'this client’s table, on any of its properties'
              : 'this property’s table'}
            {t('vlans.the_tags_typed_on_its')}
          </p>
        </RemoveSheet>
      )}
    </>
  );
}

/** Shared VLANs and subnets section used on both ClientPage and PropertyPage. */
export function VlansSection({
  clientId,
  propertyId,
  propertyNames,
  mutation,
}: {
  readonly clientId: string;
  readonly propertyId?: string | undefined;
  readonly propertyNames?: ReadonlyMap<string, string> | undefined;
  readonly mutation: ComponentProps<typeof VlanForm>['mutation'];
}) {
  return (
    <Section
      title={t('client_page.vlans_and_subnets')}
      addLabel={t('client_page.add_vlan')}
      addForm={(close) => (
        <VlanForm
          mutation={mutation}
          submitLabel={t('client_page.add_vlan')}
          onSaved={close}
          onCancel={close}
        />
      )}
    >
      <Vlans clientId={clientId} propertyId={propertyId} propertyNames={propertyNames} />
    </Section>
  );
}
