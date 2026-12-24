// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { type Vlan } from '../../shared/schemas/vlan.ts';
import { type Wlan } from '../../shared/schemas/wlan.ts';
import { vlanLabel } from '../../shared/vlan.ts';
import { useClientVlans } from '../api/vlans.ts';
import { useDeleteWlan, useUpdateWlan, useWlans } from '../api/wlans.ts';
import { useMayWrite } from '../auth/session.ts';
import { t } from '../i18n/index.ts';
import { QueryState } from '../pages/query-state.tsx';
import surfaces from '../styles/surfaces.module.css';
import { WlanForm, type WlanFormValues } from './forms/WlanForm.tsx';
import { Icon } from './Icon.tsx';
import { RemoveSheet } from './RemoveSheet.tsx';
import { EditRemove } from './RowAction.tsx';
import { Sheet } from './Sheet.tsx';
import styles from './Vlans.module.css';
import { ActionsHeading } from './Vlans.tsx';

// The client's WLAN table: one row per wireless network, with the VLAN it lands
// on named rather than pointed at. Adding is the section's own button (the page
// owns that mutation); editing and removing are here, per row. Removing says
// what it will take the network off, because the access points that broadcast
// it and the wireless ports that joined it lose it at the same time.

/** The row as the form holds it; the VLAN is '' rather than null while unset. */
function formValues(wlan: Wlan): WlanFormValues {
  return {
    ssid: wlan.ssid,
    band: wlan.band,
    security: wlan.security,
    vlanId: wlan.vlanId ?? '',
    hidden: wlan.hidden,
    notes: wlan.notes,
  };
}

/** The edit sheet for one WLAN; its own component so the update hook is keyed to that row. */
function EditWlan({
  wlan,
  vlans,
  onClose,
}: {
  readonly wlan: Wlan;
  readonly vlans: readonly Vlan[];
  readonly onClose: () => void;
}) {
  const update = useUpdateWlan(wlan.id);
  return (
    <Sheet title={`Edit ${wlan.ssid}`} onClose={onClose} initialFocus="first-field">
      <WlanForm
        initial={formValues(wlan)}
        vlans={vlans}
        mutation={update}
        submitLabel={t('wlans.save_wlan')}
        onSaved={onClose}
        onCancel={onClose}
      />
    </Sheet>
  );
}

function Row({
  wlan,
  changes,
  vlanName,
  onEdit,
  onRemove,
}: {
  readonly wlan: Wlan;
  /** The account may edit and remove it (a field seat may not). */
  readonly changes: boolean;
  readonly vlanName: string;
  readonly onEdit: () => void;
  readonly onRemove: () => void;
}) {
  return (
    <tr>
      <td className={styles['ssid']} data-label="SSID">
        {wlan.ssid}
      </td>
      <td className={styles['band']} data-label="Band">
        {wlan.band}
      </td>
      <td data-label="Security">{wlan.security}</td>
      <td data-label="VLAN">{vlanName}</td>
      <td data-label="Hidden">{wlan.hidden ? 'Hidden' : ''}</td>
      {changes ? (
        <td className={styles['action-cell']}>
          <span className={styles['actions']}>
            <EditRemove subject={wlan.ssid} onEdit={onEdit} onRemove={onRemove} />
          </span>
        </td>
      ) : null}
    </tr>
  );
}

export function Wlans({ clientId }: { readonly clientId: string }) {
  const wlans = useWlans(clientId);
  const vlans = useClientVlans(clientId).data?.vlans ?? [];
  const remove = useDeleteWlan();
  const mayWrite = useMayWrite();
  const changes = (wlan: Wlan): boolean =>
    mayWrite({ method: 'PATCH', path: `/api/wlans/${wlan.id}` }) &&
    mayWrite({ method: 'DELETE', path: `/api/wlans/${wlan.id}` });
  const [editing, setEditing] = useState<Wlan | null>(null);
  const [removing, setRemoving] = useState<Wlan | null>(null);
  const nameOfVlan = (id: string | null): string => {
    const found = vlans.find((vlan) => vlan.id === id);
    return found === undefined ? '' : vlanLabel(found);
  };
  return (
    <>
      <QueryState
        query={wlans}
        what="WLANs"
        render={({ wlans: list }) =>
          list.length === 0 ? (
            <div className={surfaces['empty']}>
              <Icon name="wifi" size="1.5rem" />
              <p>{t('wlans.no_wlans_yet_add_one')}</p>
            </div>
          ) : (
            <div className={surfaces['scroll']}>
              <table
                className={`${surfaces['table'] ?? ''} ${surfaces['stack'] ?? ''} ${styles['table'] ?? ''}`}
                aria-label={t('wlans.wlans')}
              >
                <thead>
                  <tr>
                    <th scope="col">{t('wlans.ssid')}</th>
                    <th scope="col">{t('wlans.band')}</th>
                    <th scope="col">{t('wlans.security')}</th>
                    <th scope="col">{t('devices_connections_panel.vlan')}</th>
                    <th scope="col">{t('wlans.hidden')}</th>
                    <ActionsHeading shown={list.some((row) => changes(row))} />
                  </tr>
                </thead>
                <tbody>
                  {list.map((wlan) => (
                    <Row
                      key={wlan.id}
                      wlan={wlan}
                      changes={changes(wlan)}
                      vlanName={nameOfVlan(wlan.vlanId)}
                      onEdit={() => {
                        setEditing(wlan);
                      }}
                      onRemove={() => {
                        setRemoving(wlan);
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
        <EditWlan
          wlan={editing}
          vlans={vlans}
          onClose={() => {
            setEditing(null);
          }}
        />
      )}
      {removing === null ? null : (
        <RemoveSheet
          title={`Remove ${removing.ssid}?`}
          verb="Remove"
          pendingLabel="Removing…"
          id={removing.id}
          mutation={remove}
          onClose={() => {
            setRemoving(null);
          }}
        >
          <p>
            <strong>{removing.ssid}</strong> {t('wlans.is_taken_off_every_access')}
          </p>
        </RemoveSheet>
      )}
    </>
  );
}
