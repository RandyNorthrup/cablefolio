// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { type ReactNode, useMemo, useState } from 'react';
import { Link, useParams } from 'wouter';
import * as z from 'zod/mini';
import { CAPACITY_BANDS, type CapacityBand } from '../../shared/capacity.ts';
import { BULK_EDIT_MAX_ROWS, RESOURCE_PAGE_SIZE } from '../../shared/constants.ts';
import { midSentence } from '../../shared/mid-sentence.ts';
import {
  RESOURCE_TABS,
  RESOURCE_TYPES,
  resourceCellText,
  type ResourceColumn,
  resourceColumns,
  type ResourceRow,
  type ResourceScope,
  type ResourceType,
  resourceTypeSchema,
  type SortDirection,
} from '../../shared/schemas/resources.ts';
import { CAPACITY_LEGEND_MARKS, capacityMark } from '../../shared/status-marks.ts';
import { useClients, useMapProperties } from '../api/hooks.ts';
import { resourceCsvHref, resourceExportHref, useResource } from '../api/resources.ts';
import { useFieldSeat, useMayWrite, useSession } from '../auth/session.ts';
import { ShowArchived } from '../components/Archive.tsx';
import fields from '../components/form/fields.module.css';
import { FilterMenu } from '../components/form/FilterMenu.tsx';
import { Icon } from '../components/Icon.tsx';
import { PageHeader } from '../components/PageHeader.tsx';
import { PopoverButton, POPOVER_CHOICE_CLASS } from '../components/PopoverButton.tsx';
import { SavedViews } from '../components/SavedViews.tsx';
import { Section } from '../components/Section.tsx';
import { StatusLegend, StatusMark } from '../components/StatusMark.tsx';
import { TabStrip } from '../components/TabStrip.tsx';
import { TagChips } from '../components/TagChips.tsx';
import { Toolbar, ToolbarSelect } from '../components/Toolbar.tsx';
import { useReportCurrentClient } from '../context/current-client.tsx';
import { useDocumentTitle } from '../hooks/use-document-title.ts';
import { t } from '../i18n/index.ts';
import buttons from '../styles/buttons.module.css';
import surfaces from '../styles/surfaces.module.css';
import {
  allMatchingRows,
  BULK_STATUS_ROUTE,
  bulkRowName,
  type BulkType,
  isBulkType,
} from './bulk-edit.ts';
import { BulkEditSheet } from './BulkEditSheet.tsx';
import { QueryState } from './query-state.tsx';
import styles from './ResourcesPage.module.css';
import {
  applyView,
  captureView,
  readSavedViews,
  type SavedView,
  writeSavedViews,
} from './saved-views.ts';

// The estate-wide Resources view. One generic, server-driven table per record
// type: the Worker filters, sorts, and pages; this page only chooses the type,
// the scope, the columns to show, and the per-column filters, and remembers a
// filter set by name (F2, in localStorage per account until a table earns a
// migration of its own). `ResourceView` is the whole thing for one type, so the
// Racks quick page is the same view fixed to one tab.

interface Sort {
  readonly key: string;
  readonly dir: SortDirection;
}

/** The next sort after clicking a column: ascending first, then reversed. */
function nextSort(current: Sort | null, key: string): Sort {
  if (current?.key === key && current.dir === 'asc') {
    return { key, dir: 'desc' };
  }
  return { key, dir: 'asc' };
}

const ARIA_SORT: Readonly<Record<SortDirection, 'ascending' | 'descending'>> = {
  asc: 'ascending',
  desc: 'descending',
};

function scopeValue(scope: ResourceScope | null): string {
  return scope === null ? '' : `${scope.type}:${scope.id}`;
}

/** The scope select: everywhere, or one client, or one property. */
function ScopeSelect({
  scope,
  onChange,
}: {
  readonly scope: ResourceScope | null;
  readonly onChange: (scope: ResourceScope | null) => void;
}) {
  const clients = useClients();
  const properties = useMapProperties();
  return (
    <ToolbarSelect
      label={t('vlans.scope')}
      value={scopeValue(scope)}
      onChange={(raw) => {
        if (raw === '') {
          onChange(null);
          return;
        }
        const separator = raw.indexOf(':');
        const type = raw.slice(0, separator);
        onChange({
          type: type === 'property' ? 'property' : 'client',
          id: raw.slice(separator + 1),
        });
      }}
    >
      <option value="">{t('resources_page.everywhere')}</option>
      <optgroup label={t('map_page.client')}>
        {(clients.data?.clients ?? []).map((client) => (
          <option key={client.id} value={`client:${client.id}`}>
            {client.name}
          </option>
        ))}
      </optgroup>
      <optgroup label={t('resources_page.property')}>
        {(properties.data?.properties ?? []).map((property) => (
          <option key={property.id} value={`property:${property.id}`}>
            {property.clientName} › {property.name}
          </option>
        ))}
      </optgroup>
    </ToolbarSelect>
  );
}

