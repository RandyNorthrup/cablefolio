// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { useLocation } from 'wouter';
import {
  PORT_CONNECTORS,
  TEMPLATE_COUNT_DIRECTIONS,
  TEMPLATE_GROUP_MAX_COLS,
  TEMPLATE_GROUP_MAX_ROWS,
  TEMPLATE_GROUP_MIN,
  TEMPLATE_MAX_GROUPS,
  TEMPLATE_MAX_ICONS,
  TEMPLATE_MAX_TEXTS,
  TEMPLATE_MAX_U,
  TEMPLATE_MIN_U,
  TEMPLATE_PORT_NUMBER_MAX,
} from '../../shared/constants.ts';
import { ITEM_TYPE_DEFINITIONS } from '../../shared/item-types.ts';
import { describePreset, type ItemPreset } from '../../shared/schemas/item-preset.ts';
import {
  computePortNumbers,
  emptyLayout,
  emptyPortGroup,
  facePortCount,
} from '../../shared/template.ts';
import { usePresets, useUpdatePresetLayout } from '../api/item-presets.ts';
import fields from '../components/form/fields.module.css';
import { CheckboxField, NumberField, SelectField, TextField } from '../components/form/fields.tsx';
import editor from '../components/forms/editor.module.css';
import { Icon } from '../components/Icon.tsx';
import { PageHeader } from '../components/PageHeader.tsx';
import { useDocumentTitle } from '../hooks/use-document-title.ts';
import { t as tMsg } from '../i18n/index.ts';
import buttons from '../styles/buttons.module.css';
import surfaces from '../styles/surfaces.module.css';
import { QueryState } from './query-state.tsx';
import styles from './TemplateEditorPage.module.css';
import type {
  CountDirection,
  PortGroup,
  TemplateFace,
  TemplateLayout,
} from '../../shared/schemas/template-layout.ts';

// The visual template editor: the front and back faces of a device model, each
// a set of port groups (a connector, a name prefix, a counting direction, and a
// grid of rows × columns whose port numbers are computed and previewed), text
// fields, and icons, at a height of 1–8U. It edits the `layout` a preset
// carries; the rack drawing is made from the same data. Reached from the
// Presets page.

interface TemplateEditorPageProps {
  readonly id: string;
}

const DIRECTION_LABELS: Readonly<Record<CountDirection, string>> = {
  ltr: 'Left to right',
  ttb: 'Top to bottom',
};

/** A whole number typed into a bounded field, clamped to its range. */
function clampInt(value: string, min: number, max: number): number {
  const parsed = Number.parseInt(value, 10);
  if (Number.isNaN(parsed)) {
    return min;
  }
  return Math.min(max, Math.max(min, parsed));
}

/** A connector picked from the list, or undefined for "not set". */
function connectorFromValue(value: string): PortGroup['connector'] {
  return value === '' ? undefined : PORT_CONNECTORS.find((entry) => entry === value);
}

function PortGroupPreview({
  group,
  enforceNames,
}: {
  readonly group: PortGroup;
  readonly enforceNames: boolean;
}) {
  const ports = computePortNumbers(group, enforceNames);
  return (
    <div
      className={styles['preview']}
      style={{ gridTemplateColumns: `repeat(${String(group.cols)}, auto)` }}
      aria-label={tMsg('template_editor_page.computed_ports')}
    >
      {ports.map((port) => (
        <span
          key={port.number}
          className={styles['pcell']}
          style={{ gridColumn: port.col + 1, gridRow: port.row + 1 }}
        >
          {group.prefix === '' ? port.number : port.name}
        </span>
      ))}
    </div>
  );
}

