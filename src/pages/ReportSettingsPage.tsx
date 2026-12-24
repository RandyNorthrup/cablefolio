// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useId, useRef, useState } from 'react';
import {
  REPORT_SECTION_LABELS,
  REPORT_SECTIONS,
  type ReportSettings,
  reportSettingsInputSchema,
  sectionDefaults,
} from '../../shared/report-settings.ts';
import {
  reportLogoHref,
  useRemoveReportLogo,
  useReportSettings,
  useSaveReportSettings,
  useUploadReportLogo,
} from '../api/report-settings.ts';
import { useManages } from '../auth/session.ts';
import fields from '../components/form/fields.module.css';
import { CheckboxField, TextField } from '../components/form/fields.tsx';
import { FormFrame } from '../components/form/FormFrame.tsx';
import { useEntityForm } from '../components/form/use-submit.ts';
import editor from '../components/forms/editor.module.css';
import { Icon } from '../components/Icon.tsx';
import { useOnline } from '../components/OfflineBanner.tsx';
import { PageHeader } from '../components/PageHeader.tsx';
import { Columns } from '../components/PageLayout.tsx';
import { PlanNote, usePlanFeature } from '../components/PlanFeature.tsx';
import { Section } from '../components/Section.tsx';
import { useDocumentTitle } from '../hooks/use-document-title.ts';
import { t } from '../i18n/index.ts';
import buttons from '../styles/buttons.module.css';
import surfaces from '../styles/surfaces.module.css';
import { QueryState } from './query-state.tsx';
import styles from './ReportSettingsPage.module.css';

// Report branding and sections: what every report carries of the company — its
// name, its logo, a cover line, a footer line — and which sections a report
// includes unless a download picks its own. The owner, or an admin not limited to one client,
// changes it; everyone else reads it.

function Logo({
  settings,
  mayChange,
}: {
  readonly settings: ReportSettings;
  readonly mayChange: boolean;
}) {
  const upload = useUploadReportLogo();
  const remove = useRemoveReportLogo();
  const inputRef = useRef<HTMLInputElement>(null);
  const href = reportLogoHref(settings);
  return (
    <div className={styles['logo']}>
      {href === null ? (
        <p className={styles['none']}>{t('report_settings_page.no_logo_yet_reports_carry')}</p>
      ) : (
        <img
          className={styles['image']}
          src={href}
          alt={settings.company === '' ? 'The report logo' : `${settings.company} logo`}
        />
      )}
      {mayChange ? (
        <div className={styles['buttons']}>
          <label className={buttons['secondary']}>
            <Icon name="upload" />
            {href === null ? 'Choose a logo' : 'Replace the logo'}
            <input
              ref={inputRef}
              className={surfaces['file-input']}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              disabled={upload.isPending}
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file !== undefined) {
                  upload.mutate(file);
                }
              }}
            />
          </label>
          {href === null ? null : (
            <button
              className={buttons['ghost']}
              type="button"
              disabled={remove.isPending}
              onClick={() => {
                remove.mutate();
              }}
            >
              <Icon name="trash" />
              {t('report_settings_page.remove_the_logo')}
            </button>
          )}
        </div>
      ) : null}
    </div>
  );
}

