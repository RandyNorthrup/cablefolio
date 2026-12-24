// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useMemo, useState } from 'react';
import { Link } from 'wouter';
import { IMPORT_BATCH_MAX_ROWS, IMPORT_PREVIEW_ROWS } from '../../shared/constants.ts';
import { formatDay } from '../../shared/date-format.ts';
import { competitorOfSource } from '../../shared/import-origin.ts';
import { midSentence } from '../../shared/mid-sentence.ts';
import { formatFigure } from '../../shared/number-format.ts';
import { plural } from '../../shared/plural.ts';
import {
  BATCH_SOURCE_LABELS,
  CLOUD_SOURCES,
  type CloudSource,
  cloudSourceSchema,
  IMPORT_ROW_KIND_LABELS,
  IMPORT_ROW_KIND_PLURALS,
  type ImportRowKind,
  type PasswordSource,
  passwordSourceSchema,
  PSA_SOURCES,
  type PsaSource,
  psaSourceSchema,
} from '../../shared/schemas/import-batch.ts';
import { VAULT_CATEGORY_LABELS } from '../../shared/schemas/vault.ts';
import { blobSource, openZip, ZipError } from '../../shared/zip.ts';
import { useClients } from '../api/hooks.ts';
import { describeApiFailure } from '../api/http.ts';
import { batchTransport, isRetryable, startBatch } from '../api/imports.ts';
import { useSession } from '../auth/session.ts';
import { BackButton } from '../components/BackButton.tsx';
import { CheckboxField, SelectField, TextField } from '../components/form/fields.tsx';
import { Icon } from '../components/Icon.tsx';
import { ImportChoices, ImportFilePicker, ImportStep } from '../components/ImportStep.tsx';
import { PageHeader } from '../components/PageHeader.tsx';
import { lockedOption, PlanNote, usePlanFeature } from '../components/PlanFeature.tsx';
import { useDocumentTitle } from '../hooks/use-document-title.ts';
import { t } from '../i18n/index.ts';
import { cloudSnapshotPlan } from '../import/cloud-snapshot.ts';
import { csvTable, decodeText, type RawTable } from '../import/csv.ts';
import { huduPlan } from '../import/hudu-export.ts';
import { itGluePlan } from '../import/itglue-export.ts';
import {
  dayOf,
  type MigrationKind,
  type MigrationPlan,
  passwordPlan,
  pastRowLimit,
  planCounts,
  sendPlan,
  type SendProgress,
} from '../import/migration.ts';
import { netboxPlan } from '../import/netbox-export.ts';
import {
  PASSWORD_FIELD_LABELS,
  PASSWORD_FIELDS,
  PASSWORD_SOURCE_LIST,
  type PasswordField,
  type PasswordFile,
  passwordMapping,
  passwordSourceInfo,
  readMappedPasswords,
  readPasswordFile,
} from '../import/passwords.ts';
import { psaSnapshotPlan } from '../import/psa-snapshot.ts';
import buttons from '../styles/buttons.module.css';
import surfaces from '../styles/surfaces.module.css';
import styles from './MigrationImportPage.module.css';
import type { AppMessageId } from '../../shared/i18n/locales/en/app.ts';

// Bringing another tool's records in: a password manager's export, an IT Glue
// account export, or a Hudu export. The file is read here, in the browser, and
// shown as what it holds before anything is sent; the rows then go to the
// server a chunk at a time with the progress on screen, and every one lands in
// the import's review queue to be accepted or rejected. A password is never
// shown on this page and never kept in the browser: it travels once, to be
// sealed the moment it arrives.

const TITLES: Readonly<Record<MigrationKind, AppMessageId>> = {
  passwords: 'migration_import_page.title_passwords',
  itglue: 'migration_import_page.title_itglue',
  hudu: 'migration_import_page.title_hudu',
  netbox: 'migration_import_page.title_netbox',
  cloud: 'migration_import_page.title_cloud',
  psa: 'migration_import_page.title_psa',
};

const LEADS: Readonly<Record<MigrationKind, AppMessageId>> = {
  passwords: 'migration_import_page.lead_passwords',
  itglue: 'migration_import_page.lead_itglue',
  hudu: 'migration_import_page.lead_hudu',
  netbox: 'migration_import_page.lead_netbox',
  cloud: 'migration_import_page.lead_cloud',
  psa: 'migration_import_page.lead_psa',
};