function GroupEditor({
  group,
  index,
  enforceNames,
  onChange,
  onRemove,
}: {
  readonly group: PortGroup;
  readonly index: number;
  readonly enforceNames: boolean;
  readonly onChange: (group: PortGroup) => void;
  readonly onRemove: () => void;
}) {
  const set = (patch: Partial<PortGroup>) => {
    onChange({ ...group, ...patch });
  };
  const number = String(index + 1);
  return (
    <div className={`${editor['group'] ?? ''} ${styles['group'] ?? ''}`}>
      <div className={styles['grid']}>
        <SelectField
          label={`Group ${number} connector`}
          value={group.connector ?? ''}
          onChange={(value) => {
            set({ connector: connectorFromValue(value) });
          }}
          options={[
            { value: '', label: 'Not set' },
            ...PORT_CONNECTORS.map((connector) => ({ value: connector, label: connector })),
          ]}
        />
        <TextField
          label={`Group ${number} name prefix`}
          value={group.prefix}
          onChange={(value) => {
            set({ prefix: value });
          }}
          hint={tMsg('template_editor_page.what_each_port_name_begins')}
        />
        <SelectField
          label={`Group ${number} count direction`}
          value={group.direction}
          onChange={(value) => {
            set({
              direction: TEMPLATE_COUNT_DIRECTIONS.find((d) => d === value) ?? group.direction,
            });
          }}
          options={TEMPLATE_COUNT_DIRECTIONS.map((direction) => ({
            value: direction,
            label: DIRECTION_LABELS[direction],
          }))}
        />
        <NumberField
          label={`Group ${number} rows`}
          value={String(group.rows)}
          min={TEMPLATE_GROUP_MIN}
          max={TEMPLATE_GROUP_MAX_ROWS}
          onChange={(value) => {
            set({ rows: clampInt(value, TEMPLATE_GROUP_MIN, TEMPLATE_GROUP_MAX_ROWS) });
          }}
        />
        <NumberField
          label={`Group ${number} columns`}
          value={String(group.cols)}
          min={TEMPLATE_GROUP_MIN}
          max={TEMPLATE_GROUP_MAX_COLS}
          onChange={(value) => {
            set({ cols: clampInt(value, TEMPLATE_GROUP_MIN, TEMPLATE_GROUP_MAX_COLS) });
          }}
        />
        <NumberField
          label={`Group ${number} start number`}
          value={String(group.startNumber)}
          min={1}
          max={TEMPLATE_PORT_NUMBER_MAX}
          onChange={(value) => {
            set({ startNumber: clampInt(value, 1, TEMPLATE_PORT_NUMBER_MAX) });
          }}
        />
      </div>
      <PortGroupPreview group={group} enforceNames={enforceNames} />
      <button
        className={`${buttons['danger'] ?? ''} ${buttons['small'] ?? ''} ${styles['remove'] ?? ''}`}
        type="button"
        onClick={onRemove}
      >
        <Icon name="trash" />
        {tMsg('template_editor_page.remove_group')} {number}
      </button>
    </div>
  );
}

function FaceEditor({
  title,
  face,
  enforceNames,
  onChange,
}: {
  readonly title: string;
  readonly face: TemplateFace;
  readonly enforceNames: boolean;
  readonly onChange: (face: TemplateFace) => void;
}) {
  return (
    <section className={styles['face']} aria-label={`${title} face`}>
      <div className={styles['face-head']}>
        <h2 className={styles['face-title']}>
          {title} {tMsg('template_editor_page.face')}
        </h2>
        <p className={surfaces['facts']}>
          {facePortCount(face)} {tMsg('ports_page.ports')}
        </p>
      </div>
      {face.groups.map((group, index) => {
        const key = `group-${String(index)}`;
        return (
          <GroupEditor
            key={key}
            group={group}
            index={index}
            enforceNames={enforceNames}
            onChange={(next) => {
              onChange({
                ...face,
                groups: face.groups.map((entry, at) => (at === index ? next : entry)),
              });
            }}
            onRemove={() => {
              onChange({ ...face, groups: face.groups.filter((_, at) => at !== index) });
            }}
          />
        );
      })}
      {face.texts.map((entry, index) => {
        const key = `text-${String(index)}`;
        return (
          <div key={key} className={styles['rowline']}>
            <TextField
              label={`${title} text ${String(index + 1)}`}
              value={entry.text}
              onChange={(value) => {
                onChange({
                  ...face,
                  texts: face.texts.map((t, at) => (at === index ? { text: value } : t)),
                });
              }}
            />
            <button
              className={buttons['danger']}
              type="button"
              onClick={() => {
                onChange({ ...face, texts: face.texts.filter((_, at) => at !== index) });
              }}
            >
              <Icon name="trash" />
              {tMsg('template_editor_page.remove_text')} {index + 1}
            </button>
          </div>
        );
      })}
      {face.icons.map((entry, index) => {
        const key = `icon-${String(index)}`;
        return (
          <div key={key} className={styles['rowline']}>
            <TextField
              label={`${title} icon ${String(index + 1)}`}
              value={entry.icon}
              onChange={(value) => {
                onChange({
                  ...face,
                  icons: face.icons.map((i, at) => (at === index ? { icon: value } : i)),
                });
              }}
              hint={tMsg('template_editor_page.an_icon_name_from_the')}
            />
            <button
              className={buttons['danger']}
              type="button"
              onClick={() => {
                onChange({ ...face, icons: face.icons.filter((_, at) => at !== index) });
              }}
            >
              <Icon name="trash" />
              {tMsg('template_editor_page.remove_icon')} {index + 1}
            </button>
          </div>
        );
      })}
      {/* What can be added to a face, together at its foot: one under
          each list, each the face's whole width, read as three bars. */}
      <div className={styles['adds']}>
        <button
          className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
          type="button"
          disabled={face.groups.length >= TEMPLATE_MAX_GROUPS}
          onClick={() => {
            onChange({ ...face, groups: [...face.groups, emptyPortGroup()] });
          }}
        >
          <Icon name="plus" />
          {tMsg('template_editor_page.add_port_group')}
        </button>
        <button
          className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
          type="button"
          disabled={face.texts.length >= TEMPLATE_MAX_TEXTS}
          onClick={() => {
            onChange({ ...face, texts: [...face.texts, { text: 'Label' }] });
          }}
        >
          <Icon name="plus" />
          {tMsg('template_editor_page.add_text_field')}
        </button>
        <button
          className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
          type="button"
          disabled={face.icons.length >= TEMPLATE_MAX_ICONS}
          onClick={() => {
            onChange({ ...face, icons: [...face.icons, { icon: 'device' }] });
          }}
        >
          <Icon name="plus" />
          {tMsg('template_editor_page.add_icon')}
        </button>
      </div>
    </section>
  );
}

