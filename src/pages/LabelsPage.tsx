// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import {
  CSS_PX_PER_INCH,
  LABEL_LINE_HEIGHT,
  LABEL_LINE_POINTS,
  LABEL_NAME_POINTS,
  LABEL_PADDING_MM,
  MM_PER_INCH,
} from '../../shared/constants.ts';
import {
  buildLabelExportCsv,
  LABEL_EXPORT_PROFILES,
  LABEL_EXPORT_VENDORS,
  type LabelExportVendor,
  labelExportFileName,
} from '../../shared/label-exports.ts';
import {
  DEFAULT_LABEL_FIELDS,
  DEFAULT_LABEL_KINDS,
  DEFAULT_LABEL_STOCK,
  detailLineCapacity,
  itemLabelRows,
  LABEL_FIELD_LABELS,
  LABEL_FIELDS,
  LABEL_KIND_LABELS,
  LABEL_KINDS,
  LABEL_STOCK_IDS,
  LABEL_STOCKS,
  type LabelFacts,
  type LabelField,
  type LabelKind,
  labelLines,
  type LabelRow,
  labelRows,
  type LabelStock,
  type LabelStockId,
  pagesOf,
  RACK_LABEL_KINDS,
  rackLabelRows,
  ROOM_LABEL_KINDS,
  roomLabelRows,
  type WireLabel,
  wireLabelFacts,
  wireLabelRows,
} from '../../shared/labels.ts';
import { plural } from '../../shared/plural.ts';
import { useClientTree, useItem, useProperty, useRack, useRoom } from '../api/hooks.ts';
import { useMayWrite } from '../auth/session.ts';
import { Breadcrumb } from '../components/Breadcrumb.tsx';
import { CheckboxField, SelectField } from '../components/form/fields.tsx';
import { findProperty } from '../components/forms/property-nodes.ts';
import { Icon } from '../components/Icon.tsx';
import { PageHeader } from '../components/PageHeader.tsx';
import { Section } from '../components/Section.tsx';
import { QrCode } from '../components/security/QrCode.tsx';
import { StatusMessage } from '../components/StatusMessage.tsx';
import { LABEL_FIELDS_STORAGE_KEY, LABEL_STOCK_STORAGE_KEY } from '../constants.ts';
import { useReportCurrentClient } from '../context/current-client.tsx';
import { useDocumentTitle } from '../hooks/use-document-title.ts';
import { useElementWidth } from '../hooks/use-element-width.ts';
import { t } from '../i18n/index.ts';
import { tagHref } from '../navigation.ts';
import { saveBlob } from '../save-file.ts';
import buttons from '../styles/buttons.module.css';
import surfaces from '../styles/surfaces.module.css';
import { safeStorage } from '../theme/theme.ts';
import styles from './LabelsPage.module.css';
import { QueryState } from './query-state.tsx';
import type { PathEntry } from '../../shared/schemas/common.ts';
import type { ClientTree } from '../../shared/schemas/responses.ts';
import type { UseQueryResult } from '@tanstack/react-query';
import type { CSSProperties } from 'react';

// Label sheets: one QR code per rack, device, patch panel, or run at a property
// (or in one room or rack), each opening the node's page when scanned, laid out on the
// stock the person prints on: a Letter or A4 sheet of die-cut labels, labeler
// tape, or a thermal roll. Each stock's geometry is its datasheet's
// (shared/labels.ts), handed to the stylesheet in millimeters, and each prints
// on a named page of exactly its size. What a label says under its name is
// chosen per print and remembered on this device, like the other view choices.
// Nothing is fetched to draw a code; the print stylesheet leaves only the
// labels on the page.

interface LabelsPageProps {
  readonly scope: 'property' | 'room' | 'rack' | 'item';
  readonly id: string;
}

const STOCK_OPTIONS = LABEL_STOCK_IDS.map((id) => ({ value: id, label: LABEL_STOCKS[id].name }));
const EXPORT_OPTIONS = LABEL_EXPORT_VENDORS.map((id) => ({
  value: id,
  label: LABEL_EXPORT_PROFILES[id].label,
}));

