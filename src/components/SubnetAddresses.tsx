// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { Link } from 'wouter';
import { IP_FREE_BAR_SEGMENTS } from '../../shared/constants.ts';
import {
  ADDRESS_HOLDER_LABELS,
  type IpReservation,
  type SubnetSpace,
  type SubnetUsage,
} from '../../shared/schemas/ip.ts';
import {
  useAddReservation,
  useDeleteReservation,
  useUpdateReservation,
  useVlanAddresses,
} from '../api/ip.ts';
import { useMayWrite } from '../auth/session.ts';
import { t } from '../i18n/index.ts';
import { QueryState } from '../pages/query-state.tsx';
import buttons from '../styles/buttons.module.css';
import surfaces from '../styles/surfaces.module.css';
import { IpReservationForm, type IpReservationFormValues } from './forms/IpReservationForm.tsx';
import { Icon } from './Icon.tsx';
import { RemoveSheet } from './RemoveSheet.tsx';
import { RowAction } from './RowAction.tsx';
import { Section } from './Section.tsx';
import { Sheet } from './Sheet.tsx';
import styles from './SubnetAddresses.module.css';

// What a subnet's addresses are doing: one block per family the VLAN records,
// with the addresses already spoken for — the gateway, the devices, the WAN
// links, and the reservations — a bar of how much of the block is taken, and
// the addresses that belong to none of its subnets named rather than hidden.
// Nothing is enumerated: a /64 is counted, so the figures are read as text and
// only recorded addresses are listed.

/** Bigint arithmetic reads better with its own zero than with a cast. */
const NONE = 0n;

/** How many of the bar's segments are filled; at least one once anything is used. */
function filledSegments(space: SubnetSpace): number {
  const usable = Number(space.usable);
  if (!Number.isFinite(usable) || usable <= 0 || space.used === 0) {
    return 0;
  }
  const share = Math.round((space.used / usable) * IP_FREE_BAR_SEGMENTS);
  return Math.min(IP_FREE_BAR_SEGMENTS, Math.max(1, share));
}

/** "254 addresses · 3 in use · 251 free", or the counted figures for a block past Number. */
function spaceSummary(space: SubnetSpace): string {
  const usable = BigInt(space.usable);
  const used = BigInt(space.used);
  const free = usable > used ? usable - used : NONE;
  const range = space.dhcpRange === '0' ? '' : ` · ${space.dhcpRange} in the DHCP range`;
  return `${usable.toString()} addresses · ${used.toString()} in use · ${free.toString()} free${range}`;
}

