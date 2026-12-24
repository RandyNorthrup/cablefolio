// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { ITEM_TYPE_DEFINITIONS, itemTypeSchema } from '../../shared/item-types.ts';
import {
  applyNamingPreset,
  formatIdentifier,
  NAMING_PRESET_IDS,
  NAMING_PRESETS,
  NAMING_TYPES,
  type NamingScheme,
  namingSchemeInputSchema,
  prefixFor,
} from '../../shared/naming.ts';
import { nodeTypeSchema } from '../../shared/schemas/common.ts';
import { useNamingScheme, useSaveNamingScheme } from '../api/naming.ts';
import { useManages } from '../auth/session.ts';
import { CheckboxField, NumberField, SelectField, TextField } from '../components/form/fields.tsx';
import { FormFrame } from '../components/form/FormFrame.tsx';
import { useEntityForm } from '../components/form/use-submit.ts';
import { NODE_KINDS } from '../components/node-kinds.ts';
import { useOnline } from '../components/OfflineBanner.tsx';
import { PageHeader } from '../components/PageHeader.tsx';
import { Columns } from '../components/PageLayout.tsx';
import { Section } from '../components/Section.tsx';
import { useDocumentTitle } from '../hooks/use-document-title.ts';
import { t } from '../i18n/index.ts';
import styles from './NamingPage.module.css';
import { QueryState } from './query-state.tsx';

function NamingEditor({ initial }: { readonly initial: NamingScheme }) {
  const [scheme, setScheme] = useState(initial);
  const [presetId, setPresetId] = useState('');
  const [selected, setSelected] = useState('switch');
  const [saved, setSaved] = useState(false);
  const mutation = useSaveNamingScheme();
  const online = useOnline();
  const type = NAMING_TYPES.find((entry) => entry === selected) ?? 'switch';
  const preview = namingSchemeInputSchema.safeParse(scheme);
  // Built at render, so the choices follow the language in use.
  const presetOptions = [
    { value: '', label: t('naming_page.keep_current_settings') },
    ...NAMING_PRESET_IDS.map((id) => ({ value: id, label: NAMING_PRESETS[id].label })),
  ];
  const frame = useEntityForm(namingSchemeInputSchema, mutation, scheme, () => {
    setSaved(true);
  });
  return (
    <FormFrame
      {...frame}
      disabled={!online}
      onSubmit={() => {
        if (online) {
          frame.onSubmit();
        }
      }}
      submitLabel={t('naming_page.save_naming_scheme')}
    >
      {online ? null : <p role="status">{t('naming_page.connect_to_the_internet_to')}</p>}
      <SelectField
        label={t('naming_page.start_from_preset')}
        value={presetId}
        onChange={(value) => {
          setPresetId(value);
          const found = NAMING_PRESET_IDS.find((entry) => entry === value);
          if (found !== undefined) {
            setSaved(false);
            setScheme(applyNamingPreset(found));
          }
        }}
        options={presetOptions}
        hint={
          presetId === ''
            ? t('naming_page.optional_presets_load')
            : NAMING_PRESETS[NAMING_PRESET_IDS.find((entry) => entry === presetId) ?? 'default']
                .description
        }
      />
      <SelectField
        label={t('naming_page.node_or_device_type')}
        value={type}
        onChange={setSelected}
        options={NAMING_TYPES.map((entry) => {
          const item = itemTypeSchema.safeParse(entry);
          return {
            value: entry,
            label: item.success
              ? ITEM_TYPE_DEFINITIONS[item.data].label
              : NODE_KINDS[nodeTypeSchema.parse(entry)].label.replace(/^./u, (first) =>
                  first.toUpperCase(),
                ),
          };
        })}
      />
      <TextField
        label={t('naming_page.id_prefix')}
        value={prefixFor(scheme, type)}
        onChange={(value) => {
          setSaved(false);
          setScheme({ ...scheme, prefixes: { ...scheme.prefixes, [type]: value } });
        }}
        error={frame.errors[`prefixes.${type}`]}
        hint={t('naming_page.an_uppercase_code_for_this')}
      />
      <TextField
        label={t('naming_page.separator')}
        value={scheme.separator}
        onChange={(value) => {
          setSaved(false);
          setScheme({ ...scheme, separator: value });
        }}
        error={frame.errors['separator']}
        hint={t('naming_page.hyphens_underscores_or_blank_applies')}
      />
      <NumberField
        label={t('naming_page.minimum_digits')}
        value={String(scheme.pad)}
        onChange={(value) => {
          setSaved(false);
          setScheme({ ...scheme, pad: Number(value) });
        }}
        error={frame.errors['pad']}
      />
      <CheckboxField
        label={t('naming_page.require_uppercase_short_ids')}
        checked={scheme.enforced}
        onChange={(value) => {
          setSaved(false);
          setScheme({ ...scheme, enforced: value });
        }}
      />
      <p>
        {preview.success ? (
          <>
            {t('naming_page.example')} <code>{formatIdentifier(preview.data, type, 1)}</code>
            {t('naming_page.each_parent_has_its_own')}
          </>
        ) : (
          'Enter valid naming settings to preview the generated ID.'
        )}
      </p>
      {saved ? <p role="status">{t('naming_page.naming_scheme_saved_existing_ids')}</p> : null}
    </FormFrame>
  );
}

export function NamingPage() {
  useDocumentTitle('Naming scheme');
  const query = useNamingScheme();
  const mayChange = useManages();
  return (
    <>
      <PageHeader title={t('naming_page.naming_scheme')} lead={t('naming_page.lead')} />
      <Columns
        first={
          <QueryState
            query={query}
            what="naming scheme"
            render={(scheme) => (
              <Section title={t('naming_page.prefixes_and_numbering')}>
                {mayChange ? (
                  <NamingEditor initial={scheme} />
                ) : (
                  <p>
                    {t('naming_page.only_an_unscoped_admin_or')}{' '}
                    <code>{formatIdentifier(scheme, 'switch', 1)}</code>.
                  </p>
                )}
              </Section>
            )}
          />
        }
        second={
          <Section title={t('naming_page.how_short_ids_work')}>
            <div className={styles['guidance']}>
              <p>{t('naming_page.do_use_short_ids_such')}</p>
              <p>{t('naming_page.don_t_use_spaces_or')}</p>
              <p>{t('naming_page.changing_this_scheme_affects_future')}</p>
            </div>
          </Section>
        }
      />
    </>
  );
}