/** The stock this device last printed on; the default when it has none kept or an unknown one. */
function readStock(): LabelStockId {
  const kept = safeStorage()?.getItem(LABEL_STOCK_STORAGE_KEY) ?? null;
  return LABEL_STOCK_IDS.find((id) => id === kept) ?? DEFAULT_LABEL_STOCK;
}

/** The lines this device last chose; the default when none are kept or the value is unreadable. */
function readFields(): readonly LabelField[] {
  const kept = safeStorage()?.getItem(LABEL_FIELDS_STORAGE_KEY) ?? null;
  if (kept === null) {
    return DEFAULT_LABEL_FIELDS;
  }
  try {
    const parsed: unknown = JSON.parse(kept);
    return Array.isArray(parsed)
      ? LABEL_FIELDS.filter((field) => parsed.includes(field))
      : DEFAULT_LABEL_FIELDS;
  } catch {
    return DEFAULT_LABEL_FIELDS;
  }
}

/** The stock and the lines, read from this device and written back on every change. */
function useLabelChoices() {
  const [stockId, setStockId] = useState(readStock);
  const [fields, setFields] = useState(readFields);
  const chooseStock = (value: string) => {
    const next = LABEL_STOCK_IDS.find((id) => id === value) ?? DEFAULT_LABEL_STOCK;
    setStockId(next);
    safeStorage()?.setItem(LABEL_STOCK_STORAGE_KEY, next);
  };
  const toggleField = (field: LabelField, on: boolean) => {
    const next = LABEL_FIELDS.filter((entry) => (entry === field ? on : fields.includes(entry)));
    setFields(next);
    safeStorage()?.setItem(LABEL_FIELDS_STORAGE_KEY, JSON.stringify(next));
  };
  return { stock: LABEL_STOCKS[stockId], stockId, chooseStock, fields, toggleField };
}

type StockStyle = CSSProperties & Record<`--${string}`, string | number>;

function mm(value: number): string {
  return `${String(value)}mm`;
}

/** The stock's geometry and the label type sizes, handed to the stylesheet as custom properties. */
function stockStyle(stock: LabelStock): StockStyle {
  const label: StockStyle = {
    '--label-width': mm(stock.labelWidthMm),
    '--label-height': mm(stock.labelHeightMm),
    '--label-padding': mm(LABEL_PADDING_MM),
    '--label-name-size': `${String(LABEL_NAME_POINTS)}pt`,
    '--label-line-size': `${String(LABEL_LINE_POINTS)}pt`,
    '--label-line-height': LABEL_LINE_HEIGHT,
  };
  return stock.kind === 'roll'
    ? label
    : {
        ...label,
        '--label-columns': stock.columns,
        '--sheet-width': mm(stock.pageWidthMm),
        '--sheet-height': mm(stock.pageHeightMm),
        '--sheet-margin-top': mm(stock.marginTopMm),
        '--sheet-margin-left': mm(stock.marginLeftMm),
        '--label-column-gap': mm(stock.columnGapMm),
        '--label-row-gap': mm(stock.rowGapMm),
      };
}

interface LabelFaceProps {
  readonly kind: string;
  readonly title: string;
  readonly url: string;
  readonly alt: string;
  readonly facts: LabelFacts;
  readonly fields: readonly LabelField[];
  readonly stock: LabelStock;
}

/**
 * One label: the code at the left edge, the name, and the chosen lines that
 * fit. The lines the label has room for and nothing to say on go to its path,
 * the line that runs longest ("Fifth Avenue Clinic › Server room › MDF-A"), so
 * it wraps rather than ending in an ellipsis on a label with room to spare.
 */