/** The steps from file to review; a spreadsheet of logins has its columns mapped on the way. */
function stepsFor(mapped: boolean): readonly AppMessageId[] {
  return [
    'migration_import_page.choose_the_file',
    ...(mapped ? (['migration_import_page.map_the_columns'] as const) : []),
    'migration_import_page.what_the_file_holds',
    'migration_import_page.sending',
  ];
}

type Step =
  | { readonly step: 'pick' }
  | {
      readonly step: 'map';
      readonly table: RawTable;
      readonly fileName: string;
      readonly asOf: string;
    }
  | {
      readonly step: 'preview';
      readonly plan: MigrationPlan;
      readonly passwords: PasswordFile | null;
    }
  | {
      readonly step: 'send';
      readonly plan: MigrationPlan;
      readonly batchId: string;
      readonly progress: SendProgress;
      readonly error: string | null;
    };

/** The client a migration of passwords goes to, and whether each login may go to the client it names. */
interface Destination {
  readonly clientId: string;
  readonly clientName: string;
  readonly byClient: boolean;
}

function KindCounts({ plan }: { readonly plan: MigrationPlan }) {
  const counts = Object.entries(planCounts(plan)) as [ImportRowKind, number][];
  return (
    <ul className={styles['counts']} aria-label={t('migration_import_page.rows_by_kind')}>
      {counts.map(([kind, count]) => (
        <li key={kind} className={surfaces['inset']}>
          <strong>{count}</strong>{' '}
          {count === 1 ? midSentence(IMPORT_ROW_KIND_LABELS[kind]) : IMPORT_ROW_KIND_PLURALS[kind]}
        </li>
      ))}
    </ul>
  );
}

