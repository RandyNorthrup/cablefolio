// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useMemo, useState } from 'react';
import { Link } from 'wouter';
import { IMPORT_MAX_ROWS, IMPORT_PREVIEW_ROWS } from '../../shared/constants.ts';
import { midSentence } from '../../shared/mid-sentence.ts';
import { plural } from '../../shared/plural.ts';
import {
  PROPERTY_IMPORT_FIELDS,
  PROPERTY_IMPORT_KIND_LABELS,
  PROPERTY_IMPORT_KINDS,
  type PropertyImportKind,
  type PropertyImportResult,
  type PropertyImportRow,
} from '../../shared/schemas/import.ts';
import {
  buildTesterExportCsv,
  collectTesterRuns,
  TESTER_EXPORT_FORMATS,
  TESTER_EXPORT_PROFILES,
  type TesterExportFormat,
  testerExportFileName,
  type TesterReconciliation,
} from '../../shared/tester-export.ts';
import {
  detectDateOrder,
  TESTER_DATE_ORDER_LABELS,
  TESTER_DATE_ORDERS,
  type TesterDateOrder,
} from '../../shared/tester-results.ts';
import { useClientTree, useProperty } from '../api/hooks.ts';
import { describeApiFailure } from '../api/http.ts';
import { useImportIntoProperty, usePreviewImportIntoProperty } from '../api/import.ts';
import { BackButton } from '../components/BackButton.tsx';
import { Breadcrumb } from '../components/Breadcrumb.tsx';
import { CheckboxField, SelectField } from '../components/form/fields.tsx';
import { findProperty } from '../components/forms/property-nodes.ts';
import { Icon } from '../components/Icon.tsx';
import { ImportReviewLink } from '../components/ImportReviewLink.tsx';
import { ImportChoices, ImportStep } from '../components/ImportStep.tsx';
import { MappedColumn } from '../components/MappedColumn.tsx';
import { PageHeader } from '../components/PageHeader.tsx';
import { Section } from '../components/Section.tsx';
import { useReportCurrentClient } from '../context/current-client.tsx';
import { useDocumentTitle } from '../hooks/use-document-title.ts';
import { type ImportFile, useImportFile } from '../hooks/use-import-file.ts';
import { t } from '../i18n/index.ts';
import { csvTable, type RawTable } from '../import/csv.ts';
import {
  headerDefaults,
  IGNORE_COLUMN,
  localeDateOrder,
  mappedCells,
  missingRequired,
  presetPropertyMapping,
  propertyImportRows,
} from '../import/property-mapping.ts';
import { nodeHref } from '../navigation.ts';
import { saveBlob } from '../save-file.ts';
import buttons from '../styles/buttons.module.css';
import surfaces from '../styles/surfaces.module.css';
import styles from './ImportPage.module.css';
import { ImportContinue, ImportFileFields } from './ImportPage.tsx';
import { QueryState } from './query-state.tsx';
import type { AppMessageId } from '../../shared/i18n/locales/en/app.ts';
import type { PropertyTree } from '../../shared/schemas/responses.ts';

// Import a property's rooms, racks, cable runs, or links from a spreadsheet, in
// three steps: say what the file holds and give the file (or paste its text),
// check which column feeds which field, then import in one request and read
// what was added and what was skipped. The file never leaves the browser; only
// the mapped rows do. Devices are imported on a room's page (ImportPage), which
// knows their types and addresses.
//
// A tester's results take one more step: the mapped rows are checked against
// the property first, and the person reads which rows match a run, which name
// no run and why, and which are already recorded, before anything is written.
// Their dates are read in the order the person picks (offered from the file's
// own dates when they settle it, else the locale).

interface PropertyImportPageProps {
  readonly id: string;
}

type Step =
  | { readonly step: 'pick' }
  | { readonly step: 'map'; readonly table: RawTable; readonly fileName: string }
  | {
      readonly step: 'preview';
      readonly table: RawTable;
      readonly fileName: string;
      readonly rows: readonly PropertyImportRow[];
      readonly dateOrder: TesterDateOrder;
      readonly result: PropertyImportResult;
    }
  | { readonly step: 'done'; readonly result: PropertyImportResult; readonly sent: number };