/** The capacity band a cell reads at, or null for a cell without one. */
function bandOf(row: ResourceRow, key: string): CapacityBand | null {
  const raw = row.bands?.[key];
  return CAPACITY_BANDS.find((band) => band === raw) ?? null;
}

/**
 * An address that leaves the app (a contact's phone or email) rather
 * than a page inside it: a plain anchor, since the router's link would try to
 * open it as a route.
 */
const OUTSIDE_HREF = /^(?:mailto|tel):/u;

/**
 * A text value on one line that a short column cuts with an ellipsis: the
 * grid round it lets the column shrink below the value's width (the
 * stylesheet says how). A figure is never cut, so it goes without.
 */
function OneLine({
  numeric,
  children,
}: {
  readonly numeric: boolean;
  readonly children: ReactNode;
}) {
  if (numeric) {
    return children;
  }
  return (
    <span className={styles['fit']}>
      <span className={styles['clip']}>{children}</span>
    </span>
  );
}

/** One cell: a link when the Worker set an href for it, plain text otherwise. */
function Cell({ row, column }: { readonly row: ResourceRow; readonly column: ResourceColumn }) {
  if (column.key === 'tags' && row.tags !== undefined) {
    // Without a tag the cell is empty, and the stylesheet draws an empty cell's dash.
    return row.tags.length === 0 ? '' : <TagChips tags={row.tags} />;
  }
  const value = resourceCellText(column.key, row.cells[column.key] ?? '');
  const href = row.links[column.key];
  const numeric = column.numeric === true;
  // A capacity figure carries the band it reads at, drawn as the band's mark -
  // its color and its shape - the same mark the capacity key above the table
  // and the floor plan's rooms use.
  const band = bandOf(row, column.key);
  if (band !== null && value !== '') {
    return <StatusMark mark={capacityMark(band)} value={value} />;
  }
  if (value === '') {
    return value;
  }
  if (href === undefined) {
    return <OneLine numeric={numeric}>{value}</OneLine>;
  }
  if (OUTSIDE_HREF.test(href)) {
    return (
      <OneLine numeric={numeric}>
        <a className={styles['cell-link']} href={href}>
          {value}
        </a>
      </OneLine>
    );
  }
  return (
    <OneLine numeric={numeric}>
      <Link className={styles['cell-link']} href={href}>
        {value}
      </Link>
    </OneLine>
  );
}

function cellClass(column: ResourceColumn): string {
  return (column.numeric === true ? styles['number'] : styles['text']) ?? '';
}

/**
 * The whole of a text cell, as its tooltip, since the cell shows as much as
 * fits and ellipses the rest. A number is short enough to read and a blank cell
 * has nothing to say. A capacity figure names its band too, so the color is
 * never the only way to read it.
 */
function cellTitle(row: ResourceRow, column: ResourceColumn): string | undefined {
  const value = resourceCellText(column.key, row.cells[column.key] ?? '');
  if (column.numeric === true || value === '') {
    return undefined;
  }
  const band = bandOf(row, column.key);
  return band === null ? value : `${value} · ${capacityMark(band).label}`;
}

/**
 * The value a text cell's floor measures (`.text::after` in the
 * stylesheet): the words the cell can cut. A figure, a capacity mark, and a
 * row of tags are never cut, so they set their column's width themselves.
 */
function cellFloor(row: ResourceRow, column: ResourceColumn): string | undefined {
  const value = resourceCellText(column.key, row.cells[column.key] ?? '');
  const chips = column.key === 'tags' && row.tags !== undefined;
  const uncut = column.numeric === true || chips || bandOf(row, column.key) !== null;
  return uncut || value === '' ? undefined : value;
}

/**
 * What the table says when it has no rows: that the filters match nothing only
 * when there are filters, else that there is nothing of the kind to show. The
 * Files tab of an estate with no files said "Nothing matches these filters"
 * above a row of empty filter boxes.
 */
