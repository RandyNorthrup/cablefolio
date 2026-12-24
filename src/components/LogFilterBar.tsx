// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { hasLogFilters, type LogFilters } from '../../shared/log-filters.ts';
import { t } from '../i18n/index.ts';
import buttons from '../styles/buttons.module.css';
import { Icon } from './Icon.tsx';
import { Toolbar, TOOLBAR_INPUT_CLASS, ToolbarField, ToolbarSelect } from './Toolbar.tsx';
import type { ReactNode } from 'react';

// The filter bar shared by the change history and the audit log: a date range,
// an action, a resource type (history only), and a user, each clearable on its
// own, plus a "Clear filters" for all of them. It only reports changes; the
// view sends them to the API, which treats every field blank as the unfiltered
// request it always answered. It is the shared toolbar: one row of compact
// labeled controls.

export interface FilterOption {
  readonly value: string;
  readonly label: string;
}

interface LogFilterBarProps {
  readonly filters: LogFilters;
  readonly onChange: (filters: LogFilters) => void;
  /** The actions to offer, most specific to the log ("edited", "signed in"). */
  readonly actions: readonly FilterOption[];
  /** Resource types to offer; omitted for the audit log, which has none. */
  readonly nodeTypes?: readonly FilterOption[];
  /** A ready-made view after the filters, on the same row (the audit log's exposure report, T2). */
  readonly presets?: ReactNode;
}

export function LogFilterBar({
  filters,
  onChange,
  actions,
  nodeTypes,
  presets,
}: LogFilterBarProps) {
  const set = (field: keyof LogFilters) => (value: string) => {
    onChange({ ...filters, [field]: value });
  };
  return (
    <Toolbar
      label={t('log_filter_bar.filter_the_log')}
      aligned
      end={
        hasLogFilters(filters) ? (
          <button
            className={`${buttons['ghost'] ?? ''} ${buttons['small'] ?? ''}`}
            type="button"
            onClick={() => {
              onChange({ from: '', to: '', action: '', nodeType: '', user: '' });
            }}
          >
            <Icon name="x" size="0.9rem" />
            <span>{t('log_filter_bar.clear_filters')}</span>
          </button>
        ) : undefined
      }
    >
      <ToolbarField label={t('log_filter_bar.from')}>
        <input
          className={TOOLBAR_INPUT_CLASS}
          type="date"
          value={filters.from}
          onChange={(event) => {
            set('from')(event.target.value);
          }}
        />
      </ToolbarField>
      <ToolbarField label={t('log_filter_bar.to')}>
        <input
          className={TOOLBAR_INPUT_CLASS}
          type="date"
          value={filters.to}
          onChange={(event) => {
            set('to')(event.target.value);
          }}
        />
      </ToolbarField>
      <ToolbarSelect
        label={t('item_power.action')}
        value={filters.action}
        onChange={(value) => {
          set('action')(value);
        }}
      >
        <option value="">{t('log_filter_bar.any_action')}</option>
        {actions.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </ToolbarSelect>
      {nodeTypes === undefined ? null : (
        <ToolbarSelect
          label={t('log_filter_bar.resource')}
          value={filters.nodeType}
          onChange={(value) => {
            set('nodeType')(value);
          }}
        >
          <option value="">{t('log_filter_bar.any_type')}</option>
          {nodeTypes.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </ToolbarSelect>
      )}
      <ToolbarField label={t('log_filter_bar.user')}>
        <input
          className={TOOLBAR_INPUT_CLASS}
          type="search"
          placeholder={t('log_filter_bar.username')}
          value={filters.user}
          onChange={(event) => {
            set('user')(event.target.value);
          }}
        />
      </ToolbarField>
      {presets}
    </Toolbar>
  );
}
