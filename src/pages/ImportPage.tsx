// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { type ReactNode, useMemo, useState } from 'react';
import { Link } from 'wouter';
import { IMPORT_MAX_ROWS, IMPORT_PREVIEW_ROWS } from '../../shared/constants.ts';
import {
  isRackOnly,
  ITEM_TYPE_DEFINITIONS,
  ITEM_TYPES,
  type ItemType,
  itemTypeSchema,
} from '../../shared/item-types.ts';
import { plural } from '../../shared/plural.ts';
import { RECONCILE_PREVIEW_NAMES, summarizeReconcile } from '../../shared/reconcile.ts';
import {
  COMPETITOR_IMPORT_SOURCES,
  type ImportResult,
  type ImportRow,
  type ImportSourceId,
  importSourceSchema,
} from '../../shared/schemas/import.ts';
import { useClientTree, useRoom } from '../api/hooks.ts';
import { describeApiFailure } from '../api/http.ts';
import { useImportDevices } from '../api/import.ts';
import { BackButton } from '../components/BackButton.tsx';
import { Breadcrumb } from '../components/Breadcrumb.tsx';
import fields from '../components/form/fields.module.css';
import {
  CheckboxField,
  SelectField,
  type SelectOption,
  TextField,
} from '../components/form/fields.tsx';
import { findProperty, propertyItems } from '../components/forms/property-nodes.ts';
import { ImportReviewLink } from '../components/ImportReviewLink.tsx';
import { ImportChoices, ImportFilePicker, ImportStep } from '../components/ImportStep.tsx';
import { MappedColumn } from '../components/MappedColumn.tsx';
import { PageHeader } from '../components/PageHeader.tsx';
import { lockedOption, PlanNote, usePlanFeature } from '../components/PlanFeature.tsx';
import { Section } from '../components/Section.tsx';
import { useReportCurrentClient } from '../context/current-client.tsx';
import { useDocumentTitle } from '../hooks/use-document-title.ts';
import { type ImportFile, useImportFile } from '../hooks/use-import-file.ts';
import { t } from '../i18n/index.ts';
import {
  IMPORT_FIELD_LABELS,
  IMPORT_FIELDS,
  type ImportField,
  mapRows,
  presetMapping,
  toImportRow,
} from '../import/mapping.ts';
import {
  fileKind,
  IMPORT_SOURCE_LIST,
  importSource,
  type ImportSource,
  parseFile,
} from '../import/sources.ts';
import { nodeHref } from '../navigation.ts';
import buttons from '../styles/buttons.module.css';
import surfaces from '../styles/surfaces.module.css';
import styles from './ImportPage.module.css';
import { QueryState } from './query-state.tsx';
import type { AppMessageId } from '../../shared/i18n/locales/en/app.ts';
import type { Item } from '../../shared/schemas/item.ts';
import type { RawTable } from '../import/csv.ts';

// Import devices into a room from a file, in three steps: pick the source
// and the file (or paste its text), check the mapping of columns to fields
// and the type guessed for each row, then import in one request and read
// what was added and what was skipped. Every step's state is local; the
// file never leaves the browser, only the finished rows do.

interface ImportPageProps {
  readonly id: string;
}

type Step =
  | { readonly step: 'pick' }
  | { readonly step: 'map'; readonly table: RawTable; readonly fileName: string }
  | { readonly step: 'done'; readonly result: ImportResult; readonly sent: number };

const STEPS: readonly AppMessageId[] = [
  'migration_import_page.choose_the_file',
  'migration_import_page.map_the_columns',
  'column_picker.done',
];

/** Types a room can hold, as select options; rack-only parts are left out as the item form does. */
const TYPE_OPTIONS = ITEM_TYPES.filter((type) => !isRackOnly(type)).map((type) => ({
  value: type,
  label: ITEM_TYPE_DEFINITIONS[type].label,
}));

const FIELD_OPTIONS = IMPORT_FIELDS.map((field) => ({
  value: field,
  label: IMPORT_FIELD_LABELS[field],
}));