function noneText(label: string, filtering: boolean, scoped: boolean): string {
  if (filtering) {
    return 'Nothing matches these filters.';
  }
  const noun = midSentence(label);
  return scoped ? `No ${noun} in this scope.` : `No ${noun} to show.`;
}

/** Rows chosen for a bulk edit, by id, kept across pages and filters. */
interface Selection {
  readonly type: BulkType;
  readonly chosen: ReadonlyMap<string, ResourceRow>;
  readonly onToggle: (row: ResourceRow, on: boolean) => void;
  readonly onTogglePage: (rows: readonly ResourceRow[], on: boolean) => void;
}

interface TableProps {
  readonly label: string;
  readonly rows: readonly ResourceRow[];
  readonly columns: readonly ResourceColumn[];
  readonly sort: Sort | null;
  readonly filters: Readonly<Record<string, string>>;
  readonly onSort: (key: string) => void;
  readonly onFilter: (key: string, value: string) => void;
  /** Present on the tables whose rows can be set together; adds the checkbox column. */
  readonly selection?: Selection | undefined;
  /** What the table says with no rows (`noneText`). */
  readonly none: string;
}

/** The checkbox heading the selection column: every row on this page, some, or none. */
function PageCheckbox({
  rows,
  selection,
}: {
  readonly rows: readonly ResourceRow[];
  readonly selection: Selection;
}) {
  const onPage = rows.filter((row) => selection.chosen.has(row.id)).length;
  const all = rows.length > 0 && onPage === rows.length;
  return (
    <input
      type="checkbox"
      className={styles['select']}
      aria-label={t('resources_page.select_every_row_on_this')}
      checked={all}
      disabled={rows.length === 0}
      ref={(box) => {
        if (box !== null) {
          box.indeterminate = onPage > 0 && !all;
        }
      }}
      onChange={(event) => {
        selection.onTogglePage(rows, event.target.checked);
      }}
    />
  );
}

