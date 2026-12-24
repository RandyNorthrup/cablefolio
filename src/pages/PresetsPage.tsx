// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useId, useState } from 'react';
import { Link } from 'wouter';
import { PHOTO_CONTENT_TYPES } from '../../shared/constants.ts';
import { formatDay } from '../../shared/date-format.ts';
import { ITEM_TYPE_DEFINITIONS, ITEM_TYPES, type ItemType } from '../../shared/item-types.ts';
import { plural } from '../../shared/plural.ts';
import {
  netboxTypeOptions,
  type ParsedPresetLibrary,
  parsePresetLibrary,
} from '../../shared/preset-library.ts';
import { canChangePreset } from '../../shared/roles.ts';
import { describePreset, type ItemPreset } from '../../shared/schemas/item-preset.ts';
import { shownName } from '../../shared/schemas/user.ts';
import { describeApiFailure } from '../api/http.ts';
import {
  PRESET_LIBRARY_PATH,
  useCreatePreset,
  useDeletePreset,
  type LibraryImport,
  useImportPresets,
  usePresetPictures,
  usePresets,
  useRemovePresetPicture,
  useSavePresetPicture,
  useUpdatePreset,
} from '../api/item-presets.ts';
import { APP_NAME } from '../app-name.ts';
import { sessionActor, useSession } from '../auth/session.ts';
import { CustomTypes } from '../components/CustomTypes.tsx';
import { DeviceIcon } from '../components/DeviceIcon.tsx';
import { FormActions, SelectField } from '../components/form/fields.tsx';
import editor from '../components/forms/editor.module.css';
import { PresetForm } from '../components/forms/PresetForm.tsx';
import { Help } from '../components/Help.tsx';
import { Icon } from '../components/Icon.tsx';
import { PageHeader } from '../components/PageHeader.tsx';
import { RemoveSheet } from '../components/RemoveSheet.tsx';
import { RowAction } from '../components/RowAction.tsx';
import { Section } from '../components/Section.tsx';
import { Sheet } from '../components/Sheet.tsx';
import { GUIDE_SECTIONS } from '../docs/guide-sections.ts';
import { useDocumentTitle } from '../hooks/use-document-title.ts';
import { t } from '../i18n/index.ts';
import buttons from '../styles/buttons.module.css';
import surfaces from '../styles/surfaces.module.css';
import { QueryState } from './query-state.tsx';

// The shared list of device model presets: what a technician saved so the
// next device of that model is a pick rather than the same typing again.
// Anyone may add one; only whoever saved it, or a manager, may change or
// remove it, so one careless edit cannot rewrite everyone else's entries.

/** The image types the Worker keeps, offered to the picker so nothing else is chosen. */
const PICTURE_ACCEPT = PHOTO_CONTENT_TYPES.join(',');

/**
 * The model's product picture: upload one, replace it, or take it away. Only
 * whoever may change the preset sees these, and the Worker checks the file
 * really is an image before it keeps a byte of it.
 */