function Editor({ preset }: { readonly preset: ItemPreset }) {
  const [, navigate] = useLocation();
  const save = useUpdatePresetLayout(preset.id);
  const [layout, setLayout] = useState<TemplateLayout>(preset.layout ?? emptyLayout());
  const done = () => {
    navigate('/presets');
  };
  return (
    <>
      <PageHeader
        title={tMsg('template_editor_page.template_layout')}
        lead={
          <>
            {preset.name} — {describePreset(preset, ITEM_TYPE_DEFINITIONS[preset.type].label)}
            {tMsg('template_editor_page.lay_out_the_front_and')}
          </>
        }
      />
      <NumberField
        label={tMsg('units_field.height_u')}
        value={String(layout.heightU)}
        min={TEMPLATE_MIN_U}
        max={TEMPLATE_MAX_U}
        onChange={(value) => {
          setLayout((previous) => ({
            ...previous,
            heightU: clampInt(value, TEMPLATE_MIN_U, TEMPLATE_MAX_U),
          }));
        }}
      />
      <CheckboxField
        label={tMsg('template_editor_page.enforce_port_names_uppercase_unique')}
        checked={layout.enforceNames}
        onChange={(checked) => {
          setLayout((previous) => ({ ...previous, enforceNames: checked }));
        }}
      />
      <div className={styles['faces']}>
        <FaceEditor
          title={tMsg('template_editor_page.front')}
          face={layout.front}
          enforceNames={layout.enforceNames}
          onChange={(front) => {
            setLayout((previous) => ({ ...previous, front }));
          }}
        />
        <FaceEditor
          title={tMsg('back_button.back')}
          face={layout.back}
          enforceNames={layout.enforceNames}
          onChange={(back) => {
            setLayout((previous) => ({ ...previous, back }));
          }}
        />
      </div>
      {save.isError ? (
        <p className={fields['error']} role="alert">
          {save.error.message}
        </p>
      ) : null}
      <div className={styles['footer']}>
        <button
          className={buttons['primary']}
          type="button"
          disabled={save.isPending}
          onClick={() => {
            save.mutate(layout, { onSuccess: done });
          }}
        >
          {save.isPending ? 'Saving…' : 'Save layout'}
        </button>
        {preset.layout === null || preset.layout === undefined ? null : (
          <button
            className={buttons['danger']}
            type="button"
            disabled={save.isPending}
            onClick={() => {
              save.mutate(null, { onSuccess: done });
            }}
          >
            {tMsg('template_editor_page.remove_layout')}
          </button>
        )}
        <button className={buttons['secondary']} type="button" onClick={done}>
          {tMsg('template_editor_page.back_to_presets')}
        </button>
      </div>
    </>
  );
}

export function TemplateEditorPage({ id }: TemplateEditorPageProps) {
  useDocumentTitle('Template layout');
  const presets = usePresets();
  return (
    <QueryState
      query={presets}
      what="presets"
      render={({ presets: list }) => {
        const preset = list.find((entry) => entry.id === id);
        return preset === undefined ? (
          <div className={surfaces['empty']}>
            <p>{tMsg('template_editor_page.that_preset_is_no_longer')}</p>
          </div>
        ) : (
          <Editor preset={preset} />
        );
      }}
    />
  );
}
