// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { Link } from 'wouter';
import { ITEM_TYPE_DEFINITIONS } from '../../shared/item-types.ts';
import {
  DEFAULT_STOCK_PLACE_KIND,
  STOCK_PLACE_FIELD_LABELS,
  STOCK_PLACE_KIND_LABELS,
  STOCK_PLACE_KINDS,
  type StockItem,
  type StockPlace,
  type StockPlaceInput,
  stockPlaceInputSchema,
} from '../../shared/schemas/stock-place.ts';
import {
  useCreateStockPlace,
  useDeleteStockPlace,
  useStock,
  useUpdateStockPlace,
} from '../api/stock.ts';
import { useManages } from '../auth/session.ts';
import { SelectField, TextField } from '../components/form/fields.tsx';
import { FormFrame } from '../components/form/FormFrame.tsx';
import { type FormMutation, useEntityForm } from '../components/form/use-submit.ts';
import { Icon, itemIcon } from '../components/Icon.tsx';
import { PageHeader } from '../components/PageHeader.tsx';
import { RemoveSheet } from '../components/RemoveSheet.tsx';
import { RowAction } from '../components/RowAction.tsx';
import { Section } from '../components/Section.tsx';
import { Sheet } from '../components/Sheet.tsx';
import { useReportCurrentClient } from '../context/current-client.tsx';
import { useDocumentTitle } from '../hooks/use-document-title.ts';
import { t } from '../i18n/index.ts';
import { nodeHref } from '../navigation.ts';
import surfaces from '../styles/surfaces.module.css';
import { QueryState } from './query-state.tsx';
import styles from './StockPage.module.css';

// Stock and movement: the account's warehouses, vans, and shelves, and what is
// sitting in each. A device in stock keeps the property it is destined for, so
// every row names its client and property and links to the device itself, where
// the movement log is the device's own history.
//
// Only a manager keeps the list — a van is an account-wide fact, not one
// technician's note — and the Worker holds the same line.

/** The form behind "Add place" and "Edit"; an edit opens on what is there. */
function StockPlaceForm({
  place,
  mutation,
  submitLabel,
  onSaved,
  onCancel,
}: {
  readonly place?: StockPlace | undefined;
  readonly mutation: FormMutation<StockPlaceInput>;
  readonly submitLabel: string;
  readonly onSaved: () => void;
  readonly onCancel: () => void;
}) {
  const [values, setValues] = useState<StockPlaceInput>({
    name: place?.name ?? '',
    kind: place?.kind ?? DEFAULT_STOCK_PLACE_KIND,
    notes: place?.notes ?? '',
  });
  const frame = useEntityForm(stockPlaceInputSchema, mutation, values, onSaved);
  const { errors } = frame;
  return (
    <FormFrame {...frame} submitLabel={submitLabel} onCancel={onCancel}>
      <TextField
        label={STOCK_PLACE_FIELD_LABELS.name}
        value={values.name}
        onChange={(name) => {
          setValues((previous) => ({ ...previous, name }));
        }}
        error={errors['name']}
        required
      />
      <SelectField
        label={STOCK_PLACE_FIELD_LABELS.kind}
        value={values.kind}
        onChange={(value) => {
          const kind = STOCK_PLACE_KINDS.find((entry) => entry === value) ?? values.kind;
          setValues((previous) => ({ ...previous, kind }));
        }}
        options={STOCK_PLACE_KINDS.map((kind) => ({
          value: kind,
          label: STOCK_PLACE_KIND_LABELS[kind],
        }))}
        error={errors['kind']}
      />
      <TextField
        label={STOCK_PLACE_FIELD_LABELS.notes}
        value={values.notes}
        onChange={(notes) => {
          setValues((previous) => ({ ...previous, notes }));
        }}
        error={errors['notes']}
        hint={t('stock_page.the_bay_the_shelf_the')}
        multiline
      />
    </FormFrame>
  );
}

/** The edit sheet, wired to its own place so the mutation is keyed to that id. */
function EditPlaceSheet({
  place,
  onClose,
}: {
  readonly place: StockPlace;
  readonly onClose: () => void;
}) {
  const update = useUpdateStockPlace(place.id);
  return (
    <Sheet title={`Edit ${place.name}`} onClose={onClose} initialFocus="first-field">
      <StockPlaceForm
        place={place}
        mutation={update}
        submitLabel={t('stock_page.save_place')}
        onSaved={onClose}
        onCancel={onClose}
      />
    </Sheet>
  );
}

/**
 * One device in a place: its name, the link, and then what it is and the site
 * it is destined for, which wraps under the name on a phone rather than
 * squeezing it.
 */