function PicturePicker({ preset }: { readonly preset: ItemPreset }) {
  const fileId = useId();
  const save = useSavePresetPicture(preset.id);
  const remove = useRemovePresetPicture(preset.id);
  const has = preset.pictureUpdatedAt !== null;
  return (
    <>
      <label className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`} htmlFor={fileId}>
        {has ? 'Replace picture' : 'Add picture'}
      </label>
      <input
        id={fileId}
        className={surfaces['file-input']}
        type="file"
        accept={PICTURE_ACCEPT}
        aria-label={`${has ? 'Replace' : 'Add'} the picture of ${preset.name}`}
        disabled={save.isPending}
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file !== undefined) {
            save.mutate(file);
          }
          event.target.value = '';
        }}
      />
      {has ? (
        <button
          className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
          type="button"
          disabled={remove.isPending}
          aria-label={`Remove the picture of ${preset.name}`}
          onClick={() => {
            remove.mutate();
          }}
        >
          {t('presets_page.remove_picture')}
        </button>
      ) : null}
    </>
  );
}

/** The row for one preset, with the actions its viewer is allowed. */
function PresetRow({
  preset,
  pictures,
  mayChange,
  onEdit,
  onRemove,
}: {
  readonly preset: ItemPreset;
  readonly pictures: ReadonlyMap<string, string>;
  readonly mayChange: boolean;
  readonly onEdit: (preset: ItemPreset) => void;
  readonly onRemove: (preset: ItemPreset) => void;
}) {
  return (
    <li className={surfaces['row']}>
      <div className={surfaces['row-lines']}>
        <p className={surfaces['row-name']}>
          <DeviceIcon
            type={preset.type}
            make={preset.make}
            model={preset.model}
            pictures={pictures}
            size="1rem"
          />
          {preset.name}
        </p>
        {/* Dotted like the description it starts with, not spaced by a gap. */}
        <p className={`${surfaces['facts'] ?? ''} ${surfaces['dotted'] ?? ''}`}>
          <span>{describePreset(preset, ITEM_TYPE_DEFINITIONS[preset.type].label)}</span>
          {preset.layout === null || preset.layout === undefined ? null : (
            <span className={surfaces['tag']}>{t('checklist_form.template')}</span>
          )}
          {/* The model's vendor dates, which its devices show too. */}
          {preset.saleEnds === null ? null : (
            <span>
              {t('preset_form.end_of_sale')} {formatDay(preset.saleEnds)}
            </span>
          )}
          {preset.supportEnds === null ? null : (
            <span>
              {t('presets_page.support_ends')} {formatDay(preset.supportEnds)}
            </span>
          )}
          <span>
            {preset.username === '' ? 'Made by a removed account' : `Made by ${shownName(preset)}`}
          </span>
        </p>
      </div>
      {mayChange ? (
        <div className={surfaces['row-actions']}>
          <PicturePicker preset={preset} />
          <Link
            className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
            href={`/presets/${preset.id}/layout`}
            aria-label={`Edit layout of ${preset.name}`}
          >
            {t('presets_page.layout')}
          </Link>
          <RowAction
            kind="edit"
            label={`Edit ${preset.name}`}
            onClick={() => {
              onEdit(preset);
            }}
          />
          <RowAction
            kind="remove"
            label={`Remove ${preset.name}`}
            onClick={() => {
              onRemove(preset);
            }}
          />
        </div>
      ) : null}
    </li>
  );
}

/** The edit sheet, wired to its own preset so the mutation is keyed to that id. */
function EditPresetSheet({
  preset,
  onClose,
}: {
  readonly preset: ItemPreset;
  readonly onClose: () => void;
}) {
  const update = useUpdatePreset(preset.id);
  return (
    <Sheet title={`Edit ${preset.name}`} onClose={onClose} initialFocus="first-field">
      <PresetForm
        preset={preset}
        mutation={update}
        submitLabel={t('save_preset_form.save_preset')}
        onSaved={onClose}
        onCancel={onClose}
      />
    </Sheet>
  );
}

const NOT_NETBOX = '';

function isItemType(value: string): value is ItemType {
  return (ITEM_TYPES as readonly string[]).includes(value);
}

/**
 * Bring a library file in: the product's own library, or a NetBox device-type
 * file with the device type chosen here, since NetBox carries none. What the
 * file holds is shown before anything is sent, and what was made and what was
 * left out is shown after, by name and reason.
 */
function ImportPresetsSheet({ onClose }: { readonly onClose: () => void }) {
  const fileId = useId();
  const importPresets = useImportPresets();
  const [text, setText] = useState<string | null>(null);
  const [fileName, setFileName] = useState('');
  const [netboxType, setNetboxType] = useState(NOT_NETBOX);
  const [readProblem, setReadProblem] = useState<string | null>(null);
  const [result, setResult] = useState<LibraryImport | null>(null);

  let parsed: ParsedPresetLibrary | null = null;
  let problem = readProblem;
  if (text !== null && problem === null) {
    try {
      parsed = parsePresetLibrary(text, isItemType(netboxType) ? netboxType : null, APP_NAME);
    } catch (error) {
      problem = error instanceof Error ? error.message : 'Could not read the file';
    }
  }
  const ready = parsed?.presets.length ?? 0;

  return (
    <Sheet title={t('presets_page.import_presets')} onClose={onClose} initialFocus="first-field">
      <form
        aria-label={t('presets_page.import_presets')}
        onSubmit={(event) => {
          event.preventDefault();
          if (parsed === null || ready === 0) {
            return;
          }
          importPresets.mutate({ presets: [...parsed.presets] }, { onSuccess: setResult });
        }}
      >
        <div className={editor['header']}>
          <label htmlFor={fileId}>{t('presets_page.library_file')}</label>
          <input
            id={fileId}
            type="file"
            accept=".json,application/json"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file === undefined) {
                return;
              }
              setResult(null);
              file
                .text()
                .then((contents) => {
                  setText(contents);
                  setFileName(file.name);
                  setReadProblem(null);
                })
                .catch((error: unknown) => {
                  setReadProblem(
                    error instanceof Error ? error.message : 'Could not read the file',
                  );
                });
            }}
          />
        </div>
        <SelectField
          label={t('presets_page.device_type_for_a_netbox')}
          value={netboxType}
          onChange={setNetboxType}
          options={[{ value: NOT_NETBOX, label: 'Not a NetBox file' }, ...netboxTypeOptions()]}
          hint={`A NetBox device type names no ${APP_NAME} type; every entry in the file becomes this one`}
        />
        {problem === null ? null : <p role="alert">{problem}</p>}
        {parsed === null ? null : (
          <div aria-live="polite">
            <p>
              {String(ready)} {ready === 1 ? 'preset' : 'presets'} {t('presets_page.ready_from')}{' '}
              {fileName}
              {parsed.format === 'netbox' ? ' (NetBox device types)' : ''}.
            </p>
            {parsed.problems.length === 0 ? null : (
              <ul aria-label={t('presets_page.entries_left_out')}>
                {parsed.problems.map((entry) => (
                  <li key={entry}>{entry}</li>
                ))}
              </ul>
            )}
          </div>
        )}
        {result === null ? null : (
          <div role="status">
            <p>
              {t('node_notices.imported')} {String(result.created.length)}
              {result.skipped.length === 0 ? '.' : `; skipped ${String(result.skipped.length)}:`}
            </p>
            {result.skipped.length === 0 ? null : (
              <ul aria-label={t('presets_page.presets_skipped')}>
                {result.skipped.map((entry, index) => (
                  // A large library goes in parts, so one name can be skipped in two of them.
                  <li key={`${String(index)}-${entry.name}`}>
                    {entry.name}: {entry.reason}
                  </li>
                ))}
              </ul>
            )}
            {result.stopped === null ? null : (
              <p>
                {`${plural(result.stopped.unsent, 'preset was', 'presets were')} not sent: ${result.stopped.reason} Import the file again for the rest; the presets already here are skipped by name.`}
              </p>
            )}
          </div>
        )}
        <FormActions
          submitLabel={t('presets_page.import_presets')}
          pending={importPresets.isPending}
          disabled={ready === 0}
          onCancel={onClose}
          error={importPresets.isError ? describeApiFailure(importPresets.error) : undefined}
        />
      </form>
    </Sheet>
  );
}

export function PresetsPage() {
  useDocumentTitle('Presets');
  const presets = usePresets();
  // A preset with a product picture wears it on its own row.
  const pictures = usePresetPictures();
  const create = useCreatePreset();
  const remove = useDeletePreset();
  const session = useSession();
  const [editing, setEditing] = useState<ItemPreset | null>(null);
  const [removing, setRemoving] = useState<ItemPreset | null>(null);
  const [importing, setImporting] = useState(false);
  const me = sessionActor(session.data);

  return (
    <>
      <PageHeader
        title={t('presets_page.presets')}
        lead={t('presets_page.lead')}
        help={
          <Help label={t('presets_page.presets_2')} guide={GUIDE_SECTIONS.presets}>
            <p>{t('presets_page.a_preset_is_the_typing')}</p>
            <p>{t('presets_page.a_preset_never_carries_a')}</p>
          </Help>
        }
      />
      <Section
        title={t('presets_page.device_presets')}
        count={presets.data?.presets.length}
        addLabel={t('presets_page.add_preset')}
        addForm={(close) => (
          <PresetForm
            mutation={create}
            submitLabel={t('presets_page.add_preset')}
            onSaved={close}
            onCancel={close}
          />
        )}
        actions={
          // The library as a file: out as a download, in from a sheet. With the
          // other ways to add, in the heading row: on a row of their own they
          // sat at either end of the page. Their words are the verbs alone (the
          // heading says what they move), so the three fit one row on a phone
          // instead of wrapping two and one; their names still say "presets".
          <>
            <button
              className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
              type="button"
              aria-label={t('presets_page.import_presets')}
              onClick={() => {
                setImporting(true);
              }}
            >
              <Icon name="upload" />
              {t('migration_import_page.import')}
            </button>
            <a
              className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
              href={PRESET_LIBRARY_PATH}
              aria-label={t('presets_page.download_presets')}
              download
            >
              <Icon name="download" />
              {t('presets_page.download')}
            </a>
          </>
        }
      >
        <QueryState
          query={presets}
          what="presets"
          render={({ presets: list }) =>
            list.length === 0 ? (
              <div className={surfaces['empty']}>
                <Icon name="layers" size="1.5rem" />
                <p>{t('presets_page.no_presets_yet_add_one')}</p>
              </div>
            ) : (
              <ul className={surfaces['rows']} aria-label={t('presets_page.device_presets')}>
                {list.map((preset) => (
                  <PresetRow
                    key={preset.id}
                    preset={preset}
                    pictures={pictures}
                    mayChange={me !== null && canChangePreset(me, preset.createdBy)}
                    onEdit={setEditing}
                    onRemove={setRemoving}
                  />
                ))}
              </ul>
            )
          }
        />
      </Section>
      <CustomTypes />
      {importing ? (
        <ImportPresetsSheet
          onClose={() => {
            setImporting(false);
          }}
        />
      ) : null}
      {editing === null ? null : (
        <EditPresetSheet
          preset={editing}
          onClose={() => {
            setEditing(null);
          }}
        />
      )}
      {removing === null ? null : (
        <RemoveSheet
          title={t('presets_page.remove_preset')}
          verb="Remove"
          pendingLabel="Removing…"
          id={removing.id}
          mutation={remove}
          onClose={() => {
            setRemoving(null);
          }}
        >
          <strong>{removing.name}</strong> {t('presets_page.stops_being_offered_when_a')}
        </RemoveSheet>
      )}
    </>
  );
}
