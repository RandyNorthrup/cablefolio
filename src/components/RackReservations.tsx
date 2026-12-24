// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { type UnitNumbering } from '../../shared/rack-layout.ts';
import {
  type RackReservation,
  reservationRangeLabel,
} from '../../shared/schemas/rack-reservation.ts';
import { useDeleteReservation, useUpdateReservation } from '../api/hooks.ts';
import { useMayWrite } from '../auth/session.ts';
import { t } from '../i18n/index.ts';
import surfaces from '../styles/surfaces.module.css';
import { ReservationForm } from './forms/ReservationForm.tsx';
import { Icon } from './Icon.tsx';
import { RemoveSheet } from './RemoveSheet.tsx';
import { RowAction } from './RowAction.tsx';
import { Sheet } from './Sheet.tsx';
import type { RackNumbering } from '../../shared/schemas/rack.ts';

// The reserved unit ranges of a rack: a row per reservation with its range, its
// purpose, and who it is held for, each editable and each releasable. The bands
// themselves are drawn on the elevation (RackElevation).

interface RackReservationsProps {
  readonly reservations: readonly RackReservation[];
  /** The rack's height, so an edit's unit fields stop at what the rack holds. */
  readonly maxUnit: number | null;
  /** Which end the rack counts its units from; from the bottom when not given. */
  readonly numbering?: RackNumbering | undefined;
}

function ReservationRow({
  reservation,
  maxUnit,
  numbering,
}: {
  readonly reservation: RackReservation;
  readonly maxUnit: number | null;
  readonly numbering: RackNumbering;
}) {
  const [editing, setEditing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const update = useUpdateReservation(reservation.id);
  const remove = useDeleteReservation();
  // A field seat reserves and releases nothing.
  const mayWrite = useMayWrite();
  const path = `/api/reservations/${reservation.id}`;
  const changes = mayWrite({ method: 'PATCH', path }) && mayWrite({ method: 'DELETE', path });
  // A reservation names units only on a rack with a height, so that is what the numbers run over.
  const shown: UnitNumbering | null = maxUnit === null ? null : { from: numbering, rows: maxUnit };
  const range = reservationRangeLabel(reservation, shown);
  return (
    <li className={surfaces['row']}>
      <div className={surfaces['row-text']}>
        <p className={surfaces['row-name']}>
          <span className={surfaces['code']}>{range}</span>
          <span>{reservation.label}</span>
        </p>
        {reservation.owner === '' ? null : (
          <p className={surfaces['facts']}>
            {t('rack_reservations.held_for')} {reservation.owner}
          </p>
        )}
      </div>
      {changes ? (
        <div className={surfaces['row-actions']}>
          <RowAction
            kind="edit"
            label={`Edit ${range}`}
            onClick={() => {
              setEditing(true);
            }}
          />
          <RowAction
            kind="remove"
            label={`Release ${range}`}
            onClick={() => {
              setRemoving(true);
            }}
          />
        </div>
      ) : null}
      {editing ? (
        <Sheet
          title={`Edit reservation ${range}`}
          onClose={() => {
            setEditing(false);
          }}
          initialFocus="first-field"
        >
          <ReservationForm
            initial={{
              startUnit: reservation.startUnit,
              endUnit: reservation.endUnit,
              label: reservation.label,
              owner: reservation.owner,
            }}
            maxUnit={maxUnit ?? undefined}
            numbering={numbering}
            mutation={update}
            submitLabel={t('rack_reservations.save_reservation')}
            onSaved={() => {
              setEditing(false);
            }}
            onCancel={() => {
              setEditing(false);
            }}
          />
        </Sheet>
      ) : null}
      {removing ? (
        <RemoveSheet
          title={`Release ${range}?`}
          verb="Release"
          pendingLabel="Releasing…"
          id={reservation.id}
          mutation={remove}
          onClose={() => {
            setRemoving(false);
          }}
        >
          <p>
            {t('rack_reservations.this_releases')} <strong>{range}</strong> ({reservation.label}
            {t('rack_reservations.the_units_are_free_to')}
          </p>
        </RemoveSheet>
      ) : null}
    </li>
  );
}

export function RackReservations({
  reservations,
  maxUnit,
  numbering = 'bottom',
}: RackReservationsProps) {
  if (reservations.length === 0) {
    return (
      <div className={surfaces['empty']}>
        <Icon name="layers" size="1.5rem" />
        <p>{t('rack_reservations.no_units_reserved_reserve_a')}</p>
      </div>
    );
  }
  return (
    <ul className={surfaces['rows']} aria-label={t('rack_reservations.reserved_units')}>
      {reservations.map((reservation) => (
        <ReservationRow
          key={reservation.id}
          reservation={reservation}
          maxUnit={maxUnit}
          numbering={numbering}
        />
      ))}
    </ul>
  );
}