function LabelFace({ kind, title, url, alt, facts, fields, stock }: LabelFaceProps) {
  const { lines } = labelLines(facts, fields, stock);
  const spare = detailLineCapacity(stock) - lines.length;
  return (
    <li className={styles['label']} data-kind={kind}>
      <QrCode className={styles['code']} value={url} label={alt} />
      <span className={styles['words']}>
        <span className={styles['name']}>{title}</span>
        {lines.map((line) => {
          const wraps = line.field === 'path' && spare > 0;
          return (
            <span
              key={line.field}
              className={styles['line']}
              data-wraps={wraps ? '' : undefined}
              style={wraps ? { WebkitLineClamp: 1 + spare } : undefined}
            >
              {line.text}
            </span>
          );
        })}
      </span>
    </li>
  );
}

interface Printable {
  readonly id: string;
  readonly kind: string;
  readonly title: string;
  readonly url: string;
  readonly alt: string;
  readonly facts: LabelFacts;
}

function labelPrintable(row: LabelRow): Printable {
  return {
    id: row.id,
    kind: row.kind,
    title: row.name,
    url: `${window.location.origin}${tagHref(row.nodeType, row.id)}`,
    alt: t('qr_code.opening', { name: row.name }),
    facts: row,
  };
}

/** A wire flag for one end of a run: the cable ID, the end, and where it goes. */
function flagPrintable(flag: WireLabel): Printable {
  const title = flag.cableId === '' ? flag.runLabel : flag.cableId;
  return {
    id: flag.id,
    kind: 'wire',
    title,
    url: `${window.location.origin}${tagHref('drop', flag.dropId)}`,
    alt: t('qr_code.opening_run', { name: title }),
    facts: wireLabelFacts(flag),
  };
}

interface PrintedProps {
  readonly items: readonly Printable[];
  readonly stock: LabelStock;
  readonly fields: readonly LabelField[];
  /** "Label sheet", "Wire flag sheet": each page's name, numbered. */
  readonly sheetName: string;
  /** What a roll's list is called when the labels are not on sheets. */
  readonly rollName: string;
}

/** A sheet's width in CSS pixels, at the size it prints. */
function sheetPixels(stock: LabelStock): number {
  return stock.kind === 'roll' ? 0 : (stock.pageWidthMm / MM_PER_INCH) * CSS_PX_PER_INCH;
}

/**
 * How much a sheet is drawn down on screen to fit the room there is: whole on a
 * phone, where a Letter page is twice the screen's width and was cut off at its
 * edge with no way to see the rest, and at its true size wherever it fits. 1
 * before the room is measured.
 */
export function sheetZoom(room: number, sheet: number): number {
  return room <= 0 || sheet <= 0 ? 1 : Math.min(1, room / sheet);
}

/** The labels on their stock: a page per sheet, or one list of labels a page each. */
function Printed({ items, stock, fields, sheetName, rollName }: PrintedProps) {
  const [measure, room] = useElementWidth(true);
  const face = (item: Printable) => (
    <LabelFace
      key={item.id}
      kind={item.kind}
      title={item.title}
      url={item.url}
      alt={item.alt}
      facts={item.facts}
      fields={fields}
      stock={stock}
    />
  );
  if (stock.kind === 'roll') {
    return (
      <ol
        className={styles['roll']}
        style={stockStyle(stock)}
        data-page={stock.page}
        aria-label={rollName}
      >
        {items.map((item) => face(item))}
      </ol>
    );
  }
  const sheetsStyle: StockStyle = {
    ...stockStyle(stock),
    '--sheet-zoom': sheetZoom(room, sheetPixels(stock)),
  };
  return (
    <div ref={measure} className={styles['sheets']} style={sheetsStyle}>
      {pagesOf(items, stock).map((sheet, index) => (
        <ol
          // A sheet is known by the first label on it.
          key={sheet[0]?.id ?? ''}
          className={styles['sheet']}
          data-page={stock.page}
          aria-label={`${sheetName} ${String(index + 1)}`}
        >
          {sheet.map((item) => face(item))}
        </ol>
      ))}
    </div>
  );
}

/** "6 labels on 1 sheet.", or "6 labels." on a roll. */
function countText(count: number, stock: LabelStock): string {
  const labels = `${String(count)} ${count === 1 ? 'label' : 'labels'}`;
  if (stock.kind === 'roll' || count === 0) {
    return `${labels}.`;
  }
  const pages = pagesOf(Array.from({ length: count }), stock).length;
  return `${labels} on ${String(pages)} ${pages === 1 ? 'sheet' : 'sheets'}.`;
}