function StockRow({ item }: { readonly item: StockItem }) {
  return (
    <li className={styles['entry']}>
      <Icon name={itemIcon(item.type)} size="1rem" />
      <Link className={styles['name']} href={nodeHref('item', item.id)}>
        {item.name}
      </Link>
      <span className={styles['where']}>
        {ITEM_TYPE_DEFINITIONS[item.type].label} · {item.clientName} › {item.propertyName}
      </span>
    </li>
  );
}

/** One place, what is in it, and the actions a manager is allowed on it. */
function PlaceRow({
  place,
  items,
  manages,
  onEdit,
  onRemove,
}: {
  readonly place: StockPlace;
  readonly items: readonly StockItem[];
  readonly manages: boolean;
  readonly onEdit: (place: StockPlace) => void;
  readonly onRemove: (place: StockPlace) => void;
}) {
  return (
    <li className={surfaces['row']}>
      <div className={surfaces['row-lines']}>
        <p className={surfaces['row-name']}>
          <Icon name="box" size="1rem" />
          {place.name}
          <span className={surfaces['tag']}>{STOCK_PLACE_KIND_LABELS[place.kind]}</span>
        </p>
        <p className={`${surfaces['facts'] ?? ''} ${surfaces['dotted'] ?? ''}`}>
          {place.notes === '' ? null : <span>{place.notes}</span>}
          <span>
            {String(items.length)} {items.length === 1 ? 'device' : 'devices'}
          </span>
        </p>
        {items.length === 0 ? null : (
          <ul className={styles['contents']} aria-label={`Devices in ${place.name}`}>
            {items.map((item) => (
              <StockRow key={item.id} item={item} />
            ))}
          </ul>
        )}
      </div>
      {manages ? (
        <div className={surfaces['row-actions']}>
          <RowAction
            kind="edit"
            label={`Edit ${place.name}`}
            onClick={() => {
              onEdit(place);
            }}
          />
          <RowAction
            kind="remove"
            label={`Remove ${place.name}`}
            onClick={() => {
              onRemove(place);
            }}
          />
        </div>
      ) : null}
    </li>
  );
}

export function StockPage() {
  useReportCurrentClient(null);
  useDocumentTitle('Stock');
  const stock = useStock();
  const create = useCreateStockPlace();
  const remove = useDeleteStockPlace();
  const manages = useManages();
  const [editing, setEditing] = useState<StockPlace | null>(null);
  const [removing, setRemoving] = useState<StockPlace | null>(null);

  return (
    <>
      <PageHeader
        title={t('labels_page.stock')}
        lead={t('stock_page.where_a_device_physically_is')}
      />
      <Section
        title={t('stock_page.stock_places')}
        count={stock.data?.places.length}
        {...(manages
          ? {
              addLabel: 'Add place',
              addForm: (close: () => void) => (
                <StockPlaceForm
                  mutation={create}
                  submitLabel={t('stock_page.add_place')}
                  onSaved={close}
                  onCancel={close}
                />
              ),
            }
          : {})}
      >
        <QueryState
          query={stock}
          what="stock places"
          render={({ places, items }) =>
            places.length === 0 ? (
              <div className={surfaces['empty']}>
                <Icon name="box" size="1.5rem" />
                <p>
                  {t('stock_page.no_stock_places_yet')}{' '}
                  {manages
                    ? 'Add the warehouse, a van, or wherever kit waits to be fitted.'
                    : 'A manager adds the warehouse, a van, or wherever kit waits to be fitted.'}
                </p>
              </div>
            ) : (
              <ul className={surfaces['rows']} aria-label={t('stock_page.stock_places')}>
                {places.map((place) => (
                  <PlaceRow
                    key={place.id}
                    place={place}
                    items={items.filter((item) => item.stockPlaceId === place.id)}
                    manages={manages}
                    onEdit={setEditing}
                    onRemove={setRemoving}
                  />
                ))}
              </ul>
            )
          }
        />
      </Section>
      {editing === null ? null : (
        <EditPlaceSheet
          place={editing}
          onClose={() => {
            setEditing(null);
          }}
        />
      )}
      {removing === null ? null : (
        <RemoveSheet
          title={t('stock_page.remove_stock_place')}
          verb="Remove"
          pendingLabel="Removing…"
          id={removing.id}
          mutation={remove}
          onClose={() => {
            setRemoving(null);
          }}
        >
          <strong>{removing.name}</strong> {t('stock_page.stops_being_offered_the_devices')}
        </RemoveSheet>
      )}
    </>
  );
}