function ResourceTable({
  label,
  rows,
  columns,
  sort,
  filters,
  onSort,
  onFilter,
  selection,
  none,
}: TableProps) {
  const span = columns.length + (selection === undefined ? 0 : 1);
  // The leading column (the name, as a rule) stays in view as the table scrolls
  // sideways on a desktop, beside the checkboxes when there are any.
  const leadClass = `${styles['lead-cell'] ?? ''} ${selection === undefined ? '' : (styles['after-select'] ?? '')}`;
  const classOf = (column: ResourceColumn, index: number) =>
    index === 0 ? `${cellClass(column)} ${leadClass}` : cellClass(column);
  return (
    <div className={`${surfaces['scroll'] ?? ''} ${styles['grid'] ?? ''}`}>
      <table className={`${surfaces['table'] ?? ''} ${styles['table'] ?? ''}`} aria-label={label}>
        <thead>
          <tr>
            {selection === undefined ? null : (
              <th scope="col" className={styles['select-cell']}>
                <PageCheckbox rows={rows} selection={selection} />
              </th>
            )}
            {columns.map((column, index) => {
              const active = sort?.key === column.key;
              return (
                <th
                  key={column.key}
                  scope="col"
                  className={classOf(column, index)}
                  aria-sort={active ? ARIA_SORT[sort.dir] : undefined}
                >
                  <button
                    className={styles['sort']}
                    type="button"
                    onClick={() => {
                      onSort(column.key);
                    }}
                  >
                    {column.label}
                    <Icon
                      name={active && sort.dir === 'desc' ? 'arrow-down' : 'arrow-up'}
                      className={active ? styles['sort-icon'] : styles['sort-icon-idle']}
                      size="0.9rem"
                    />
                  </button>
                </th>
              );
            })}
          </tr>
          <tr>
            {selection === undefined ? null : (
              <th scope="col" className={styles['select-cell']}>
                <span className={surfaces['visually-hidden']}>{t('resources_page.selected')}</span>
              </th>
            )}
            {columns.map((column, index) => (
              <th key={column.key} scope="col" className={classOf(column, index)}>
                <input
                  className={`${fields['input'] ?? ''} ${styles['filter-input'] ?? ''}`}
                  type="search"
                  // A box's own width is twenty characters unless told
                  // otherwise, and the table sized every column at least
                  // that wide (190px at 3440px, a two-digit column
                  // included). One character leaves the column's width to
                  // its heading and values; the stylesheet fills the column.
                  size={1}
                  aria-label={`Filter by ${midSentence(column.label)}`}
                  value={filters[column.key] ?? ''}
                  onChange={(event) => {
                    onFilter(column.key, event.target.value);
                  }}
                />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td className={styles['none']} colSpan={span}>
                {none}
              </td>
            </tr>
          ) : null}
          {rows.map((row) => (
            <tr key={row.id}>
              {selection === undefined ? null : (
                <td className={styles['select-cell']}>
                  <input
                    type="checkbox"
                    className={styles['select']}
                    aria-label={`Select ${bulkRowName(selection.type, row)}`}
                    checked={selection.chosen.has(row.id)}
                    onChange={(event) => {
                      selection.onToggle(row, event.target.checked);
                    }}
                  />
                </td>
              )}
              {columns.map((column, index) => (
                <td
                  key={column.key}
                  className={classOf(column, index)}
                  data-tooltip={cellTitle(row, column)}
                  data-floor={cellFloor(row, column)}
                >
                  <Cell row={row} column={column} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

interface PagerProps {
  readonly page: number;
  readonly pageSize: number;
  readonly shown: number;
  readonly total: number;
  readonly onPage: (page: number) => void;
  /** The key to the marks the table draws, where it draws any. */
  readonly legend: ReactNode;
}

function Pager({ page, pageSize, shown, total, onPage, legend }: PagerProps) {
  const start = total === 0 ? 0 : page * pageSize + 1;
  const end = page * pageSize + shown;
  const hasPrevious = page > 0;
  const hasNext = end < total;
  return (
    <div className={styles['pager']}>
      {/* With no rows the table's own row says so ("No files to show."), so
          the count is spoken but not shown: the Files tab printed the
          empty state twice, once in the table and once under it. */}
      <p className={total === 0 ? surfaces['visually-hidden'] : styles['count']} role="status">
        {total === 0 ? 'No rows' : `Showing ${String(start)}–${String(end)} of ${String(total)}`}
      </p>
      {legend}
      {/* One page has nowhere to go: the count says it all, and two
          grayed-out buttons only looked like a control that was broken. */}
      {hasPrevious || hasNext ? (
        <div className={styles['pager-buttons']}>
          <button
            className={buttons['secondary']}
            type="button"
            disabled={!hasPrevious}
            onClick={() => {
              onPage(page - 1);
            }}
          >
            {t('import_review_page.previous')}
          </button>
          <button
            className={buttons['secondary']}
            type="button"
            disabled={!hasNext}
            onClick={() => {
              onPage(page + 1);
            }}
          >
            {t('import_review_page.next')}
          </button>
        </div>
      ) : null}
    </div>
  );
}

interface ResourceViewProps {
  readonly type: ResourceType;
  /** The table's heading; the kind of record ("Devices") unless the page says otherwise. */
  readonly title?: string | undefined;
}

/** The whole Resources view for one record type: controls, table, and pager. */
export function ResourceView({ type, title = RESOURCE_TABS[type].label }: ResourceViewProps) {
  const session = useSession();
  const userId = session.data?.authenticated === true ? (session.data.userId ?? null) : null;
  const columns = useMemo(() => resourceColumns(type), [type]);
  const [scope, setScope] = useState<ResourceScope | null>(null);
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [sort, setSort] = useState<Sort | null>(null);
  const [page, setPage] = useState(0);
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  // Archived clients and properties stay out of the tables until asked for.
  const [showArchived, setShowArchived] = useState(false);
  const [views, setViews] = useState<SavedView[]>(() => readSavedViews(userId, type));
  // The rows chosen for a bulk edit, by id, kept across pages.
  const [chosen, setChosen] = useState<ReadonlyMap<string, ResourceRow>>(new Map());
  const mayWrite = useMayWrite();
  const fieldSeat = useFieldSeat();
  const [bulkOpen, setBulkOpen] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [selectProblem, setSelectProblem] = useState<string | null>(null);

  const query = {
    scope,
    filters,
    sort: sort?.key ?? null,
    dir: sort?.dir ?? 'asc',
    page,
    pageSize: RESOURCE_PAGE_SIZE,
    archived: showArchived,
  };
  const result = useResource(type, query);
  const visible = columns.filter((column) => !hidden.has(column.key));
  // A download is what the table shows: with columns hidden, only the rest.
  const exportColumns = hidden.size === 0 ? null : visible.map((column) => column.label);

  const filtering = Object.values(filters).some((value) => value.trim() !== '');
  const setFilter = (key: string, value: string) => {
    setFilters((previous) => ({ ...previous, [key]: value }));
    setPage(0);
  };
  const changeScope = (next: ResourceScope | null) => {
    setScope(next);
    setPage(0);
  };
  const changeSort = (key: string) => {
    setSort((previous) => nextSort(previous, key));
    setPage(0);
  };
  const toggleColumn = (key: string) => {
    setHidden((previous) => {
      const next = new Set(previous);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  };
  const clearAll = () => {
    setFilters({});
    setScope(null);
    setSort(null);
    setPage(0);
  };

  const persist = (next: SavedView[]) => {
    setViews(next);
    writeSavedViews(userId, type, next);
  };
  const saveView = (name: string, onSaved: () => void) => {
    persist([...views, captureView(name, { scope, filters, sort, hidden: [...hidden] })]);
    onSaved();
  };
  const applySavedView = (view: SavedView) => {
    const state = applyView(view);
    setScope(state.scope);
    setFilters(state.filters);
    setSort(state.sort);
    setHidden(new Set(state.hidden));
    setPage(0);
  };
  const deleteView = (id: string) => {
    persist(views.filter((view) => view.id !== id));
  };

  // A table's rows are chosen together only for an account that may set
  // their status (a field seat sets a device's or a run's, never a link's).
  const bulkType =
    isBulkType(type) && mayWrite({ method: 'PATCH', path: BULK_STATUS_ROUTE[type] }) ? type : null;
  const toggle = (row: ResourceRow, on: boolean) => {
    setChosen((previous) => {
      const next = new Map(previous);
      if (on) {
        next.set(row.id, row);
      } else {
        next.delete(row.id);
      }
      return next;
    });
  };
  const togglePage = (rows: readonly ResourceRow[], on: boolean) => {
    setChosen((previous) => {
      const next = new Map(previous);
      for (const row of rows) {
        if (on) {
          next.set(row.id, row);
        } else {
          next.delete(row.id);
        }
      }
      return next;
    });
  };
  // Every row the current filters match, up to the most one bulk edit takes.
  const selectAllMatching = async (kind: BulkType) => {
    setSelecting(true);
    setSelectProblem(null);
    try {
      const all = await allMatchingRows(kind, query);
      setChosen(new Map(all.rows.map((row) => [row.id, row])));
      setSelectProblem(
        all.total > all.rows.length
          ? `${String(all.total)} rows match; the first ${String(BULK_EDIT_MAX_ROWS)} are chosen, the most one bulk edit takes.`
          : null,
      );
    } catch (error) {
      setSelectProblem(
        error instanceof Error ? error.message : 'Could not read every matching row',
      );
    } finally {
      setSelecting(false);
    }
  };
  // Rows chosen under another filter stay chosen, so as many checked as match
  // does not say these are the ones that match: the rows in view must be too.
  const matching = result.data?.total ?? 0;
  const inView = result.data?.rows ?? [];
  const allMatchingChosen =
    inView.every((row) => chosen.has(row.id)) &&
    (matching <= inView.length || chosen.size === matching);
  const selection: Selection | undefined =
    bulkType === null
      ? undefined
      : { type: bulkType, chosen, onToggle: toggle, onTogglePage: togglePage };

  const narrowed = filtering || scope !== null || sort !== null;
  return (
    <div className={styles['view']} aria-busy={result.isFetching}>
      <Section
        title={title}
        count={result.data?.total}
        actions={
          // A download is every row the scope and filters match, in the
          // table's sort, with the columns shown — never just the page in view
          // (worker/routes/resources.ts). A field seat reads the table and is
          // refused its export.
          fieldSeat ? undefined : (
            <PopoverButton label={t('resources_page.export')} icon="download" end>
              {() => (
                <>
                  <a
                    className={POPOVER_CHOICE_CLASS}
                    href={resourceCsvHref(type, { ...query, all: true }, exportColumns)}
                    download
                  >
                    {t('resources_page.export_csv')}
                  </a>
                  <a
                    className={POPOVER_CHOICE_CLASS}
                    href={resourceExportHref(type, { ...query, all: true }, 'xlsx', exportColumns)}
                    download
                  >
                    {t('resources_page.export_excel')}
                  </a>
                </>
              )}
            </PopoverButton>
          )
        }
      >
        {bulkType !== null && chosen.size > 0 ? (
          // What is done with the rows checked takes the toolbar's place while
          // any are, so the table does not move under the hand that checks them.
          <Toolbar
            label={t('import_review_page.selected_rows')}
            end={
              <button
                className={`${buttons['primary'] ?? ''} ${buttons['small'] ?? ''}`}
                type="button"
                onClick={() => {
                  setBulkOpen(true);
                }}
              >
                {t('resources_page.set')}
              </button>
            }
          >
            <p className={styles['chosen']} role="status">
              {`${String(chosen.size)} selected`}
            </p>
            {/* It stays once pressed, so the place in the page is not lost with it. */}
            <button
              className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
              type="button"
              disabled={selecting || allMatchingChosen}
              onClick={() => {
                void selectAllMatching(bulkType);
              }}
            >
              {selecting ? 'Selecting…' : `Select all ${String(matching)} matching`}
            </button>
            <button
              className={`${buttons['ghost'] ?? ''} ${buttons['small'] ?? ''}`}
              type="button"
              onClick={() => {
                setChosen(new Map());
                setSelectProblem(null);
              }}
            >
              {t('resources_page.clear_selection')}
            </button>
            {selectProblem === null ? null : <p className={styles['count']}>{selectProblem}</p>}
          </Toolbar>
        ) : (
          <Toolbar
            label={t('resources_page.resources_toolbar')}
            end={
              <>
                <SavedViews
                  views={views}
                  onApply={applySavedView}
                  onSave={saveView}
                  onDelete={(view) => {
                    deleteView(view.id);
                  }}
                />
                <FilterMenu
                  label={t('resources_page.columns')}
                  options={columns.map((column) => ({ value: column.key, label: column.label }))}
                  selected={visible.map((column) => column.key)}
                  onToggle={toggleColumn}
                  button={{
                    icon: 'grid',
                    panelLabel: t('resources_page.columns_to_show'),
                    count: hidden.size === 0 ? 0 : visible.length,
                    end: true,
                  }}
                />
                <ShowArchived
                  pressed={showArchived}
                  onChange={(pressed) => {
                    setShowArchived(pressed);
                    setPage(0);
                  }}
                />
              </>
            }
          >
            <ScopeSelect scope={scope} onChange={changeScope} />
            {narrowed ? (
              <button
                className={`${buttons['ghost'] ?? ''} ${buttons['small'] ?? ''}`}
                type="button"
                onClick={clearAll}
              >
                <Icon name="x" size="0.9rem" />
                <span>{t('client_table.clear')}</span>
              </button>
            ) : null}
          </Toolbar>
        )}
        <QueryState
          query={result}
          what="table"
          render={(data) => (
            <>
              <ResourceTable
                label={RESOURCE_TABS[type].label}
                rows={data.rows}
                columns={visible}
                sort={sort}
                filters={filters}
                onSort={changeSort}
                onFilter={setFilter}
                selection={selection}
                none={noneText(RESOURCE_TABS[type].label, filtering, scope !== null)}
              />
              <Pager
                page={data.page}
                pageSize={data.pageSize}
                shown={data.rows.length}
                total={data.total}
                onPage={setPage}
                legend={
                  type === 'racks' ? (
                    <StatusLegend
                      label={t('plan_editor.capacity_key')}
                      marks={CAPACITY_LEGEND_MARKS}
                    />
                  ) : null
                }
              />
            </>
          )}
        />
      </Section>
      {bulkOpen && bulkType !== null ? (
        <BulkEditSheet
          type={bulkType}
          rows={[...chosen.values()]}
          onClose={() => {
            setBulkOpen(false);
          }}
        />
      ) : null}
    </div>
  );
}

/** The current tab from the URL, or the first one for a bare /resources. */
function tabFromParams(raw: string | undefined): ResourceType {
  const parsed = z.safeParse(resourceTypeSchema, raw);
  return parsed.success ? parsed.data : RESOURCE_TYPES[0];
}

export function ResourcesPage() {
  useReportCurrentClient(null);
  useDocumentTitle('Resources');
  const params = useParams();
  const active = tabFromParams(params['type']);

  return (
    <>
      <PageHeader title={t('resources_page.resources')} lead={RESOURCE_TABS[active].lead} />
      <TabStrip
        label={t('resources_page.record_types')}
        tabs={RESOURCE_TYPES.map((type) => ({
          href: `/resources/${type}`,
          label: RESOURCE_TABS[type].label,
          current: type === active,
        }))}
      />
      <ResourceView key={active} type={active} />
    </>
  );
}
