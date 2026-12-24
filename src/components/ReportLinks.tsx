// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  REPORT_SECTION_LABELS,
  REPORT_SECTIONS,
  type ReportSection,
  sectionDefaults,
  sectionsOn,
} from '../../shared/report-settings.ts';
import {
  type CsvKind,
  handoverPackHref,
  reportDocxHref,
  reportHref,
  reportPdfHref,
  type ReportScope,
  TABLE_HEADERS,
  tableHref,
} from '../../shared/report.ts';
import { useReportSettings } from '../api/report-settings.ts';
import { useTableColumns } from '../hooks/use-table-columns.ts';
import { t } from '../i18n/index.ts';
import buttons from '../styles/buttons.module.css';
import surfaces from '../styles/surfaces.module.css';
import { activeColumns, ColumnPicker } from './ColumnPicker.tsx';
import { Icon } from './Icon.tsx';
import styles from './ReportLinks.module.css';
import { Section } from './Section.tsx';

interface ReportLinksProps {
  readonly scope: ReportScope;
  readonly id: string;
}

interface ReportDownloadsProps extends ReportLinksProps {
  /** The sections this download names, or null for the settings' defaults. */
  readonly sections?: readonly ReportSection[] | null | undefined;
}

/** The key under which this device keeps its report-section choice. */
const SECTIONS_TABLE = 'report-sections';
const SECTION_LABELS = REPORT_SECTIONS.map((section) => REPORT_SECTION_LABELS[section]);

function sectionOfLabel(label: string): ReportSection | undefined {
  return REPORT_SECTIONS.find((section) => REPORT_SECTION_LABELS[section] === label);
}

/** The tables a scope offers, each as CSV and as an Excel workbook. */
const TABLES: readonly {
  readonly kind: CsvKind;
  readonly label: string;
  readonly property: boolean;
}[] = [
  { kind: 'equipment', label: 'Equipment', property: false },
  { kind: 'drops', label: 'Cable schedule', property: true },
  { kind: 'panels', label: 'Patch schedule', property: true },
  { kind: 'labels', label: 'Labels', property: true },
];

/**
 * The report's three forms — the page, the PDF, and the Word document — as
 * plain links: the browser sends the session cookie on navigation, the HTML
 * opens in a new tab, and the rest download (or, when PDF rendering is
 * unavailable, show a page saying so with a link to the HTML report). The
 * portal offers these alone.
 */
export function ReportDownloads({ scope, id, sections = null }: ReportDownloadsProps) {
  return (
    <>
      <a
        className={buttons['secondary']}
        href={reportHref(scope, id, sections)}
        target="_blank"
        rel="noopener noreferrer"
      >
        <Icon name="external" />
        {t('report_links.view_report')}
      </a>
      <a className={buttons['primary']} href={reportPdfHref(scope, id, sections)} download>
        <Icon name="download" />
        {t('report_links.download_pdf')}
      </a>
      <a className={buttons['secondary']} href={reportDocxHref(scope, id, sections)} download>
        <Icon name="download" />
        {t('report_links.download_word')}
      </a>
      {scope === 'property' ? (
        <a className={buttons['secondary']} href={handoverPackHref(id, sections)} download>
          <Icon name="box" />
          {t('report_links.handover_pack')}
        </a>
      ) : null}
    </>
  );
}

/**
 * The report: what it covers, its downloads, and the picker of its sections —
 * the settings' defaults until this device chooses otherwise, kept here like a
 * table's columns. A choice that matches the defaults sends nothing, so the
 * report follows the settings.
 */
function ReportSectionCard({ scope, id }: ReportLinksProps) {
  const settings = useReportSettings();
  const defaults = sectionsOn(sectionDefaults(settings.data?.sections ?? {}));
  const defaultLabels = defaults.map((section) => REPORT_SECTION_LABELS[section]);
  const [chosen, setChosen] = useTableColumns(SECTIONS_TABLE);
  const picked =
    chosen === null
      ? defaults
      : activeColumns(SECTION_LABELS, chosen)
          .map((label) => sectionOfLabel(label))
          .filter((section): section is ReportSection => section !== undefined);
  const sameAsDefaults =
    picked.length === defaults.length && picked.every((section) => defaults.includes(section));
  return (
    <Section
      title={t('report_links.report')}
      actions={
        <ColumnPicker
          table="Report"
          noun="sections"
          ordered={false}
          resetLabel="Use the report settings’ defaults"
          columns={SECTION_LABELS}
          defaults={defaultLabels}
          chosen={chosen ?? defaultLabels}
          onChange={setChosen}
        />
      }
    >
      <p className={styles['lead']}>
        {t('report_links.every_property_room_rack_device')}{' '}
        {scope === 'client' ? 'client' : 'property'}
        {t('report_links.as_a_page_you_can')}
      </p>
      <div className={styles['links']}>
        <ReportDownloads scope={scope} id={id} sections={sameAsDefaults ? null : picked} />
      </div>
    </Section>
  );
}

interface TableLinksProps extends ReportLinksProps {
  readonly kind: CsvKind;
  readonly label: string;
}

/**
 * One table's row: its name, its column picker, and its CSV and Excel links,
 * which carry the choice. The links say only the format on screen, since the
 * row already names the table; their names say both.
 */
function TableLinks({ scope, id, kind, label }: TableLinksProps) {
  const columns = TABLE_HEADERS[kind];
  const [chosen, setChosen] = useTableColumns(kind);
  const picked = chosen === null ? null : activeColumns(columns, chosen);
  const link = `${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`;
  return (
    <li className={surfaces['row']}>
      <span className={styles['name']}>{label}</span>
      <span className={surfaces['row-actions']}>
        <ColumnPicker table={label} columns={columns} chosen={chosen} onChange={setChosen} />
        <a
          className={link}
          href={tableHref(scope, id, kind, 'csv', picked)}
          aria-label={`${label} CSV`}
          download
        >
          <Icon name="download" />
          {t('report_links.csv')}
        </a>
        <a
          className={link}
          href={tableHref(scope, id, kind, 'xlsx', picked)}
          aria-label={`${label} Excel`}
          download
        >
          <Icon name="download" />
          {t('report_links.excel')}
        </a>
      </span>
    </li>
  );
}

/**
 * What a client or a property can be handed over as: the report, then one row
 * per table (the equipment list for either; the cable schedule, the patch
 * schedule, and the labels for a property), each with its column picker and its
 * CSV and Excel workbook links.
 */
export function ReportLinks({ scope, id }: ReportLinksProps) {
  const tables = TABLES.filter((entry) => scope === 'property' || !entry.property);
  return (
    <>
      <ReportSectionCard scope={scope} id={id} />
      <Section title={t('report_links.spreadsheets')}>
        <ul className={surfaces['rows']} aria-label={t('report_links.downloads')}>
          {tables.map((entry) => (
            <TableLinks
              key={entry.kind}
              scope={scope}
              id={id}
              kind={entry.kind}
              label={entry.label}
            />
          ))}
        </ul>
      </Section>
    </>
  );
}
