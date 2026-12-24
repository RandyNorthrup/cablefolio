// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useMemo, useState } from 'react';
import { buildPanelSchedule, describePanelEnd } from '../../shared/panel-schedule.ts';
import { PANEL_POSITION_MARKS } from '../../shared/status-marks.ts';
import { t } from '../i18n/index.ts';
import surfaces from '../styles/surfaces.module.css';
import { RowText } from './NodeList.tsx';
import styles from './PanelSchedule.module.css';
import { Section } from './Section.tsx';
import { SegmentedControl } from './SegmentedControl.tsx';
import { StatusMark } from './StatusMark.tsx';
import { Toolbar } from './Toolbar.tsx';
import type { Connection } from '../../shared/schemas/connection.ts';
import type { Item } from '../../shared/schemas/item.ts';
import type { ClientTree } from '../../shared/schemas/responses.ts';

// The patch schedule of one panel: a row per numbered position — what run lands
// at the rear, what the front is patched to, the cable, and the tester's
// verdict — with a tested/untested filter and a count. The same rows the report
// and the CSV print, read from the shared builder.

interface PanelScheduleProps {
  readonly panel: Item;
  readonly tree: ClientTree;
  readonly connections: readonly Connection[];
}

type TestedFilter = 'all' | 'tested' | 'untested';

const FILTERS: readonly { readonly value: TestedFilter; readonly label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'tested', label: 'Tested' },
  { value: 'untested', label: 'Untested' },
];

const NONE = '—';

export function PanelSchedule({ panel, tree, connections }: PanelScheduleProps) {
  const [filter, setFilter] = useState<TestedFilter>('all');
  const entry = useMemo(
    () => buildPanelSchedule(tree, connections).find((item) => item.panel.id === panel.id),
    [tree, connections, panel.id],
  );
  if (entry === undefined || entry.rows.length === 0) {
    return null;
  }
  const rows = entry.rows.filter((row) =>
    filter === 'all' ? true : filter === 'tested' ? row.tested : row.rear !== null && !row.tested,
  );
  return (
    <Section title={t('panel_schedule.patch_schedule')} count={entry.rows.length}>
      <Toolbar
        label={`Patch schedule toolbar for ${panel.name}`}
        end={
          <p className={styles['counts']}>
            {entry.testedCount} {t('panel_schedule.tested')} {entry.untestedCount}{' '}
            {t('panel_schedule.untested')}
          </p>
        }
      >
        <SegmentedControl
          label={t('panel_schedule.filter_by_test')}
          value={filter}
          onChange={setFilter}
          options={FILTERS}
        />
      </Toolbar>
      <div className={surfaces['scroll']}>
        <table className={surfaces['table']} aria-label={`Patch schedule for ${panel.name}`}>
          <thead>
            <tr>
              <th>{t('panel_schedule.position')}</th>
              <th>{t('panel_schedule.state')}</th>
              <th>{t('panel_schedule.rear_run')}</th>
              <th>{t('panel_schedule.front_patch')}</th>
              <th>{t('panel_schedule.cable')}</th>
              <th>{t('panel_schedule.tested_2')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={6} className={styles['empty']}>
                  {t('panel_schedule.no_positions_match_this_filter')}
                </td>
              </tr>
            ) : (
              rows.map((row) => (
                <tr key={`${String(row.position)}-${String(row.leg ?? 0)}`}>
                  <td>{row.cassette === '' ? row.label : `${row.cassette} · ${row.label}`}</td>
                  <td>
                    <StatusMark mark={PANEL_POSITION_MARKS[row.state]} />
                  </td>
                  <td>{describePanelEnd(row.rear) || NONE}</td>
                  <td>{describePanelEnd(row.front) || NONE}</td>
                  <td>{row.cableTypeLabel === '' ? NONE : row.cableTypeLabel}</td>
                  <td>{row.test === '' ? NONE : <RowText text={row.test} />}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </Section>
  );
}