/** "Serial and IP address": the chosen lines some label had no room for, in print order. */
function leftOffText(
  facts: readonly LabelFacts[],
  fields: readonly LabelField[],
  stock: LabelStock,
): string {
  const leftOff = new Set(facts.flatMap((entry) => labelLines(entry, fields, stock).leftOff));
  const names = LABEL_FIELDS.filter((field) => leftOff.has(field)).map(
    (field) => LABEL_FIELD_LABELS[field],
  );
  if (names.length === 0) {
    return '';
  }
  const list =
    names.length === 1
      ? (names[0] ?? '')
      : `${names.slice(0, -1).join(', ')} and ${names.at(-1) ?? ''}`;
  const capacity = detailLineCapacity(stock);
  return `${stock.name} has room for ${String(capacity)} ${capacity === 1 ? 'line' : 'lines'} under the name: ${list} left off where a label had more.`;
}

/** For a roll, how to set the labeler up; nothing for a sheet. */
function stockHint(stock: LabelStock): string | undefined {
  return stock.kind === 'roll'
    ? `Each label prints as its own ${String(stock.labelWidthMm)} × ${String(stock.labelHeightMm)} mm page: set the printer's paper to that size.`
    : undefined;
}

interface LabelsProps {
  readonly title: string;
  readonly path: readonly PathEntry[];
  readonly tree: UseQueryResult<ClientTree>;
  /** Every label the node offers, once the tree has loaded. */
  readonly rows: readonly LabelRow[] | undefined;
  /** Both-ends wire flags for the runs here; [] where none apply. */
  readonly wireRows: readonly WireLabel[];
  /** The kinds there can be labels for here; every kind when left out. */
  readonly offered?: readonly LabelKind[] | undefined;
  /** True when printing a single device's label; skips the kind filter. */
  readonly single?: boolean | undefined;
}