function AddressRows({
  addresses,
  caption,
}: {
  readonly addresses: SubnetUsage['outOfSubnet'];
  readonly caption: string;
}) {
  return (
    <div className={surfaces['scroll']}>
      <table className={surfaces['table']} aria-label={caption}>
        <thead>
          <tr>
            <th scope="col">{t('subnet_addresses.address')}</th>
            <th scope="col">{t('subnet_addresses.held_by')}</th>
            <th scope="col">{t('subnet_addresses.what')}</th>
            <th scope="col">{t('article_review.note')}</th>
          </tr>
        </thead>
        <tbody>
          {addresses.map((address) => (
            <tr key={`${address.address}:${address.kind}:${address.name}`}>
              <td className={styles['address']}>{address.address}</td>
              <td>
                {address.itemId === null ? (
                  address.name
                ) : (
                  <Link href={`/items/${address.itemId}`}>{address.name}</Link>
                )}
              </td>
              <td>{ADDRESS_HOLDER_LABELS[address.kind]}</td>
              <td>
                {[
                  address.clashesWith === '' ? '' : `also held by ${address.clashesWith}`,
                  address.inDhcpRange ? 'inside the DHCP range' : '',
                ]
                  .filter((note) => note !== '')
                  .join(' · ')}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Space({ space }: { readonly space: SubnetSpace }) {
  const filled = filledSegments(space);
  return (
    <section className={surfaces['card']} aria-label={`Subnet ${space.subnet}`}>
      <h3 className={styles['subnet']}>{space.subnet}</h3>
      <p className={styles['summary']}>{spaceSummary(space)}</p>
      {/* The figures above carry the meaning; the bar is decoration, so a
          reader who cannot see it loses nothing. */}
      <div className={styles['bar']} aria-hidden="true">
        {Array.from({ length: IP_FREE_BAR_SEGMENTS }, (_, index) => (
          <span
            key={index}
            className={styles['segment']}
            data-used={index < filled ? 'true' : 'false'}
          />
        ))}
      </div>
      {space.addresses.length === 0 ? (
        <p className={styles['summary']}>{t('subnet_addresses.no_address_of_this_subnet')}</p>
      ) : (
        <AddressRows addresses={space.addresses} caption={`Addresses in ${space.subnet}`} />
      )}
    </section>
  );
}

/** The row as the form holds it; the device is '' rather than null while unset. */
function formValues(reservation: IpReservation): IpReservationFormValues {
  return {
    address: reservation.address,
    purpose: reservation.purpose,
    itemId: reservation.itemId ?? '',
    mac: reservation.mac,
    notes: reservation.notes,
  };
}

function EditReservation({
  reservation,
  onClose,
}: {
  readonly reservation: IpReservation;
  readonly onClose: () => void;
}) {
  const update = useUpdateReservation(reservation.id);
  return (
    <Sheet title={`Edit ${reservation.address}`} onClose={onClose} initialFocus="first-field">
      <IpReservationForm
        initial={formValues(reservation)}
        mutation={update}
        submitLabel={t('rack_reservations.save_reservation')}
        onSaved={onClose}
        onCancel={onClose}
      />
    </Sheet>
  );
}

/** The form that sets an address of the VLAN aside, in the section's add sheet. */
export function ReserveAddress({
  vlanId,
  onDone,
}: {
  readonly vlanId: string;
  readonly onDone: () => void;
}) {
  return (
    <IpReservationForm
      mutation={useAddReservation(vlanId)}
      submitLabel={t('subnet_addresses.reserve_address')}
      onSaved={onDone}
      onCancel={onDone}
    />
  );
}

export function SubnetAddresses({ vlanId }: { readonly vlanId: string }) {
  const addresses = useVlanAddresses(vlanId);
  const remove = useDeleteReservation();
  // A field seat reads a subnet's addresses and reserves none.
  const mayWrite = useMayWrite();
  const changes = (id: string): boolean =>
    mayWrite({ method: 'PATCH', path: `/api/ip-reservations/${id}` }) &&
    mayWrite({ method: 'DELETE', path: `/api/ip-reservations/${id}` });
  const [editing, setEditing] = useState<IpReservation | null>(null);
  const [removing, setRemoving] = useState<IpReservation | null>(null);
  return (
    <>
      <QueryState
        query={addresses}
        what="addresses"
        render={({ usage, reservations }) => (
          <>
            {usage.spaces.length === 0 ? (
              <div className={surfaces['empty']}>
                <Icon name="globe" size="1.5rem" />
                <p>{t('subnet_addresses.no_subnet_on_this_vlan')}</p>
              </div>
            ) : (
              usage.spaces.map((space) => <Space key={space.subnet} space={space} />)
            )}
            {usage.outOfSubnet.length === 0 ? null : (
              <section
                className={surfaces['card']}
                aria-label={t('subnet_addresses.outside_every_subnet')}
              >
                <h3 className={styles['subnet']}>{t('subnet_addresses.outside_every_subnet')}</h3>
                <p className={styles['summary']}>
                  {t('subnet_addresses.devices_here_whose_address_is')}
                </p>
                <AddressRows
                  addresses={usage.outOfSubnet}
                  caption="Addresses outside the subnets"
                />
              </section>
            )}
            {reservations.length === 0 ? null : (
              <Section title={t('subnet_addresses.reservations')} count={reservations.length}>
                <ul className={surfaces['rows']} aria-label={t('subnet_addresses.reservations')}>
                  {reservations.map((reservation) => (
                    <li key={reservation.id} className={surfaces['row']}>
                      <div className={surfaces['row-text']}>
                        <span className={surfaces['row-name']}>{reservation.address}</span>
                        <span className={surfaces['facts']}>
                          {[
                            reservation.purpose,
                            reservation.mac === '' ? '' : `MAC ${reservation.mac}`,
                            reservation.notes,
                          ]
                            .filter((part) => part !== '')
                            .join(' · ')}
                        </span>
                      </div>
                      {changes(reservation.id) ? (
                        <span className={styles['actions']}>
                          <RowAction
                            kind="edit"
                            label={`Edit ${reservation.address}`}
                            onClick={() => {
                              setEditing(reservation);
                            }}
                          />
                          <button
                            className={`${buttons['ghost'] ?? ''} ${buttons['small'] ?? ''}`}
                            type="button"
                            aria-label={`Release ${reservation.address}`}
                            onClick={() => {
                              setRemoving(reservation);
                            }}
                          >
                            <Icon name="trash" />
                            <span>{t('rack_reservations.release')}</span>
                          </button>
                        </span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </Section>
            )}
          </>
        )}
      />
      {editing === null ? null : (
        <EditReservation
          reservation={editing}
          onClose={() => {
            setEditing(null);
          }}
        />
      )}
      {removing === null ? null : (
        <RemoveSheet
          title={`Release ${removing.address}?`}
          verb="Release"
          pendingLabel="Releasing…"
          id={removing.id}
          mutation={remove}
          onClose={() => {
            setRemoving(null);
          }}
        >
          <p>
            <strong>{removing.address}</strong> {t('subnet_addresses.is_no_longer_set_aside')}
          </p>
        </RemoveSheet>
      )}
    </>
  );
}