/** A password export's logins as a table: never a password, only whether there is one. */
function LoginTable({ file }: { readonly file: PasswordFile }) {
  const [all, setAll] = useState(false);
  const shown = all ? file.entries : file.entries.slice(0, IMPORT_PREVIEW_ROWS);
  return (
    <>
      <div className={surfaces['scroll']}>
        <table className={`${surfaces['table'] ?? ''} ${styles['grid'] ?? ''}`}>
          <caption>{all ? 'Every login' : `The first ${String(shown.length)} logins`}</caption>
          <thead>
            <tr>
              <th scope="col">{t('migration_import_page.login')}</th>
              <th scope="col">{t('migration_import_page.filed_as')}</th>
              <th scope="col">{t('migration_import_page.sealed')}</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((entry, index) => (
              <tr key={`${entry.label}-${String(index)}`}>
                <th scope="row">
                  {entry.label}
                  {entry.username === '' ? null : (
                    <span className={styles['under']}>{entry.username}</span>
                  )}
                </th>
                <td>
                  {VAULT_CATEGORY_LABELS[entry.category]}
                  {[entry.folder, entry.client === '' ? '' : `for ${entry.client}`]
                    .filter((part) => part !== '')
                    .map((part) => (
                      <span key={part} className={styles['under']}>
                        {part}
                      </span>
                    ))}
                </td>
                <td>
                  {entry.password === '' ? 'No password' : 'Password, sealed on arrival'}
                  {entry.totpSeed === '' ? null : (
                    <span className={styles['under']}>{t('vault.one_time_code')}</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {file.entries.length > IMPORT_PREVIEW_ROWS ? (
        <button
          className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
          type="button"
          onClick={() => {
            setAll((value) => !value);
          }}
        >
          {all ? 'Show fewer' : `Show all ${String(file.entries.length)}`}
        </button>
      ) : null}
    </>
  );
}

function Notices({
  plan,
  passwords,
}: {
  readonly plan: MigrationPlan;
  readonly passwords: PasswordFile | null;
}) {
  const skipped = passwords?.skipped ?? [];
  if (plan.warnings.length === 0 && plan.refused.length === 0 && skipped.length === 0) {
    return null;
  }
  return (
    <details className={styles['notices']} open={plan.refused.length > 0}>
      <summary>
        {plural(plan.warnings.length + plan.refused.length + skipped.length, 'thing', 'things')}{' '}
        {t('migration_import_page.the_file_holds_that_will')}
      </summary>
      <ul>
        {plan.refused.map((entry) => (
          <li key={`refused-${entry.name}`}>
            <strong>{entry.name}</strong> {t('migration_import_page.was_left_out')} {entry.reason}
          </li>
        ))}
        {skipped.map((skip) => (
          <li key={`skip-${String(skip.row)}`}>
            {t('import_page.row')} {skip.row} ({skip.label}): {skip.reason}
          </li>
        ))}
        {plan.warnings.map((warning) => (
          <li key={`warning-${warning}`}>{warning}</li>
        ))}
      </ul>
    </details>
  );
}

function Progress({ progress }: { readonly progress: SendProgress }) {
  return (
    <div className={styles['progress']} role="status" aria-live="polite">
      <p>
        {t('migration_import_page.sent')} {progress.sent} {t('completeness.of')} {progress.total}:{' '}
        {progress.created} {t('migration_import_page.new')} {progress.proposed}{' '}
        {t('migration_import_page.changes_proposed')} {progress.same}{' '}
        {t('migration_import_page.already_recorded')} {progress.skipped}{' '}
        {t('migration_import_page.skipped')}
      </p>
      <progress
        max={Math.max(progress.total, 1)}
        value={progress.sent}
        aria-label={t('migration_import_page.sent_so_far')}
      />
    </div>
  );
}

interface PickProps {
  readonly kind: MigrationKind;
  readonly onPlan: (step: Step) => void;
}

function PickStep({
  kind,
  onPlan,
  destination,
  onDestination,
}: PickProps & {
  readonly destination: Destination;
  readonly onDestination: (destination: Destination) => void;
}) {
  const clients = useClients();
  const session = useSession();
  const scope = session.data?.authenticated === true ? (session.data.clientScope ?? null) : null;
  const [source, setSource] = useState<PasswordSource>('1password-1pux');
  const [cloudSource, setCloudSource] = useState<CloudSource>('m365-snapshot');
  const [psaSource, setPsaSource] = useState<PsaSource>('halopsa-snapshot');
  const [files, setFiles] = useState<readonly File[]>([]);
  const [asOf, setAsOf] = useState('');
  const [withFiles, setWithFiles] = useState(true);
  const [reading, setReading] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const info = passwordSourceInfo(source);
  const plan = usePlanFeature('competitor_imports');
  const clientOptions = (clients.data?.clients ?? [])
    .filter((client) => scope === null || client.id === scope)
    .map((client) => ({ value: client.id, label: client.name }));
  const needsClient = kind === 'passwords' || kind === 'cloud';
  const ready = files.length > 0 && (!needsClient || destination.clientId !== '');
  const fileName = files.map((file) => file.name).join(', ');
  const day = asOf === '' ? dayOf(files[0]?.lastModified) : asOf;

  const read = async () => {
    setReading(true);
    setProblem(null);
    try {
      const first = files[0];
      if (first === undefined) {
        return;
      }
      switch (kind) {
        case 'itglue': {
          const plan = await itGluePlan(await openZip(blobSource(first)), {
            fileName,
            asOf: day,
            withFiles,
          });
          onPlan({ step: 'preview', plan, passwords: null });
          break;
        }
        case 'hudu': {
          const plan = await huduPlan(
            files.map((file) => ({ name: file.name, source: blobSource(file) })),
            { fileName, asOf: day },
          );
          onPlan({ step: 'preview', plan, passwords: null });
          break;
        }
        case 'netbox': {
          const plan = await netboxPlan(
            files.map((file) => ({ name: file.name, source: blobSource(file) })),
            { fileName, asOf: day },
          );
          onPlan({ step: 'preview', plan, passwords: null });
          break;
        }
        case 'cloud': {
          const plan = await cloudSnapshotPlan(
            files.map((file) => ({ name: file.name, source: blobSource(file) })),
            { source: cloudSource, fileName, asOf: day },
          );
          onPlan({ step: 'preview', plan, passwords: null });
          break;
        }
        case 'psa': {
          const plan = await psaSnapshotPlan(
            files.map((file) => ({ name: file.name, source: blobSource(file) })),
            { source: psaSource, fileName, asOf: day },
          );
          onPlan({ step: 'preview', plan, passwords: null });
          break;
        }
        case 'passwords': {
          if (source === 'generic-passwords') {
            const { text } = decodeText(new Uint8Array(await first.arrayBuffer()));
            onPlan({ step: 'map', table: csvTable(text), fileName, asOf: day });
          } else {
            const passwords = await readPasswordFile(source, blobSource(first));
            const plan = passwordPlan(passwords, {
              source,
              fileName,
              asOf: day,
              byClient: destination.byClient,
              clientName: destination.clientName,
            });
            onPlan({ step: 'preview', plan, passwords });
          }
          break;
        }
      }
    } catch (error) {
      setProblem(
        error instanceof ZipError
          ? `The file is not an archive that can be read: ${error.message}`
          : error instanceof Error
            ? error.message
            : 'The file could not be read',
      );
    } finally {
      setReading(false);
    }
  };

  const multiFile = kind !== 'itglue' && kind !== 'passwords';
  const accept = kind === 'itglue' ? '.zip' : multiFile ? '.zip,.csv,.json' : info.accept;
  // IT Glue's, Hudu's, and Passportal's exports are a paid plan's: the IT Glue
  // and Hudu migrations show the plan's note instead of their steps, and the
  // three password exports are drawn but not choosable; NetBox, the cloud
  // directories, the PSAs, the password managers, and a spreadsheet are every
  // plan's. The Worker refuses the paid ones whatever this draws
  // (worker/routes/imports.ts).
  if (!plan.included && competitorOfSource(kind) !== null) {
    return (
      <ImportStep steps={stepsFor(false)} at={0} lead={t(LEADS[kind])}>
        <PlanNote feature="competitor_imports" />
      </ImportStep>
    );
  }
  const sourceOptions = PASSWORD_SOURCE_LIST.map((entry) => {
    const option = { value: entry.id, label: entry.label };
    return !plan.included && competitorOfSource(entry.id) !== null
      ? lockedOption(option, plan)
      : option;
  });
  return (
    <ImportStep
      steps={stepsFor(kind === 'passwords' && source === 'generic-passwords')}
      at={0}
      lead={t(LEADS[kind])}
      error={problem}
      foot={
        <button
          className={buttons['primary']}
          type="button"
          disabled={!ready || reading}
          onClick={() => {
            void read();
          }}
        >
          {reading ? 'Reading…' : 'Read the file'}
        </button>
      }
    >
      <ImportChoices>
        <div>
          {kind === 'passwords' ? (
            <>
              <SelectField
                label={t('migration_import_page.exported_from')}
                value={source}
                onChange={(value) => {
                  setSource(passwordSourceSchema.parse(value));
                  setFiles([]);
                }}
                options={sourceOptions}
                hint={info.hint}
              />
              <PlanNote feature="competitor_imports" />
            </>
          ) : null}
          {kind === 'cloud' ? (
            <SelectField
              label={t('migration_import_page.directory_platform')}
              value={cloudSource}
              onChange={(value) => {
                setCloudSource(cloudSourceSchema.parse(value));
                setFiles([]);
              }}
              options={CLOUD_SOURCES.map((value) => ({
                value,
                label: BATCH_SOURCE_LABELS[value],
              }))}
              hint={t('migration_import_page.directory_platform_hint')}
            />
          ) : null}
          {kind === 'psa' ? (
            <SelectField
              label={t('migration_import_page.psa_platform')}
              value={psaSource}
              onChange={(value) => {
                setPsaSource(psaSourceSchema.parse(value));
                setFiles([]);
              }}
              options={PSA_SOURCES.map((value) => ({ value, label: BATCH_SOURCE_LABELS[value] }))}
              hint={t('migration_import_page.psa_platform_hint')}
            />
          ) : null}
          <ImportFilePicker
            accept={accept}
            multiple={multiFile}
            chosen={fileName}
            onFiles={setFiles}
          />
          {kind === 'itglue' ? (
            <CheckboxField
              label={t('migration_import_page.bring_the_documents_images_and')}
              checked={withFiles}
              onChange={setWithFiles}
            />
          ) : null}
        </div>
        <div>
          {needsClient ? (
            <SelectField
              label={t('migration_import_page.into_client')}
              value={destination.clientId}
              onChange={(value) => {
                onDestination({
                  ...destination,
                  clientId: value,
                  clientName: clientOptions.find((option) => option.value === value)?.label ?? '',
                });
              }}
              options={[{ value: '', label: 'Choose a client' }, ...clientOptions]}
            />
          ) : null}
          {kind === 'passwords' && scope === null ? (
            <CheckboxField
              label={t('migration_import_page.file_each_login_under_the')}
              checked={destination.byClient}
              onChange={(byClient) => {
                onDestination({ ...destination, byClient });
              }}
            />
          ) : null}
          <TextField
            label={t('import_review_page.as_of')}
            type="date"
            value={day}
            onChange={setAsOf}
            hint={t('migration_import_page.the_day_the_export_describes')}
          />
        </div>
      </ImportChoices>
    </ImportStep>
  );
}

function MapStep({
  table,
  onBack,
  onRead,
}: {
  readonly table: RawTable;
  readonly onBack: () => void;
  readonly onRead: (file: PasswordFile) => void;
}) {
  const [mapping, setMapping] = useState<PasswordField[]>(() => passwordMapping(table.headers));
  const preview = useMemo(() => readMappedPasswords(table, mapping), [table, mapping]);
  const named = mapping.includes('label');
  return (
    <ImportStep
      steps={stepsFor(true)}
      at={1}
      error={named ? null : t('migration_import_page.choose_the_column_that_names')}
      foot={
        <>
          <BackButton onBack={onBack} />
          <button
            className={buttons['primary']}
            type="button"
            disabled={!named}
            onClick={() => {
              onRead(preview);
            }}
          >
            {t('migration_import_page.continue_with')}{' '}
            {plural(preview.entries.length, 'login', 'logins')}
          </button>
        </>
      }
    >
      <p className={styles['chosen']}>
        {plural(table.rows.length, 'row', 'rows')}
        {t('migration_import_page.choose_what_each_column_holds')}
      </p>
      <div className={styles['mapping']}>
        {table.headers.map((header, column) => (
          <SelectField
            key={`${header}-${String(column)}`}
            label={header === '' ? `Column ${String(column + 1)}` : header}
            value={mapping[column] ?? 'ignore'}
            onChange={(value) => {
              const field = PASSWORD_FIELDS.find((entry) => entry === value) ?? 'ignore';
              setMapping((previous) =>
                previous.map((entry, at) => (at === column ? field : entry)),
              );
            }}
            options={PASSWORD_FIELDS.map((field) => ({
              value: field,
              label: PASSWORD_FIELD_LABELS[field],
            }))}
          />
        ))}
      </div>
    </ImportStep>
  );
}

function MigrationWizard({ kind }: { readonly kind: MigrationKind }) {
  const [step, setStep] = useState<Step>({ step: 'pick' });
  const [destination, setDestination] = useState<Destination>({
    clientId: '',
    clientName: '',
    byClient: false,
  });
  const [starting, setStarting] = useState<string | null>(null);

  const send = async (plan: MigrationPlan, batchId: string | null, from: number) => {
    setStarting(null);
    let id = batchId;
    try {
      if (id === null) {
        const accountWide = kind === 'cloud' ? false : kind !== 'passwords' || destination.byClient;
        const batch = await startBatch(accountWide ? null : destination.clientId, {
          source: plan.source,
          fileName: plan.fileName,
          asOf: plan.asOf,
        });
        id = batch.id;
      }
    } catch (error) {
      setStarting(describeApiFailure(error));
      return;
    }
    const batch = id;
    let progress: SendProgress = {
      sent: from,
      total: plan.rows.length + plan.files.length,
      created: 0,
      proposed: 0,
      same: 0,
      skipped: 0,
    };
    setStep({ step: 'send', plan, batchId: batch, progress, error: null });
    try {
      progress = await sendPlan(
        plan,
        batchTransport(batch),
        (next) => {
          progress = next;
          setStep({ step: 'send', plan, batchId: batch, progress: next, error: null });
        },
        isRetryable,
        from,
      );
      setStep({ step: 'send', plan, batchId: batch, progress, error: null });
    } catch (error) {
      setStep({ step: 'send', plan, batchId: batch, progress, error: describeApiFailure(error) });
    }
  };

  // A spreadsheet of logins is the one file whose columns the person maps.
  const steps = stepsFor(
    (step.step === 'preview' || step.step === 'send') && step.plan.source === 'generic-passwords',
  );

  switch (step.step) {
    case 'pick': {
      return (
        <PickStep
          kind={kind}
          onPlan={setStep}
          destination={destination}
          onDestination={setDestination}
        />
      );
    }
    case 'map': {
      return (
        <MapStep
          table={step.table}
          onBack={() => {
            setStep({ step: 'pick' });
          }}
          onRead={(passwords) => {
            setStep({
              step: 'preview',
              passwords,
              plan: passwordPlan(passwords, {
                source: 'generic-passwords',
                fileName: step.fileName,
                asOf: step.asOf,
                byClient: destination.byClient,
                clientName: destination.clientName,
              }),
            });
          }}
        />
      );
    }
    case 'preview': {
      const rowCount = step.plan.rows.length;
      const fileCount = step.plan.files.length;
      // Said before anything is sent.
      const tooMany = pastRowLimit(step.plan)
        ? t('migration_import_page.too_many_rows', {
            total: formatFigure(rowCount),
            limit: formatFigure(IMPORT_BATCH_MAX_ROWS),
          })
        : null;
      return (
        <ImportStep
          steps={steps}
          at={steps.length - 2}
          title={t('migration_import_page.file_as_of', {
            file: step.plan.fileName,
            day: formatDay(step.plan.asOf),
          })}
          error={tooMany ?? starting}
          foot={
            <>
              <BackButton
                onBack={() => {
                  setStep({ step: 'pick' });
                }}
              />
              <button
                className={buttons['primary']}
                type="button"
                disabled={rowCount + fileCount === 0 || tooMany !== null}
                onClick={() => {
                  void send(step.plan, null, 0);
                }}
              >
                <Icon name="upload" size="1rem" />
                {fileCount === 0
                  ? `${t('migration_import_page.import')} ${plural(rowCount, 'row', 'rows')}`
                  : t('migration_import_page.import_rows_and_files', {
                      rows: rowCount,
                      files: fileCount,
                    })}
              </button>
            </>
          }
        >
          <KindCounts plan={step.plan} />
          {step.passwords === null ? null : <LoginTable file={step.passwords} />}
          <Notices plan={step.plan} passwords={step.passwords} />
          <p className={styles['chosen']}>{t('migration_import_page.nothing_is_written_over_a')}</p>
        </ImportStep>
      );
    }
    case 'send': {
      const finished = step.progress.sent >= step.progress.total && step.error === null;
      return (
        <ImportStep
          steps={steps}
          at={steps.length - 1}
          foot={
            <>
              <Link
                className={finished ? buttons['primary'] : buttons['secondary']}
                href={`/imports/${step.batchId}`}
              >
                <Icon name="check" size="1rem" />
                {finished
                  ? t('import_review_link.review_the_import')
                  : t('migration_import_page.open_the_review')}
              </Link>
              {step.error === null ? null : (
                <button
                  className={buttons['primary']}
                  type="button"
                  onClick={() => {
                    void send(step.plan, step.batchId, step.progress.sent);
                  }}
                >
                  {t('migration_import_page.carry_on_from_row')} {step.progress.sent + 1}
                </button>
              )}
            </>
          }
        >
          <Progress progress={step.progress} />
          {step.error === null ? null : (
            <p role="alert" className={styles['stopped']}>
              {t('migration_import_page.the_import_stopped_after')} {step.progress.sent}{' '}
              {t('completeness.of')} {step.progress.total}: {step.error}
            </p>
          )}
          {finished ? null : (
            <p className={styles['chosen']}>{t('migration_import_page.review_at_any_time')}</p>
          )}
        </ImportStep>
      );
    }
  }
}

export function MigrationImportPage({ kind }: { readonly kind: MigrationKind }) {
  useDocumentTitle(t(TITLES[kind]));
  return (
    <>
      <PageHeader
        back={{ href: '/imports', label: t('imports_page.imports') }}
        title={t(TITLES[kind])}
      />
      <MigrationWizard kind={kind} />
    </>
  );
}