function Labels({
  title,
  path,
  tree,
  rows,
  wireRows,
  offered = LABEL_KINDS,
  single = false,
}: LabelsProps) {
  const [kinds, setKinds] = useState<readonly LabelKind[]>(DEFAULT_LABEL_KINDS);
  const [wireEnds, setWireEnds] = useState(false);
  const [exportVendor, setExportVendor] = useState<LabelExportVendor>('dymo');
  const { stock, stockId, chooseStock, fields, toggleField } = useLabelChoices();
  // A field seat prints a label and exports nothing.
  const exports = useMayWrite()();
  const chosen = single ? (rows ?? []) : (rows?.filter((row) => kinds.includes(row.kind)) ?? []);
  const flags = wireEnds ? wireRows : [];
  const nothing = chosen.length === 0 && flags.length === 0;
  const toggleKind = (kind: LabelKind, on: boolean) => {
    setKinds(on ? [...kinds, kind] : kinds.filter((entry) => entry !== kind));
  };
  const downloadVendorCsv = () => {
    const origin = window.location.origin;
    const csv = buildLabelExportCsv({
      vendor: exportVendor,
      rows: chosen,
      wireRows: flags,
      fields,
      urlFor: (nodeType, id) => `${origin}${tagHref(nodeType, id)}`,
    });
    saveBlob(
      new Blob([csv], { type: 'text/csv;charset=utf-8' }),
      labelExportFileName(title, exportVendor),
    );
  };
  const leftOff = leftOffText(
    [...chosen, ...flags.map((flag) => wireLabelFacts(flag))],
    fields,
    stock,
  );
  return (
    <div className={styles['page']}>
      <div className={styles['intro']}>
        <Breadcrumb path={path} />
        <PageHeader
          title={
            single
              ? t('labels_page.label_for_one', { name: title })
              : t('labels_page.labels_for_many', { name: title })
          }
          lead={
            single ? t('labels_page.a_replacement_qr_sticker') : t('labels_page.a_qr_code_for_the')
          }
          actions={
            <>
              {exports ? (
                <button
                  className={buttons['secondary']}
                  type="button"
                  disabled={nothing}
                  onClick={downloadVendorCsv}
                >
                  <Icon name="download" />
                  {t('audit_log.download_csv')}
                </button>
              ) : null}
              <button
                className={buttons['primary']}
                type="button"
                disabled={nothing}
                onClick={() => {
                  window.print();
                }}
              >
                <Icon name="file-text" />
                {t('labels_page.print')}
              </button>
            </>
          }
        />
      </div>
      <div className={styles['controls']}>
        <Section title={t('labels_page.what_to_print')}>
          {single ? null : (
            <fieldset className={styles['kinds']}>
              <legend className={styles['legend']}>{t('labels_page.print_labels_for')}</legend>
              {offered.map((kind) => (
                <CheckboxField
                  key={kind}
                  label={LABEL_KIND_LABELS[kind]}
                  checked={kinds.includes(kind)}
                  onChange={(on) => {
                    toggleKind(kind, on);
                  }}
                />
              ))}
              {/* The wire flags are one more thing to print, so they are
                  chosen with the rest. */}
              {wireRows.length === 0 ? null : (
                <CheckboxField
                  label={t('labels_page.wire_flags_both_ends')}
                  checked={wireEnds}
                  onChange={setWireEnds}
                />
              )}
            </fieldset>
          )}
          <fieldset className={styles['kinds']}>
            <legend className={styles['legend']}>{t('labels_page.under_the_name')}</legend>
            {LABEL_FIELDS.map((field) => (
              <CheckboxField
                key={field}
                label={LABEL_FIELD_LABELS[field]}
                checked={fields.includes(field)}
                onChange={(on) => {
                  toggleField(field, on);
                }}
              />
            ))}
          </fieldset>
          <SelectField
            label={t('labels_page.stock')}
            value={stockId}
            onChange={chooseStock}
            options={STOCK_OPTIONS}
            hint={stockHint(stock)}
          />
          {exports ? (
            <SelectField
              label={t('labels_page.labeler_export')}
              value={exportVendor}
              onChange={(value) => {
                const found = LABEL_EXPORT_VENDORS.find((entry) => entry === value);
                if (found !== undefined) {
                  setExportVendor(found);
                }
              }}
              options={EXPORT_OPTIONS}
              hint={LABEL_EXPORT_PROFILES[exportVendor].hint}
            />
          ) : null}
        </Section>
      </div>
      {/* What will print, as it will print: beside the choices on a wide
          screen, the way a print preview stands beside its settings. */}
      <section className={styles['preview']} aria-label={t('labels_page.print_preview')}>
        <div className={styles['notes']}>
          {rows === undefined ? (
            <p>{t('labels_page.loading_the_labels')}</p>
          ) : (
            <>
              {chosen.length === 0 && flags.length > 0 ? null : (
                <p>{countText(chosen.length, stock)}</p>
              )}
              {/* The flags print on a sheet or a roll of their own. */}
              {flags.length === 0 ? null : (
                <p>{plural(flags.length, 'wire flag', 'wire flags')}.</p>
              )}
            </>
          )}
          {leftOff === '' ? null : <p>{leftOff}</p>}
        </div>
        {tree.isError ? (
          <StatusMessage tone="error">{t('labels_page.could_not_load_the_labels')}</StatusMessage>
        ) : null}
        {rows === undefined ? null : nothing ? (
          <div className={surfaces['empty']}>
            <Icon name="panel" size="1.5rem" />
            <p>{t('labels_page.nothing_to_print_choose_what')}</p>
          </div>
        ) : chosen.length === 0 ? null : (
          <Printed
            items={chosen.map((row) => labelPrintable(row))}
            stock={stock}
            fields={fields}
            sheetName="Label sheet"
            rollName={stock.kind === 'roll' ? stock.list : ''}
          />
        )}
        {flags.length === 0 ? null : (
          <Printed
            items={flags.map((flag) => flagPrintable(flag))}
            stock={stock}
            fields={fields}
            sheetName="Wire flag sheet"
            rollName="Wire flags"
          />
        )}
      </section>
    </div>
  );
}