const SOURCE_OPTIONS = IMPORT_SOURCE_LIST.map((source) => ({
  value: source.id,
  label: source.label,
}));

/**
 * The sources offered: every one, with another documentation product's export
 * drawn but not choosable where the plan lacks competitor imports (the Free
 * plan keeps spreadsheets, network tools).
 */
function useSourceOptions(): SelectOption[] {
  const plan = usePlanFeature('competitor_imports');
  return SOURCE_OPTIONS.map((option) =>
    !plan.included && COMPETITOR_IMPORT_SOURCES.has(option.value)
      ? lockedOption(option, plan)
      : option,
  );
}

/** What the file picker offers, by the kinds the source takes. */
function acceptFor(source: ImportSource): string {
  return source.accepts
    .map((kind) => (kind === 'csv' ? '.csv,.tsv,.txt,text/csv' : '.json,application/json'))
    .join(',');
}

/** One key per column that stays the same across renders even when two headers read alike. */
function columnKeys(headers: readonly string[]): string[] {
  const seen = new Map<string, number>();
  return headers.map((header) => {
    const times = (seen.get(header) ?? 0) + 1;
    seen.set(header, times);
    return times === 1 ? header : `${header} (${String(times)})`;
  });
}

interface PickStepProps {
  readonly source: ImportSource;
  readonly onSource: (id: ImportSourceId) => void;
  /** The file being picked: its text, where it came from, and what went wrong. */
  readonly file: ImportFile;
  readonly onContinue: () => void;
}

/**
 * The file to import, chosen from the device or pasted, as both import pages
 * take it (the client's from another tool, a property's from a spreadsheet).
 */
export function ImportFileFields({
  file,
  accept,
  hint,
  children,
}: {
  readonly file: ImportFile;
  readonly accept: string;
  readonly hint?: string | undefined;
  /** What the file is, chosen before it. */
  readonly children: ReactNode;
}) {
  return (
    <ImportChoices>
      <div>
        {children}
        <ImportFilePicker
          accept={accept}
          chosen={file.fileName}
          onFiles={([chosen]) => {
            if (chosen !== undefined) {
              void file.read(chosen);
            }
          }}
        />
      </div>
      <TextField
        label={t('import_page.or_paste_the_file_s')}
        value={file.text}
        onChange={file.setText}
        multiline
        hint={hint}
      />
    </ImportChoices>
  );
}

function PickStep({ source, onSource, file, onContinue }: PickStepProps) {
  const options = useSourceOptions();
  return (
    <ImportStep
      steps={STEPS}
      at={0}
      lead={t('import_page.a_one_time_seed_from')}
      error={file.error}
      foot={<ImportContinue file={file} onContinue={onContinue} />}
    >
      <ImportFileFields
        file={file}
        accept={acceptFor(source)}
        hint={t('import_page.the_first_line_is_the')}
      >
        <SelectField
          label={t('import_page.source')}
          value={source.id}
          onChange={(value) => {
            onSource(importSourceSchema.parse(value));
          }}
          options={options}
          hint={source.hint}
        />
        <PlanNote feature="competitor_imports" />
      </ImportFileFields>
    </ImportStep>
  );
}

/** The way on from choosing a file, once there is one or its text. */
export function ImportContinue({
  file,
  onContinue,
}: {
  readonly file: ImportFile;
  readonly onContinue: () => void;
}) {
  return (
    <button
      className={buttons['primary']}
      type="button"
      disabled={file.text.trim() === ''}
      onClick={onContinue}
    >
      {t('import_page.continue')}
    </button>
  );
}

/** "Core-SW1, AP-Lobby and 4 more": the first devices a file leaves out, and how many follow. */
function missingText(missing: readonly string[]): string {
  const names = missing.slice(0, RECONCILE_PREVIEW_NAMES).join(', ');
  return missing.length > RECONCILE_PREVIEW_NAMES
    ? t('import_page.and_more', { names, count: missing.length - RECONCILE_PREVIEW_NAMES })
    : names;
}

