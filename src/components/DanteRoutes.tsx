// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useMemo, useState } from 'react';
import {
  DANTE_ENCODINGS,
  DANTE_IMPORT_MAX_ROWS,
  DANTE_SAMPLE_RATES,
} from '../../shared/constants.ts';
import {
  buildDanteCsv,
  danteCsvFileName,
  type DanteRoute,
  type DanteRouteInput,
  danteRouteInputSchema,
  describeDanteRoute,
  parseDanteImport,
  summarizeDanteRoutes,
} from '../../shared/dante.ts';
import { formatFigure } from '../../shared/number-format.ts';
import {
  useCreateDanteRoute,
  useDeleteDanteRoute,
  useDanteRoutes,
  useImportDanteRoutes,
  useUpdateDanteRoute,
} from '../api/dante.ts';
import { useMayWrite } from '../auth/session.ts';
import { t } from '../i18n/index.ts';
import { QueryState } from '../pages/query-state.tsx';
import { saveBlob } from '../save-file.ts';
import buttons from '../styles/buttons.module.css';
import surfaces from '../styles/surfaces.module.css';
import styles from './DanteRoutes.module.css';
import { CheckboxField, FormActions, SelectField, TextField } from './form/fields.tsx';
import { FormFrame } from './form/FormFrame.tsx';
import { type FormMutation, useEntityForm } from './form/use-submit.ts';
import { Icon } from './Icon.tsx';
import { RemoveSheet } from './RemoveSheet.tsx';
import { RowAction } from './RowAction.tsx';
import { SectionAction } from './Section.tsx';
import { Sheet } from './Sheet.tsx';
import { ActionsHeading } from './Vlans.tsx';

// Property-scoped Dante audio-over-IP routing matrix: lists every TX
// device/channel -> RX device/channel subscription with manual add/edit, Dante
// Controller preset XML / CSV import with preview, and formula-safe CSV export.

const FILTER_THRESHOLD = 4;
const PREVIEW_LIMIT = 12;

interface DanteRouteFormProps {
  readonly initial?: DanteRoute | undefined;
  readonly mutation: FormMutation<DanteRouteInput>;
  readonly submitLabel: string;
  readonly onSaved: () => void;
  readonly onCancel: () => void;
}

function DanteRouteForm({
  initial,
  mutation,
  submitLabel,
  onSaved,
  onCancel,
}: DanteRouteFormProps) {
  const [txDevice, setTxDevice] = useState(initial?.txDevice ?? '');
  const [txChannel, setTxChannel] = useState(initial?.txChannel ?? '');
  const [rxDevice, setRxDevice] = useState(initial?.rxDevice ?? '');
  const [rxChannel, setRxChannel] = useState(initial?.rxChannel ?? '');
  const [sampleRate, setSampleRate] = useState(initial?.sampleRate ?? '');
  const [encoding, setEncoding] = useState(initial?.encoding ?? '');
  const [multicastFlow, setMulticastFlow] = useState(initial?.multicastFlow ?? '');
  const [notes, setNotes] = useState(initial?.notes ?? '');
  const frame = useEntityForm(
    danteRouteInputSchema,
    mutation,
    { txDevice, txChannel, rxDevice, rxChannel, sampleRate, encoding, multicastFlow, notes },
    onSaved,
  );
  const { errors } = frame;
  const rateOptions = DANTE_SAMPLE_RATES.map((value) => ({
    value,
    label: value === '' ? t('wan_editor.not_recorded') : value,
  }));
  const encOptions = DANTE_ENCODINGS.map((value) => ({
    value,
    label: value === '' ? t('wan_editor.not_recorded') : value,
  }));
  return (
    <FormFrame {...frame} submitLabel={submitLabel} onCancel={onCancel}>
      <div className={styles['pair']}>
        <TextField
          label={t('dante.tx_device')}
          value={txDevice}
          onChange={setTxDevice}
          error={errors['txDevice']}
          placeholder={t('dante.tx_device_example')}
          required
        />
        <TextField
          label={t('dante.tx_channel')}
          value={txChannel}
          onChange={setTxChannel}
          error={errors['txChannel']}
          placeholder={t('dante.tx_channel_example')}
          required
        />
      </div>
      <div className={styles['pair']}>
        <TextField
          label={t('dante.rx_device')}
          value={rxDevice}
          onChange={setRxDevice}
          error={errors['rxDevice']}
          placeholder={t('dante.rx_device_example')}
          required
        />
        <TextField
          label={t('dante.rx_channel')}
          value={rxChannel}
          onChange={setRxChannel}
          error={errors['rxChannel']}
          placeholder={t('dante.rx_channel_example')}
          required
        />
      </div>
      <div className={styles['pair']}>
        <SelectField
          label={t('dante.sample_rate')}
          value={sampleRate}
          onChange={setSampleRate}
          options={
            sampleRate !== '' && !(DANTE_SAMPLE_RATES as readonly string[]).includes(sampleRate)
              ? [...rateOptions, { value: sampleRate, label: sampleRate }]
              : rateOptions
          }
          error={errors['sampleRate']}
        />
        <SelectField
          label={t('dante.encoding')}
          value={encoding}
          onChange={setEncoding}
          options={
            encoding !== '' && !(DANTE_ENCODINGS as readonly string[]).includes(encoding)
              ? [...encOptions, { value: encoding, label: encoding }]
              : encOptions
          }
          error={errors['encoding']}
        />
      </div>
      <TextField
        label={t('dante.multicast_flow')}
        value={multicastFlow}
        onChange={setMulticastFlow}
        error={errors['multicastFlow']}
        placeholder={t('dante.multicast_flow_example')}
      />
      <TextField
        label={t('notes_log.notes_2')}
        value={notes}
        onChange={setNotes}
        error={errors['notes']}
        multiline
      />
    </FormFrame>
  );
}

