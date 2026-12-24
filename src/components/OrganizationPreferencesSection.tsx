// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import {
  APP_LOCALES,
  type AppLocale,
  COMMON_CURRENCIES,
  DEFAULT_CURRENCY,
  DEFAULT_LOCALE,
  LOCALE_LABELS,
} from '../../shared/i18n/index.ts';
import { organizationPreferencesSchema } from '../../shared/schemas/organization.ts';
import { useOrganization, useOrganizationPreferences } from '../api/identity.ts';
import { useT } from '../i18n/index.ts';
import surfaces from '../styles/surfaces.module.css';
import { FormActions, SelectField, type SelectOption } from './form/fields.tsx';
import { errorsFromApi, type FieldErrors, validate } from './form/validation.ts';
import { Section } from './Section.tsx';

const LOCALE_OPTIONS: readonly SelectOption[] = APP_LOCALES.map((code) => ({
  value: code,
  label: LOCALE_LABELS[code],
}));

function currencyOptions(current: string): readonly SelectOption[] {
  const seen = new Set<string>(COMMON_CURRENCIES);
  const codes = seen.has(current) ? [...COMMON_CURRENCIES] : [current, ...COMMON_CURRENCIES];
  return codes.map((code) => ({ value: code, label: code }));
}

function PreferencesForm({
  initialLocale,
  initialCurrency,
}: {
  readonly initialLocale: AppLocale;
  readonly initialCurrency: string;
}) {
  const t = useT();
  const [locale, setLocale] = useState<string>(initialLocale);
  const [currency, setCurrency] = useState<string>(initialCurrency);
  const [errors, setErrors] = useState<FieldErrors>({});
  const save = useOrganizationPreferences();
  const dirty = locale !== initialLocale || currency !== initialCurrency;

  return (
    <form
      aria-label={t('preferences.heading')}
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        const parsed = validate(organizationPreferencesSchema, { locale, currency });
        if (!parsed.ok) {
          setErrors(parsed.errors);
          return;
        }
        setErrors({});
        save.mutate(parsed.value, {
          onError: (error) => {
            setErrors(errorsFromApi(error));
          },
        });
      }}
    >
      <SelectField
        label={t('preferences.locale_label')}
        value={locale}
        onChange={setLocale}
        options={LOCALE_OPTIONS}
        error={errors['locale']}
      />
      <SelectField
        label={t('preferences.currency_label')}
        value={currency}
        onChange={setCurrency}
        options={currencyOptions(initialCurrency)}
        error={errors['currency']}
      />
      {dirty || save.isPending || errors['_form'] !== undefined ? (
        <FormActions
          submitLabel={save.isPending ? t('preferences.saving') : t('preferences.save')}
          pending={save.isPending}
          error={errors['_form']}
        />
      ) : null}
    </form>
  );
}

/** Manager-only default locale and currency settings on Settings, Organization. */
export function OrganizationPreferencesSection() {
  const t = useT();
  const organization = useOrganization();
  const current = organization.data?.organization;
  if (current === undefined) {
    return null;
  }
  const initialLocale = current.locale ?? DEFAULT_LOCALE;
  const initialCurrency = current.currency ?? DEFAULT_CURRENCY;
  return (
    <Section title={t('preferences.heading')}>
      <p className={surfaces['lead']}>{t('preferences.intro')}</p>
      <PreferencesForm
        key={`${initialLocale}:${initialCurrency}`}
        initialLocale={initialLocale}
        initialCurrency={initialCurrency}
      />
    </Section>
  );
}