/** The client tree a record's labels are drawn from, and the record's property in it once read. */
function useLabelTree(path: readonly PathEntry[] | undefined) {
  const clientId = path?.[0]?.id ?? null;
  const propertyId = path?.[1]?.id;
  useReportCurrentClient(clientId);
  const tree = useClientTree(clientId);
  const branch =
    tree.data === undefined || propertyId === undefined
      ? undefined
      : findProperty(tree.data, propertyId);
  return { tree, branch };
}

/** "Rack 1 labels" in the browser tab, once the record's name is known. */
function useLabelsTitle(name: string | undefined) {
  useDocumentTitle(name === undefined ? undefined : `${name} labels`);
}

function PropertyLabels({ id }: { readonly id: string }) {
  const property = useProperty(id);
  useLabelsTitle(property.data?.property.name);
  const { tree, branch } = useLabelTree(property.data?.path);
  return (
    <QueryState
      query={property}
      what="property"
      render={({ property: data, path }) => (
        <Labels
          title={data.name}
          path={[...path, { type: 'property', id, name: 'Labels' }]}
          tree={tree}
          rows={branch === undefined ? undefined : labelRows(branch)}
          wireRows={branch === undefined ? [] : wireLabelRows(branch)}
        />
      )}
    />
  );
}

function RoomLabels({ id }: { readonly id: string }) {
  const room = useRoom(id);
  useLabelsTitle(room.data?.room.name);
  const { tree, branch } = useLabelTree(room.data?.path);
  const rows = branch === undefined ? undefined : roomLabelRows(branch, id);
  // A run's flags print with the room the run is filed in.
  const runs = new Set(rows?.filter((row) => row.kind === 'run').map((row) => row.id));
  return (
    <QueryState
      query={room}
      what="room"
      render={({ room: data, path }) => (
        <Labels
          title={data.name}
          path={[...path, { type: 'room', id, name: 'Labels' }]}
          tree={tree}
          rows={rows}
          wireRows={
            branch === undefined
              ? []
              : wireLabelRows(branch).filter((flag) => runs.has(flag.dropId))
          }
          offered={ROOM_LABEL_KINDS}
        />
      )}
    />
  );
}

function RackLabels({ id }: { readonly id: string }) {
  const rack = useRack(id);
  useLabelsTitle(rack.data?.rack.name);
  const { tree, branch } = useLabelTree(rack.data?.path);
  return (
    <QueryState
      query={rack}
      what="rack"
      render={({ rack: data, path }) => (
        <Labels
          title={data.name}
          path={[...path, { type: 'rack', id, name: 'Labels' }]}
          tree={tree}
          rows={branch === undefined ? undefined : rackLabelRows(branch, id)}
          wireRows={[]}
          offered={RACK_LABEL_KINDS}
        />
      )}
    />
  );
}

function ItemLabels({ id }: { readonly id: string }) {
  const item = useItem(id);
  const { tree, branch } = useLabelTree(item.data?.path);
  useDocumentTitle(
    item.data === undefined
      ? undefined
      : t('labels_page.label_document_title', { name: item.data.item.name }),
  );
  return (
    <QueryState
      query={item}
      what="device"
      render={({ item: data, path }) => (
        <Labels
          title={data.name}
          path={[...path, { type: 'item', id, name: t('item_links.label') }]}
          tree={tree}
          rows={branch === undefined ? undefined : itemLabelRows(branch, id)}
          wireRows={[]}
          single
        />
      )}
    />
  );
}

export function LabelsPage({ scope, id }: LabelsPageProps) {
  switch (scope) {
    case 'property': {
      return <PropertyLabels id={id} />;
    }
    case 'room': {
      return <RoomLabels id={id} />;
    }
    case 'rack': {
      return <RackLabels id={id} />;
    }
    case 'item': {
      return <ItemLabels id={id} />;
    }
  }
}