function EditDanteSheet({
  route,
  onClose,
}: {
  readonly route: DanteRoute;
  readonly onClose: () => void;
}) {
  const update = useUpdateDanteRoute(route.id);
  return (
    <Sheet title={t('dante.edit_dante_route')} onClose={onClose} initialFocus="first-field">
      <DanteRouteForm
        initial={route}
        mutation={update}
        submitLabel={t('dante.save_route')}
        onSaved={onClose}
        onCancel={onClose}
      />
    </Sheet>
  );
}

function ImportDanteSheet({
  propertyId,
  existingCount,
  onClose,
}: {
  readonly propertyId: string;
  readonly existingCount: number;
  readonly onClose: () => void;
}) {
  const importer = useImportDanteRoutes(propertyId);
  const [raw, setRaw] = useState('');
  const [replace, setReplace] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const parsed = useMemo(() => (raw.trim() === '' ? null : parseDanteImport(raw)), [raw]);
  const tooMany = parsed !== null && parsed.routes.length > DANTE_IMPORT_MAX_ROWS;

  return (
    <Sheet title={t('dante.import_routing')} onClose={onClose} wide>
      <div className={styles['import-body']}>
        <label className={styles['file-label']}>
          <span>{t('dante.preset_or_csv')}</span>
          <input
            type="file"
            accept=".xml,.csv,.tsv,.txt"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file === undefined) {
                return;
              }
              void file.text().then((content) => {
                setRaw(content);
                setError(undefined);
              });
            }}
          />
        </label>
        <TextField
          label={t('dante.or_paste')}
          value={raw}
          onChange={(value) => {
            setRaw(value);
            setError(undefined);
          }}
          multiline
          placeholder={t('dante.paste_example')}
        />
        {parsed === null ? null : (
          <>
            <p className={styles['preview-note']}>
              {t('dante.detected', {
                format: parsed.format.toUpperCase(),
                named: parsed.presetName === '' ? 'no' : 'yes',
                preset: parsed.presetName,
                ready: parsed.routes.length,
                skipped: parsed.unsubscribed,
              })}
            </p>
            {parsed.warnings.length === 0 ? null : (
              <ul className={styles['warnings']}>
                {parsed.warnings.slice(0, PREVIEW_LIMIT).map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
            )}
            {parsed.routes.length === 0 ? null : (
              <div className={surfaces['scroll']}>
                <table className={surfaces['table']} aria-label={t('dante.import_preview')}>
                  <thead>
                    <tr>
                      <th scope="col">{t('dante.tx_device')}</th>
                      <th scope="col">{t('dante.tx_channel')}</th>
                      <th scope="col">{t('dante.rx_device')}</th>
                      <th scope="col">{t('dante.rx_channel')}</th>
                      <th scope="col">{t('dante.format')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {parsed.routes.slice(0, PREVIEW_LIMIT).map((route, index) => (
                      <tr
                        key={`${route.txDevice}|${route.txChannel}|${route.rxDevice}|${route.rxChannel}|${String(index)}`}
                      >
                        <td>{route.txDevice}</td>
                        <td>{route.txChannel}</td>
                        <td>{route.rxDevice}</td>
                        <td>{route.rxChannel}</td>
                        <td>
                          {[route.sampleRate, route.encoding]
                            .filter((part) => part !== '')
                            .join(' · ') || '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {parsed.routes.length > PREVIEW_LIMIT ? (
              <p className={styles['preview-note']}>
                {t('dante.showing_first', { shown: PREVIEW_LIMIT, total: parsed.routes.length })}
              </p>
            ) : null}
          </>
        )}
        {existingCount > 0 ? (
          <CheckboxField
            label={t('dante.replace_existing', { count: existingCount })}
            checked={replace}
            onChange={setReplace}
          />
        ) : null}
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (parsed === null || parsed.routes.length === 0) {
              setError(t('dante.choose_or_paste'));
              return;
            }
            if (tooMany) {
              setError(t('dante.at_most', { max: DANTE_IMPORT_MAX_ROWS }));
              return;
            }
            importer.mutate(
              { routes: [...parsed.routes], replace },
              {
                onSuccess: onClose,
                onError: (failure: Error) => {
                  setError(failure.message);
                },
              },
            );
          }}
        >
          <FormActions
            submitLabel={
              parsed === null || parsed.routes.length === 0
                ? t('dante.import_routes')
                : t('dante.import_count', { count: parsed.routes.length })
            }
            pending={importer.isPending}
            disabled={parsed === null || parsed.routes.length === 0 || tooMany}
            onCancel={onClose}
            error={error}
          />
        </form>
      </div>
    </Sheet>
  );
}

/** A translated count whose figure stands out, wherever the language puts it. */
function CountText({ text, count }: { readonly text: string; readonly count: number }) {
  const figure = formatFigure(count);
  const at = text.indexOf(figure);
  return at === -1 ? (
    <span>{text}</span>
  ) : (
    <span>
      {text.slice(0, at)}
      <strong>{figure}</strong>
      {text.slice(at + figure.length)}
    </span>
  );
}

interface DanteRoutesProps {
  readonly propertyId: string;
  readonly propertyName: string;
}

export function DanteRoutes({ propertyId, propertyName }: DanteRoutesProps) {
  const query = useDanteRoutes(propertyId);
  const create = useCreateDanteRoute(propertyId);
  const remove = useDeleteDanteRoute();
  // A field seat reads the routing and exports it; adding, importing, editing,
  // and removing routes are not captures.
  const mayWrite = useMayWrite();
  const routesPath = `/api/properties/${propertyId}/dante-routes`;
  const adds = mayWrite({ method: 'POST', path: routesPath });
  const imports = mayWrite({ method: 'POST', path: `${routesPath}/import` });
  const changes = (route: DanteRoute): boolean =>
    mayWrite({ method: 'PATCH', path: `/api/dante-routes/${route.id}` }) &&
    mayWrite({ method: 'DELETE', path: `/api/dante-routes/${route.id}` });
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
  const [editing, setEditing] = useState<DanteRoute | null>(null);
  const [removing, setRemoving] = useState<DanteRoute | null>(null);
  const [filter, setFilter] = useState('');

  const list = query.data?.routes ?? [];
  const needle = filter.trim().toLowerCase();
  const visible =
    needle === ''
      ? list
      : list.filter((route) =>
          [
            route.txDevice,
            route.txChannel,
            route.rxDevice,
            route.rxChannel,
            route.multicastFlow,
            route.notes,
          ].some((cell) => cell.toLowerCase().includes(needle)),
        );
  const summary = summarizeDanteRoutes(list);

  return (
    <div className={styles['wrap']}>
      {adds || imports ? (
        <SectionAction>
          <div className={styles['toolbar']}>
            {imports ? (
              <button
                type="button"
                className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
                onClick={() => {
                  setImporting(true);
                }}
              >
                <Icon name="upload" />
                <span>{t('dante.import_xml_csv')}</span>
              </button>
            ) : null}
            {adds ? (
              <button
                type="button"
                className={`${buttons['accent'] ?? ''} ${buttons['small'] ?? ''}`}
                onClick={() => {
                  setAdding(true);
                }}
              >
                <Icon name="plus" />
                <span>{t('dante.add_route')}</span>
              </button>
            ) : null}
          </div>
        </SectionAction>
      ) : null}
      <QueryState
        query={query}
        what={t('dante.audio_routes')}
        render={({ routes }) =>
          routes.length === 0 ? (
            <div className={surfaces['empty']}>
              <Icon name="layers" size="1.5rem" />
              <p>{t('dante.no_routes_yet')}</p>
            </div>
          ) : (
            <>
              <div className={styles['summary']}>
                <div className={styles['stats']}>
                  <CountText
                    count={summary.routes}
                    text={t('dante.subscription_count', { count: summary.routes })}
                  />
                  <CountText
                    count={summary.txDevices}
                    text={t('dante.tx_device_count', { count: summary.txDevices })}
                  />
                  <CountText
                    count={summary.rxDevices}
                    text={t('dante.rx_device_count', { count: summary.rxDevices })}
                  />
                  {summary.multicast === 0 ? null : (
                    <CountText
                      count={summary.multicast}
                      text={t('dante.multicast_count', { count: summary.multicast })}
                    />
                  )}
                </div>
                <button
                  type="button"
                  className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
                  onClick={() => {
                    saveBlob(
                      new Blob([buildDanteCsv(routes)], { type: 'text/csv;charset=utf-8' }),
                      danteCsvFileName(propertyName),
                    );
                  }}
                >
                  <Icon name="download" />
                  <span>{t('resources_page.export_csv')}</span>
                </button>
              </div>
              {routes.length >= FILTER_THRESHOLD ? (
                <div className={styles['filter']}>
                  <TextField
                    label={t('dante.filter_routes')}
                    value={filter}
                    onChange={setFilter}
                    placeholder={t('dante.filter_hint')}
                  />
                </div>
              ) : null}
              <div className={surfaces['scroll']}>
                <table className={surfaces['table']} aria-label={t('dante.audio_routing')}>
                  <thead>
                    <tr>
                      <th scope="col">{t('dante.tx_device')}</th>
                      <th scope="col">{t('dante.tx_channel')}</th>
                      <th scope="col" aria-label={t('dante.direction')} />
                      <th scope="col">{t('dante.rx_device')}</th>
                      <th scope="col">{t('dante.rx_channel')}</th>
                      <th scope="col">{t('dante.format')}</th>
                      <th scope="col">{t('dante.flow_notes')}</th>
                      <ActionsHeading shown={list.some((row) => changes(row))} />
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map((route) => {
                      const format = [route.sampleRate, route.encoding]
                        .filter((part) => part !== '')
                        .join(' · ');
                      const extra = [
                        route.multicastFlow === ''
                          ? ''
                          : t('dante.flow_named', { flow: route.multicastFlow }),
                        route.notes,
                      ]
                        .filter((part) => part !== '')
                        .join(' — ');
                      return (
                        <tr key={route.id}>
                          <td>{route.txDevice}</td>
                          <td>{route.txChannel}</td>
                          <td className={styles['arrow']} aria-hidden="true">
                            →
                          </td>
                          <td>{route.rxDevice}</td>
                          <td>{route.rxChannel}</td>
                          <td>{format === '' ? '—' : format}</td>
                          <td>{extra === '' ? '—' : extra}</td>
                          {changes(route) ? (
                            <td>
                              <span className={styles['actions']}>
                                <RowAction
                                  kind="edit"
                                  label={t('dante.edit_route_named', {
                                    route: describeDanteRoute(route),
                                  })}
                                  onClick={() => {
                                    setEditing(route);
                                  }}
                                />
                                <RowAction
                                  kind="remove"
                                  label={t('dante.remove_route_named', {
                                    route: describeDanteRoute(route),
                                  })}
                                  onClick={() => {
                                    setRemoving(route);
                                  }}
                                />
                              </span>
                            </td>
                          ) : null}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )
        }
      />
      {adding ? (
        <Sheet
          title={t('dante.add_dante_route')}
          onClose={() => {
            setAdding(false);
          }}
          initialFocus="first-field"
        >
          <DanteRouteForm
            mutation={create}
            submitLabel={t('dante.add_route')}
            onSaved={() => {
              setAdding(false);
            }}
            onCancel={() => {
              setAdding(false);
            }}
          />
        </Sheet>
      ) : null}
      {importing ? (
        <ImportDanteSheet
          propertyId={propertyId}
          existingCount={list.length}
          onClose={() => {
            setImporting(false);
          }}
        />
      ) : null}
      {editing === null ? null : (
        <EditDanteSheet
          route={editing}
          onClose={() => {
            setEditing(null);
          }}
        />
      )}
      {removing === null ? null : (
        <RemoveSheet
          title={t('dante.remove_dante_route')}
          verb={t('checklist_steps.remove')}
          pendingLabel={t('dante.removing')}
          id={removing.id}
          mutation={remove}
          onClose={() => {
            setRemoving(null);
          }}
        >
          <p>{describeDanteRoute(removing)}</p>
        </RemoveSheet>
      )}
    </div>
  );
}