interface MapStepProps {
  readonly source: ImportSource;
  readonly table: RawTable;
  readonly fileName: string;
  readonly mapping: readonly ImportField[];
  readonly onMapping: (column: number, field: ImportField) => void;
  readonly overrides: ReadonlyMap<number, ItemType>;
  readonly onOverride: (index: number, type: ItemType) => void;
  readonly existingItems: readonly Item[];
  readonly reconcile: boolean;
  readonly onReconcile: (next: boolean) => void;
  readonly pending: boolean;
  readonly error: string | null;
  readonly onBack: () => void;
  readonly onImport: (rows: ImportRow[]) => void;
}

function MapStep({
  source,
  table,
  fileName,
  mapping,
  onMapping,
  overrides,
  onOverride,
  existingItems,
  reconcile,
  onReconcile,
  pending,
  error,
  onBack,
  onImport,
}: MapStepProps) {
  const [showAll, setShowAll] = useState(false);
  const mapped = useMemo(
    () => mapRows(source, table.headers, mapping, table.rows),
    [source, table, mapping],
  );
  const typeOf = (index: number) => overrides.get(index) ?? mapped[index]?.guessedType ?? 'other';
  const preparedRows = useMemo(
    () => mapped.map((row) => toImportRow(row, overrides.get(row.index) ?? row.guessedType)),
    [mapped, overrides],
  );
  const summary = useMemo(
    () => (reconcile ? summarizeReconcile(preparedRows, existingItems) : null),
    [reconcile, preparedRows, existingItems],
  );
  const shown = showAll ? mapped : mapped.slice(0, IMPORT_PREVIEW_ROWS);
  const keys = columnKeys(table.headers);
  const tooMany = mapped.length > IMPORT_MAX_ROWS;
  const nothing = mapped.length === 0;
  return (
    <ImportStep
      steps={STEPS}
      at={1}
      error={error}
      foot={
        <>
          <BackButton onBack={onBack} />
          <button
            className={buttons['primary']}
            type="button"
            disabled={pending || nothing || tooMany}
            onClick={() => {
              onImport(preparedRows);
            }}
          >
            {pending
              ? reconcile
                ? t('import_page.reconciling')
                : t('import_page.importing')
              : reconcile
                ? t('import_page.reconcile_devices', { count: mapped.length })
                : t('import_page.import_devices', { count: mapped.length })}
          </button>
        </>
      }
    >
      <p className={styles['summary']}>
        {plural(mapped.length, 'row', 'rows')} {t('completeness.and')}{' '}
        {plural(table.headers.length, 'column', 'columns')} {t('import_page.in')} {fileName}
        {t('import_page.choose_what_each_column_fills')}
      </p>
      <div className={surfaces['scroll']}>
        <table className={`${surfaces['table'] ?? ''} ${styles['mapped'] ?? ''}`}>
          <caption>
            {showAll ? 'Every row' : `The first ${String(IMPORT_PREVIEW_ROWS)} rows`}{' '}
            {t('import_page.as_read')}
          </caption>
          <thead>
            <tr>
              <th scope="col">{t('import_page.row')}</th>
              {table.headers.map((header, column) => (
                <MappedColumn
                  key={keys[column]}
                  name={header === '' ? `Column ${String(column + 1)}` : header}
                  value={mapping[column] ?? 'ignore'}
                  options={FIELD_OPTIONS}
                  onChange={(value) => {
                    onMapping(column, IMPORT_FIELDS.find((entry) => entry === value) ?? 'ignore');
                  }}
                />
              ))}
              <th scope="col">{t('organization_platform_sections.type')}</th>
              <th scope="col">{t('notes_log.notes_2')}</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((row) => (
              <tr key={row.index}>
                <th scope="row" className={styles['row-number']}>
                  {row.index + 1}
                </th>
                {keys.map((key, column) => (
                  <td key={key} className={styles['cell']}>
                    {row.cells[column] ?? ''}
                  </td>
                ))}
                <td>
                  <select
                    className={`${fields['input'] ?? ''} ${fields['select'] ?? ''} ${styles['type-select'] ?? ''}`}
                    aria-label={`Type for row ${String(row.index + 1)}`}
                    value={typeOf(row.index)}
                    onChange={(event) => {
                      onOverride(row.index, itemTypeSchema.parse(event.target.value));
                    }}
                  >
                    {TYPE_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </td>
                <td className={styles['notes']}>{row.warnings.join('; ')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {mapped.length > IMPORT_PREVIEW_ROWS ? (
        <div className={styles['more']}>
          <span>
            {t('import_page.showing')} {String(shown.length)} {t('completeness.of')}{' '}
            {String(mapped.length)} {t('import_page.rows')}
          </span>
          <button
            className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
            type="button"
            onClick={() => {
              setShowAll((previous) => !previous);
            }}
          >
            {showAll ? 'Show fewer' : 'Show all rows'}
          </button>
        </div>
      ) : null}
      {nothing ? (
        <p className={fields['error']} role="alert">
          {t('import_page.the_file_has_a_header')}
        </p>
      ) : null}
      {tooMany ? (
        <p className={fields['error']} role="alert">
          {t('import_page.this_file_has')} {String(mapped.length)}{' '}
          {t('import_page.rows_an_import_takes_at')} {String(IMPORT_MAX_ROWS)}
          {t('import_page.split_it_and_import_each')}
        </p>
      ) : null}
      <div className={`${surfaces['inset'] ?? ''} ${styles['reconcile'] ?? ''}`}>
        <CheckboxField
          label={t('import_page.reconcile_against_property')}
          checked={reconcile}
          onChange={onReconcile}
        />
        {summary === null ? (
          <p className={styles['reconcile-note']}>{t('import_page.reconcile_off_note')}</p>
        ) : (
          <div role="status">
            <p className={styles['reconcile-summary']}>
              {t('import_page.reconcile_summary', {
                added: summary.added,
                changed: summary.changed,
                unchanged: summary.unchanged,
                missing: summary.missing,
              })}
            </p>
            {summary.missing > 0 ? (
              <p className={styles['reconcile-note']}>
                {t('import_page.missing_devices', { names: missingText(summary.missingNames) })}
              </p>
            ) : null}
            {summary.withoutIdentity > 0 ? (
              <p className={styles['reconcile-note']}>
                {t('import_page.without_identity', { count: summary.withoutIdentity })}
              </p>
            ) : null}
          </div>
        )}
      </div>
    </ImportStep>
  );
}

interface DoneStepProps {
  readonly result: ImportResult;
  readonly sent: number;
  readonly roomId: string;
  readonly roomName: string;
  readonly onAgain: () => void;
}

function DoneStep({ result, sent, roomId, roomName, onAgain }: DoneStepProps) {
  return (
    <ImportStep
      steps={STEPS}
      at={2}
      title={t('import_page.outcome', { added: result.created, rows: sent })}
      foot={
        <>
          <button className={buttons['secondary']} type="button" onClick={onAgain}>
            {t('import_page.import_another_file')}
          </button>
          <Link className={buttons['primary']} href={nodeHref('room', roomId)}>
            {t('command_palette.go_to')} {roomName}
          </Link>
        </>
      }
    >
      {result.items.length === 0 ? null : (
        <ul className={styles['list']} aria-label={t('import_page.added')}>
          {result.items.map((item) => (
            <li key={item.id}>
              <Link href={nodeHref('item', item.id)}>{item.name}</Link>
            </li>
          ))}
        </ul>
      )}
      <ImportReviewLink
        batchId={result.batchId}
        created={result.created}
        proposed={result.proposed}
        missing={result.missing}
      />
      {result.skipped.length === 0 ? null : (
        <Section title={t('import_page.skipped_2')} count={result.skipped.length}>
          <ul className={styles['list']} aria-label={t('import_page.skipped_2')}>
            {result.skipped.map((skip) => (
              <li key={skip.index}>
                {t('import_page.row')} {String(skip.index + 1)}:{' '}
                <span className={styles['reason']}>{skip.reason}</span>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </ImportStep>
  );
}

interface ImportWizardProps {
  readonly roomId: string;
  readonly roomName: string;
  readonly existingItems: readonly Item[];
}

function ImportWizard({ roomId, roomName, existingItems }: ImportWizardProps) {
  const [sourceId, setSourceId] = useState<ImportSourceId>('generic');
  const file = useImportFile();
  const [step, setStep] = useState<Step>({ step: 'pick' });
  const [mapping, setMapping] = useState<readonly ImportField[]>([]);
  const [overrides, setOverrides] = useState<ReadonlyMap<number, ItemType>>(new Map());
  const [reconcile, setReconcile] = useState(false);
  const importDevices = useImportDevices(roomId);
  const source = importSource(sourceId);

  const parse = () => {
    file.parse(() => {
      const table = parseFile(source, fileKind(file.fileName, file.text), file.text);
      setMapping(presetMapping(source, table.headers));
      setOverrides(new Map());
      setStep({ step: 'map', table, fileName: file.label });
    });
  };

  switch (step.step) {
    case 'pick': {
      return <PickStep source={source} onSource={setSourceId} file={file} onContinue={parse} />;
    }
    case 'map': {
      return (
        <MapStep
          source={source}
          table={step.table}
          fileName={step.fileName}
          mapping={mapping}
          onMapping={(column, field) => {
            setMapping((previous) => previous.map((entry, at) => (at === column ? field : entry)));
          }}
          overrides={overrides}
          onOverride={(index, type) => {
            setOverrides((previous) => new Map(previous).set(index, type));
          }}
          existingItems={existingItems}
          reconcile={reconcile}
          onReconcile={setReconcile}
          pending={importDevices.isPending}
          error={importDevices.isError ? describeApiFailure(importDevices.error) : null}
          onBack={() => {
            importDevices.reset();
            setStep({ step: 'pick' });
          }}
          onImport={(rows) => {
            importDevices.mutate(
              // The file's own columns go too: the Worker tells an IT Glue or
              // Hudu export by them, whichever source read it.
              {
                source: source.id,
                rows,
                fileName: file.fileName,
                columns: [...step.table.headers],
                ...(reconcile ? { reconcile: true } : {}),
              },
              {
                onSuccess: (result) => {
                  setStep({ step: 'done', result, sent: rows.length });
                },
              },
            );
          }}
        />
      );
    }
    case 'done': {
      return (
        <DoneStep
          result={step.result}
          sent={step.sent}
          roomId={roomId}
          roomName={roomName}
          onAgain={() => {
            importDevices.reset();
            file.forget();
            setStep({ step: 'pick' });
          }}
        />
      );
    }
  }
}

export function ImportPage({ id }: ImportPageProps) {
  const room = useRoom(id);
  const clientId = room.data?.path[0]?.id ?? null;
  const propertyId = room.data?.path[1]?.id ?? null;
  const tree = useClientTree(clientId);
  const existingItems = useMemo(
    () =>
      tree.data === undefined || propertyId === null
        ? []
        : propertyItems(findProperty(tree.data, propertyId)),
    [tree.data, propertyId],
  );
  useReportCurrentClient(clientId);
  useDocumentTitle(room.data === undefined ? undefined : `Import into ${room.data.room.name}`);
  return (
    <QueryState
      query={room}
      what="room"
      render={({ room: data, path }) => (
        <>
          <Breadcrumb path={[...path, { type: 'room', id: data.id, name: 'Import devices' }]} />
          <PageHeader
            title={
              <>
                {t('import_page.import_devices_into')} {data.name}
              </>
            }
          />
          <ImportWizard roomId={data.id} roomName={data.name} existingItems={existingItems} />
        </>
      )}
    />
  );
}