/** Each kind's steps: a tester's results are checked against the property before they are recorded. */
function stepsFor(kind: PropertyImportKind): readonly AppMessageId[] {
  return kind === 'readings'
    ? [
        'migration_import_page.choose_the_file',
        'migration_import_page.map_the_columns',
        'property_import_page.check_the_readings',
        'column_picker.done',
      ]
    : [
        'migration_import_page.choose_the_file',
        'migration_import_page.map_the_columns',
        'column_picker.done',
      ];
}

const DATE_ORDER_OPTIONS = TESTER_DATE_ORDERS.map((order) => ({
  value: order,
  label: TESTER_DATE_ORDER_LABELS[order],
}));

const TESTER_FORMAT_OPTIONS = TESTER_EXPORT_FORMATS.map((format) => ({
  value: format,
  label: TESTER_EXPORT_PROFILES[format].label,
}));

function isDateOrder(value: string): value is TesterDateOrder {
  return (TESTER_DATE_ORDERS as readonly string[]).includes(value);
}

/** The picker's line under the kind: what one row is, and which headers map themselves. */
function kindHint(kind: PropertyImportKind): string {
  if (kind === 'readings') {
    return 'One row per test. A Fluke LinkWare, LinkWare Live, or NetAlly Link-Live CSV export maps itself; any other file’s columns are mapped by hand';
  }
  const one = midSentence(PROPERTY_IMPORT_KIND_LABELS[kind]).replace(/s$/u, '');
  const named = PROPERTY_IMPORT_FIELDS[kind].map((field) => field.label).join(', ');
  return `One row per ${one}; columns named ${named} map themselves`;
}

const KIND_OPTIONS = PROPERTY_IMPORT_KINDS.map((kind) => ({
  value: kind,
  label: PROPERTY_IMPORT_KIND_LABELS[kind],
}));

function isKind(value: string): value is PropertyImportKind {
  return (PROPERTY_IMPORT_KINDS as readonly string[]).includes(value);
}

/** The mapping select's options for a kind: ignore, then each field, the required ones marked. */
function fieldOptions(kind: PropertyImportKind) {
  return [
    { value: IGNORE_COLUMN, label: 'Ignore' },
    ...PROPERTY_IMPORT_FIELDS[kind].map((field) => ({
      value: field.key,
      label: field.required ? `${field.label} (required)` : field.label,
    })),
  ];
}

function TesterExportBox({
  propertyName,
  branch,
}: {
  readonly propertyName: string;
  readonly branch: PropertyTree | undefined;
}) {
  const [format, setFormat] = useState<TesterExportFormat>('linkware');
  const [untestedOnly, setUntestedOnly] = useState(true);
  const scope = untestedOnly ? 'untested' : 'all';
  const summary = useMemo(
    () => (branch === undefined ? null : collectTesterRuns(branch, scope)),
    [branch, scope],
  );
  const profile = TESTER_EXPORT_PROFILES[format];
  const download = () => {
    if (branch === undefined) {
      return;
    }
    const { csv } = buildTesterExportCsv(branch, format, scope);
    saveBlob(
      new Blob([csv], { type: 'text/csv;charset=utf-8' }),
      testerExportFileName(propertyName, format),
    );
  };
  return (
    <Section title={t('property_import_page.send_cable_ids_to_tester')}>
      <p className={styles['reconcile-note']}>{profile.hint}</p>
      <div className={styles['tester-export-row']}>
        <div className={styles['tester-export-select']}>
          <SelectField
            label={t('property_import_page.tester_export_format')}
            value={format}
            onChange={(value) => {
              const matched = TESTER_EXPORT_FORMATS.find((entry) => entry === value);
              if (matched !== undefined) {
                setFormat(matched);
              }
            }}
            options={TESTER_FORMAT_OPTIONS}
          />
        </div>
        <button
          className={buttons['secondary']}
          type="button"
          disabled={summary === null || summary.runs.length === 0}
          onClick={download}
        >
          <Icon name="download" />
          <span>{t('property_import_page.download_cable_ids')}</span>
        </button>
      </div>
      <div className={styles['tester-export-row']}>
        <CheckboxField
          label={t('property_import_page.untested_and_failed_only')}
          checked={untestedOnly}
          onChange={setUntestedOnly}
        />
      </div>
      {summary === null ? null : (
        <p className={styles['reconcile-note']} role="status">
          {summary.totalWithId === 0
            ? t('property_import_page.no_runs_with_cable_ids')
            : t('property_import_page.cable_ids_ready', {
                ready: summary.runs.length,
                total: summary.totalWithId,
              })}
        </p>
      )}
    </Section>
  );
}