function SettingsEditor({ initial }: { readonly initial: ReportSettings }) {
  const [company, setCompany] = useState(initial.company);
  const [cover, setCover] = useState(initial.cover);
  const [footer, setFooter] = useState(initial.footer);
  const [sections, setSections] = useState(() => sectionDefaults(initial.sections));
  const [saved, setSaved] = useState(false);
  const sectionsHint = useId();
  const mutation = useSaveReportSettings();
  const online = useOnline();
  const frame = useEntityForm(
    reportSettingsInputSchema,
    mutation,
    { company, cover, footer, sections },
    () => {
      setSaved(true);
    },
  );
  return (
    <FormFrame
      {...frame}
      disabled={!online}
      onSubmit={() => {
        if (online) {
          frame.onSubmit();
        }
      }}
      submitLabel={t('report_settings_page.save_report_settings')}
    >
      {online ? null : <p role="status">{t('report_settings_page.connect_to_the_internet_to')}</p>}
      {saved ? (
        <p role="status">{t('report_settings_page.report_settings_saved_every_report')}</p>
      ) : null}
      <TextField
        label={t('report_settings_page.company_name')}
        value={company}
        onChange={(next) => {
          setCompany(next);
          setSaved(false);
        }}
        error={frame.errors['company']}
        hint={t('report_settings_page.shown_above_every_report_s')}
      />
      <TextField
        label={t('report_settings_page.cover_line')}
        value={cover}
        onChange={(next) => {
          setCover(next);
          setSaved(false);
        }}
        error={frame.errors['cover']}
        multiline
        hint={t('report_settings_page.a_line_under_the_title')}
      />
      <TextField
        label={t('report_settings_page.footer_line')}
        value={footer}
        onChange={(next) => {
          setFooter(next);
          setSaved(false);
        }}
        error={frame.errors['footer']}
        hint={t('report_settings_page.added_to_the_foot_of')}
      />
      {/* The legend is a short name that leaves some of its rule showing on a
          phone; the qualifier is a line inside. */}
      <fieldset
        className={`${editor['group'] ?? ''} ${editor['choices'] ?? ''}`}
        aria-describedby={sectionsHint}
      >
        <legend className={editor['legend']}>
          {t('report_settings_page.sections_a_report_includes')}
        </legend>
        <p id={sectionsHint} className={fields['hint']}>
          {t('report_settings_page.a_download_can_still_choose')}
        </p>

        {REPORT_SECTIONS.map((section) => (
          <CheckboxField
            key={section}
            label={REPORT_SECTION_LABELS[section]}
            checked={sections[section]}
            onChange={(checked) => {
              setSections((previous) => ({ ...previous, [section]: checked }));
              setSaved(false);
            }}
          />
        ))}
      </fieldset>
    </FormFrame>
  );
}

export function ReportSettingsPage() {
  useDocumentTitle('Report branding');
  const query = useReportSettings();
  const manages = useManages();
  const plan = usePlanFeature('report_branding');
  const mayChange = manages && plan.included;
  return (
    <>
      <PageHeader
        title={t('report_settings_page.report_branding')}
        lead={
          <>
            {t('report_settings_page.what_every_report_carries_of')}
            {manages
              ? ''
              : ' Only the owner, or an admin not limited to one client, can change these.'}
          </>
        }
      />
      {manages ? <PlanNote feature="report_branding" /> : null}
      <QueryState
        query={query}
        what="report settings"
        render={(settings) => (
          <Columns
            first={
              <Section title={t('report_settings_page.words_and_sections')}>
                {mayChange ? (
                  <SettingsEditor key={settings.logoUpdatedAt ?? 'none'} initial={settings} />
                ) : (
                  <dl className={styles['facts']}>
                    <dt>{t('report_settings_page.company')}</dt>
                    <dd>{settings.company === '' ? 'Not set' : settings.company}</dd>
                    <dt>{t('report_settings_page.cover_line')}</dt>
                    <dd>{settings.cover === '' ? 'Not set' : settings.cover}</dd>
                    <dt>{t('report_settings_page.footer_line')}</dt>
                    <dd>{settings.footer === '' ? 'Not set' : settings.footer}</dd>
                    <dt>{t('report_links.sections')}</dt>
                    <dd>
                      {REPORT_SECTIONS.filter(
                        (section) => sectionDefaults(settings.sections)[section],
                      )
                        .map((section) => REPORT_SECTION_LABELS[section])
                        .join(', ')}
                    </dd>
                  </dl>
                )}
              </Section>
            }
            second={
              <Section title={t('report_settings_page.logo')}>
                <Logo settings={settings} mayChange={mayChange} />
              </Section>
            }
          />
        )}
      />
    </>
  );
}