function ReconciliationBox({
  reconciliation,
  preview,
}: {
  readonly reconciliation: TesterReconciliation;
  readonly preview: boolean;
}) {
  const { totalRuns, matchedInFile, withoutCableId, stillUntested } = reconciliation;
  return (
    <Section title={t('property_import_page.still_untested')} count={stillUntested.length}>
      <p className={styles['reason']}>
        {t('property_import_page.covered_by_file', {
          matched: matchedInFile,
          total: totalRuns,
          missing: withoutCableId,
        })}
      </p>
      {stillUntested.length === 0 ? (
        <p className={styles['reason']}>
          {preview
            ? t('property_import_page.every_run_will_have_a_test')
            : t('property_import_page.every_run_has_a_test')}
        </p>
      ) : (
        <ul className={styles['list']}>
          {stillUntested.map((run) => (
            <li key={run.id}>
              <Link className={styles['reconcile-link']} href={nodeHref('drop', run.id)}>
                {run.cableId}
              </Link>
              {run.label === run.cableId ? '' : ` · ${run.label}`}{' '}
              <span className={styles['reason']}>({run.roomName})</span>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

interface PickStepProps {
  readonly kind: PropertyImportKind;
  readonly onKind: (kind: PropertyImportKind) => void;
  readonly propertyName: string;
  readonly branch: PropertyTree | undefined;
  /** The file being picked: its text, where it came from, and what went wrong. */
  readonly file: ImportFile;
  readonly onContinue: () => void;
}

function PickStep({ kind, onKind, propertyName, branch, file, onContinue }: PickStepProps) {
  return (
    <ImportStep
      steps={stepsFor(kind)}
      at={0}
      lead={t('property_import_page.rooms_racks_cable_runs_or')}
      error={file.error}
      foot={<ImportContinue file={file} onContinue={onContinue} />}
    >
      <ImportFileFields file={file} accept=".csv,.tsv,.txt,text/csv">
        <SelectField
          label={t('migration_import_page.what_the_file_holds')}
          value={kind}
          onChange={(value) => {
            if (isKind(value)) {
              onKind(value);
            }
          }}
          options={KIND_OPTIONS}
          hint={kindHint(kind)}
        />
      </ImportFileFields>
      {kind === 'readings' ? <TesterExportBox propertyName={propertyName} branch={branch} /> : null}
    </ImportStep>
  );
}

interface StepActionsProps {
  readonly onBack: () => void;
  /** The forward button's words: the step's next action, or that it is under way. */
  readonly forward: string;
  readonly disabled: boolean;
  readonly onForward: () => void;
}

/** The buttons of a step that can go back. */
function StepActions({ onBack, forward, disabled, onForward }: StepActionsProps) {
  return (
    <>
      <BackButton onBack={onBack} />
      <button className={buttons['primary']} type="button" disabled={disabled} onClick={onForward}>
        {forward}
      </button>
    </>
  );
}

interface MapStepProps {
  readonly kind: PropertyImportKind;
  readonly table: RawTable;
  readonly fileName: string;
  readonly mapping: readonly string[];
  readonly onMapping: (column: number, key: string) => void;
  /** Tester results: the order the file's dates are read in, and what the file itself settles. */
  readonly dateOrder: TesterDateOrder;
  readonly detectedOrder: TesterDateOrder | null;
  readonly onDateOrder: (order: TesterDateOrder) => void;
  readonly pending: boolean;
  readonly error: string | null;
  readonly onBack: () => void;
  /** Send the rows: an import, or for tester results the check before it. */
  readonly onImport: (rows: readonly PropertyImportRow[]) => void;
}

/** The date order's hint: what the file's own dates say, or that they say nothing. */
function dateOrderHint(detected: TesterDateOrder | null): string {
  return detected === null
    ? 'Nothing in the file’s dates settles which comes first; this is how this device writes them'
    : `The file’s own dates settle it: ${midSentence(TESTER_DATE_ORDER_LABELS[detected])}`;
}

function MapStep({
  kind,
  table,
  fileName,
  mapping,
  onMapping,
  dateOrder,
  detectedOrder,
  onDateOrder,
  pending,
  error,
  onBack,
  onImport,
}: MapStepProps) {
  const rows = useMemo(
    () => propertyImportRows(mapping, table.rows, headerDefaults(kind, table.headers, mapping)),
    [kind, mapping, table.headers, table.rows],
  );
  const checks = kind === 'readings';
  const missing = missingRequired(kind, mapping);
  const tooMany = rows.length > IMPORT_MAX_ROWS;
  // Rows are numbered from 1 and columns keyed by header and place, so the
  // table's keys are the file's own and never an index alone.
  const preview = table.rows
    .slice(0, IMPORT_PREVIEW_ROWS)
    .map((cells, index) => ({ number: index + 1, cells }));
  const columns = table.headers.map((header, column) => ({
    column,
    key: `${header}-${String(column)}`,
    label: header === '' ? `Column ${String(column + 1)}` : header,
  }));
  const options = fieldOptions(kind);
  return (
    <ImportStep
      steps={stepsFor(kind)}
      at={1}
      error={error}
      foot={
        <StepActions
          onBack={onBack}
          forward={
            checks
              ? pending
                ? 'Checking…'
                : `Check ${plural(rows.length, 'row', 'rows')}`
              : pending
                ? 'Importing…'
                : `Import ${plural(rows.length, 'row', 'rows')}`
          }
          disabled={pending || missing.length > 0 || tooMany || rows.length === 0}
          onForward={() => {
            onImport(rows);
          }}
        />
      }
    >
      <p className={styles['summary']}>
        {plural(table.rows.length, 'row', 'rows')} {t('property_import_page.read_from')} {fileName}
        {t('property_import_page.as')} {midSentence(PROPERTY_IMPORT_KIND_LABELS[kind])}
        {t('property_import_page.choose_the_field_each_column')}
      </p>
      <div className={surfaces['scroll']}>
        <table className={`${surfaces['table'] ?? ''} ${styles['mapped'] ?? ''}`}>
          <thead>
            <tr>
              <th scope="col">{t('import_page.row')}</th>
              {columns.map((entry) => (
                <MappedColumn
                  key={entry.key}
                  name={entry.label}
                  value={mapping[entry.column] ?? IGNORE_COLUMN}
                  options={options}
                  onChange={(value) => {
                    onMapping(entry.column, value);
                  }}
                />
              ))}
            </tr>
          </thead>
          <tbody>
            {preview.map((row) => (
              <tr key={row.number}>
                <td className={styles['row-number']}>{row.number}</td>
                {columns.map((entry) => (
                  <td key={entry.key} className={styles['cell']}>
                    {row.cells[entry.column] ?? ''}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {table.rows.length > preview.length ? (
        <p className={styles['more']}>
          {t('property_import_page.and')}{' '}
          {plural(table.rows.length - preview.length, 'more row', 'more rows')}.
        </p>
      ) : null}
      {missing.length === 0 ? null : (
        <p className={surfaces['status']}>
          {t('property_import_page.every_row_needs')} {missing.join(' and ')}
          {t('property_import_page.map_a_column_to')} {missing.length === 1 ? 'it' : 'each'}{' '}
          {t('property_import_page.first')}
        </p>
      )}
      {tooMany ? (
        <p className={surfaces['status']}>
          {t('property_import_page.at_most')} {String(IMPORT_MAX_ROWS)}{' '}
          {t('property_import_page.rows_in_one_import_split')}
        </p>
      ) : null}
      {checks ? (
        <ImportChoices>
          <SelectField
            label={t('property_import_page.dates_in_the_file')}
            value={dateOrder}
            onChange={(value) => {
              if (isDateOrder(value)) {
                onDateOrder(value);
              }
            }}
            options={DATE_ORDER_OPTIONS}
            hint={dateOrderHint(detectedOrder)}
          />
        </ImportChoices>
      ) : null}
    </ImportStep>
  );
}

interface RowListProps {
  readonly title: string;
  readonly rows: readonly { readonly index: number; readonly text: string }[];
  /** The one-line empty state. */
  readonly empty: string;
}

/** One group of a tester file's rows, each by its row number in the file. */
function RowList({ title, rows, empty }: RowListProps) {
  return (
    <Section title={title} count={rows.length}>
      {rows.length === 0 ? (
        <p className={styles['reason']}>{empty}</p>
      ) : (
        <ul className={styles['list']}>
          {rows.map((row) => (
            <li key={row.index}>
              {t('import_page.row')} {row.index + 1}:{' '}
              <span className={styles['reason']}>{row.text}</span>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

interface PreviewStepProps {
  readonly fileName: string;
  readonly result: PropertyImportResult;
  readonly pending: boolean;
  readonly error: string | null;
  readonly onBack: () => void;
  readonly onRecord: () => void;
}

/** A tester file read against the property, nothing written yet: what would be recorded, and what not. */
function PreviewStep({ fileName, result, pending, error, onBack, onRecord }: PreviewStepProps) {
  const unmatched = result.skipped.filter((skip) => skip.duplicate !== true);
  const duplicates = result.skipped.filter((skip) => skip.duplicate === true);
  const count = result.matched.length;
  return (
    <ImportStep
      steps={stepsFor('readings')}
      at={2}
      error={error}
      foot={
        <StepActions
          onBack={onBack}
          forward={pending ? 'Recording…' : `Record ${plural(count, 'reading', 'readings')}`}
          disabled={pending || count === 0}
          onForward={onRecord}
        />
      }
    >
      <p className={styles['summary']}>
        {plural(count, 'reading', 'readings')} {t('property_import_page.to_record_from')} {fileName}
        {t('property_import_page.nothing_has_been_written_yet')}
      </p>
      <RowList
        title={t('property_import_page.to_record')}
        rows={result.matched.map((row) => ({
          index: row.index,
          text: `${row.name} — ${row.detail}`,
        }))}
        empty={t('property_import_page.no_row_matches_a_run')}
      />
      <RowList
        title={t('wan_editor.not_recorded')}
        rows={unmatched.map((skip) => ({ index: skip.index, text: skip.reason }))}
        empty={t('property_import_page.every_row_names_a_run')}
      />
      <RowList
        title={t('property_import_page.already_recorded')}
        rows={duplicates.map((skip) => ({ index: skip.index, text: skip.reason }))}
        empty={t('property_import_page.no_row_repeats_a_test')}
      />
      {result.reconciliation === undefined ? null : (
        <ReconciliationBox reconciliation={result.reconciliation} preview />
      )}
    </ImportStep>
  );
}

interface DoneStepProps {
  readonly kind: PropertyImportKind;
  readonly result: PropertyImportResult;
  readonly sent: number;
  readonly propertyId: string;
  readonly propertyName: string;
  readonly onAgain: () => void;
}

function DoneStep({ kind, result, sent, propertyId, propertyName, onAgain }: DoneStepProps) {
  const steps = stepsFor(kind);
  return (
    <ImportStep
      steps={steps}
      at={steps.length - 1}
      title={t('property_import_page.outcome', {
        added: result.created,
        rows: sent,
        kind: midSentence(PROPERTY_IMPORT_KIND_LABELS[kind]),
      })}
      foot={
        <>
          <button className={buttons['secondary']} type="button" onClick={onAgain}>
            {t('import_page.import_another_file')}
          </button>
          <Link className={buttons['primary']} href={nodeHref('property', propertyId)}>
            {t('node_notices.open')} {propertyName}
          </Link>
        </>
      }
    >
      <ImportReviewLink
        batchId={result.batchId}
        created={result.created}
        proposed={result.proposed}
      />
      {result.skipped.length === 0 ? null : (
        <Section title={t('import_page.skipped_2')} count={result.skipped.length}>
          <ul className={styles['list']} aria-label={t('property_import_page.skipped_rows')}>
            {result.skipped.map((skip) => (
              <li key={skip.index}>
                {t('import_page.row')} {skip.index + 1}:{' '}
                <span className={styles['reason']}>{skip.reason}</span>
              </li>
            ))}
          </ul>
        </Section>
      )}
      {result.reconciliation === undefined ? null : (
        <ReconciliationBox reconciliation={result.reconciliation} preview={false} />
      )}
    </ImportStep>
  );
}

interface WizardProps {
  readonly propertyId: string;
  readonly propertyName: string;
  readonly branch: PropertyTree | undefined;
}

function PropertyImportWizard({ propertyId, propertyName, branch }: WizardProps) {
  const [kind, setKind] = useState<PropertyImportKind>('rooms');
  const file = useImportFile();
  const [step, setStep] = useState<Step>({ step: 'pick' });
  const [mapping, setMapping] = useState<readonly string[]>([]);
  const [chosenOrder, setChosenOrder] = useState<TesterDateOrder | null>(null);
  const importRows = useImportIntoProperty(propertyId);
  const previewRows = usePreviewImportIntoProperty(propertyId);
  const table = step.step === 'map' || step.step === 'preview' ? step.table : null;
  const detectedOrder = useMemo(
    () =>
      table === null
        ? null
        : detectDateOrder([
            ...mappedCells('testedAt', mapping, table.rows),
            ...mappedCells('calibratedOn', mapping, table.rows),
          ]),
    [table, mapping],
  );
  const dateOrder = chosenOrder ?? detectedOrder ?? localeDateOrder();

  const parse = () => {
    file.parse(() => {
      const table = csvTable(file.text);
      setMapping(presetPropertyMapping(kind, table.headers));
      setStep({ step: 'map', table, fileName: file.label });
    });
  };

  switch (step.step) {
    case 'pick': {
      return (
        <PickStep
          kind={kind}
          onKind={setKind}
          propertyName={propertyName}
          branch={branch}
          file={file}
          onContinue={parse}
        />
      );
    }
    case 'map': {
      return (
        <MapStep
          kind={kind}
          table={step.table}
          fileName={step.fileName}
          mapping={mapping}
          onMapping={(column, key) => {
            setMapping((previous) => previous.map((entry, at) => (at === column ? key : entry)));
          }}
          dateOrder={dateOrder}
          detectedOrder={detectedOrder}
          onDateOrder={setChosenOrder}
          pending={importRows.isPending || previewRows.isPending}
          error={
            importRows.isError
              ? describeApiFailure(importRows.error)
              : previewRows.isError
                ? describeApiFailure(previewRows.error)
                : null
          }
          onBack={() => {
            importRows.reset();
            previewRows.reset();
            setStep({ step: 'pick' });
          }}
          onImport={(rows) => {
            if (kind === 'readings') {
              previewRows.mutate(
                {
                  kind,
                  rows: [...rows],
                  dateOrder,
                  fileName: file.fileName,
                  columns: [...step.table.headers],
                },
                {
                  onSuccess: (result) => {
                    setStep({ ...step, step: 'preview', rows, dateOrder, result });
                  },
                },
              );
              return;
            }
            importRows.mutate(
              { kind, rows: [...rows], fileName: file.fileName, columns: [...step.table.headers] },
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
    case 'preview': {
      return (
        <PreviewStep
          fileName={step.fileName}
          result={step.result}
          pending={importRows.isPending}
          error={importRows.isError ? describeApiFailure(importRows.error) : null}
          onBack={() => {
            importRows.reset();
            previewRows.reset();
            setStep({ step: 'map', table: step.table, fileName: step.fileName });
          }}
          onRecord={() => {
            importRows.mutate(
              {
                kind,
                rows: [...step.rows],
                dateOrder: step.dateOrder,
                fileName: file.fileName,
                columns: [...step.table.headers],
              },
              {
                onSuccess: (result) => {
                  setStep({ step: 'done', result, sent: step.rows.length });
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
          kind={kind}
          result={step.result}
          sent={step.sent}
          propertyId={propertyId}
          propertyName={propertyName}
          onAgain={() => {
            importRows.reset();
            previewRows.reset();
            setChosenOrder(null);
            file.forget();
            setStep({ step: 'pick' });
          }}
        />
      );
    }
  }
}

export function PropertyImportPage({ id }: PropertyImportPageProps) {
  const property = useProperty(id);
  const clientId = property.data?.path[0]?.id ?? null;
  const tree = useClientTree(clientId);
  useReportCurrentClient(clientId);
  useDocumentTitle(
    property.data === undefined ? undefined : `Import into ${property.data.property.name}`,
  );
  return (
    <QueryState
      query={property}
      what="property"
      render={({ property: data, path }) => {
        const branch = tree.data === undefined ? undefined : findProperty(tree.data, data.id);
        return (
          <>
            <Breadcrumb path={[...path, { type: 'property', id: data.id, name: 'Import' }]} />
            <PageHeader
              title={
                <>
                  {t('property_import_page.import_into')} {data.name}
                </>
              }
            />
            <PropertyImportWizard propertyId={data.id} propertyName={data.name} branch={branch} />
          </>
        );
      }}
    />
  );
}
