// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useMemo, useState } from 'react';
import { pathwayFill, pathwayFillText, pathwayOverCapacity } from '../../shared/pathways.ts';
import { PATHWAY_KIND_LABELS, type PathwayView } from '../../shared/schemas/pathway.ts';
import { walkRooms } from '../../shared/tree.ts';
import {
  useClientTree,
  useCreatePathway,
  useDeletePathway,
  usePathways,
  useProperty,
  useRemoveRunFromPathway,
  useAddRunToPathway,
  useUpdatePathway,
} from '../api/hooks.ts';
import { useMayWrite } from '../auth/session.ts';
import { Breadcrumb } from '../components/Breadcrumb.tsx';
import { PathwayForm } from '../components/forms/PathwayForm.tsx';
import { findProperty } from '../components/forms/property-nodes.ts';
import { Icon } from '../components/Icon.tsx';
import { PageHeader } from '../components/PageHeader.tsx';
import { RemoveSheet } from '../components/RemoveSheet.tsx';
import { RowAction } from '../components/RowAction.tsx';
import { Section } from '../components/Section.tsx';
import { Sheet } from '../components/Sheet.tsx';
import { Toolbar, ToolbarSelect } from '../components/Toolbar.tsx';
import { useReportCurrentClient } from '../context/current-client.tsx';
import { useDocumentTitle } from '../hooks/use-document-title.ts';
import { t } from '../i18n/index.ts';
import buttons from '../styles/buttons.module.css';
import surfaces from '../styles/surfaces.module.css';
import styles from './PathwaysPage.module.css';
import { QueryState } from './query-state.tsx';
import type { ClientTree } from '../../shared/schemas/responses.ts';

// The pathways of one property: conduits, trays, and the rest, each with the
// runs threaded through it and its fill against its capacity. A run is added
// from the property's own runs; a pathway over its capacity is flagged here and
// raised on the dashboard's attention list.

interface RunOption {
  readonly id: string;
  readonly cableId: string;
  readonly label: string;
}

const PERCENT = 100;

/** Every run in a property, for the run picker; cable-ID order. */
function runsInProperty(tree: ClientTree | undefined, propertyId: string): RunOption[] {
  const property = tree === undefined ? undefined : findProperty(tree, propertyId);
  if (property === undefined) {
    return [];
  }
  const runs: RunOption[] = [];
  walkRooms(property.rooms, property.property.id, (room) => {
    for (const drop of room.drops) {
      runs.push({ id: drop.id, cableId: drop.cableId, label: drop.label });
    }
  });
  return runs.toSorted((a, b) => a.cableId.localeCompare(b.cableId));
}

/** "CBL-0001 · D-07": how a run reads in the picker and the member list. */
function runText(run: { cableId: string; label: string }): string {
  return run.cableId === '' ? run.label : `${run.cableId} · ${run.label}`;
}

/** What a pathway's list of runs is folded under. */
function countText(count: number): string {
  return `${String(count)} cable ${count === 1 ? 'run' : 'runs'}`;
}

function PathwayRow({
  pathway,
  runs,
}: {
  readonly pathway: PathwayView;
  readonly runs: readonly RunOption[];
}) {
  const [editing, setEditing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [pick, setPick] = useState('');
  // Empty, its runs are in the open; the first one added does not fold them away.
  const [unfolded, setUnfolded] = useState(pathway.runs.length === 0);
  const update = useUpdatePathway(pathway.id);
  const remove = useDeletePathway();
  const addRun = useAddRunToPathway(pathway.id);
  const removeRun = useRemoveRunFromPathway(pathway.id);
  // A field seat reads what runs through a pathway and changes none of it.
  const mayWrite = useMayWrite();
  const path = `/api/pathways/${pathway.id}`;
  const changes = mayWrite({ method: 'PATCH', path }) && mayWrite({ method: 'DELETE', path });
  const threads =
    mayWrite({ method: 'POST', path: `${path}/runs` }) &&
    mayWrite({ method: 'DELETE', path: `${path}/runs/:id` });
  const fill = pathwayFill(pathway);
  const over = pathwayOverCapacity(pathway);
  const inIt = new Set(pathway.runs.map((run) => run.dropId));
  const available = runs.filter((run) => !inIt.has(run.id));
  const percent =
    pathway.capacity > 0
      ? Math.min(PERCENT, Math.round((fill / pathway.capacity) * PERCENT))
      : fill > 0
        ? PERCENT
        : 0;
  const adder =
    available.length === 0 || !threads ? null : (
      <Toolbar label={`Add a run to ${pathway.name}`} className={styles['add-run']}>
        <ToolbarSelect
          label={t('pathways_page.add_a_run')}
          value={pick}
          onChange={(value) => {
            setPick(value);
          }}
        >
          <option value="">{t('pathways_page.choose_a_run')}</option>
          {available.map((run) => (
            <option key={run.id} value={run.id}>
              {runText(run)}
            </option>
          ))}
        </ToolbarSelect>
        <button
          type="button"
          className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
          disabled={pick === '' || addRun.isPending}
          onClick={() => {
            addRun.mutate(pick);
            setPick('');
          }}
        >
          <Icon name="plus" />
          <span>{t('credentials.add')}</span>
        </button>
      </Toolbar>
    );
  return (
    <li className={surfaces['row']}>
      <div className={`${surfaces['row-text'] ?? ''} ${surfaces['row-lines'] ?? ''}`}>
        <p className={surfaces['row-name']}>
          {pathway.name}
          <span className={surfaces['pill']}>{PATHWAY_KIND_LABELS[pathway.kind]}</span>
        </p>
        <div className={styles['fill']}>
          <div className={styles['meter']} aria-hidden="true">
            <div
              className={styles['meter-fill']}
              data-over={over ? 'true' : 'false'}
              style={{ width: `${String(percent)}%` }}
            />
          </div>
          <p className={surfaces['facts']}>
            {pathwayFillText(pathway)}
            {pathway.tradeSize === '' ? '' : ` · ${pathway.tradeSize}`}
            {over ? (
              <span className={styles['over']}> {t('pathways_page.over_capacity')}</span>
            ) : null}
          </p>
        </div>
        {pathway.notes === '' ? null : <p className={surfaces['facts']}>{pathway.notes}</p>}
        {pathway.runs.length === 0 ? (
          // Nothing to fold away: what an empty pathway needs is its first run.
          <>
            <p className={surfaces['facts']}>{t('pathways_page.no_runs_in_this_pathway')}</p>
            {adder}
          </>
        ) : (
          <details
            open={unfolded}
            onToggle={(event) => {
              setUnfolded(event.currentTarget.open);
            }}
          >
            <summary>{countText(pathway.runs.length)}</summary>
            <ul className={styles['runs']} aria-label={`Runs in ${pathway.name}`}>
              {pathway.runs.map((run) => (
                <li key={run.dropId}>
                  <span>{runText(run)}</span>
                  {threads ? (
                    <RowAction
                      kind="remove"
                      label={`Take ${runText(run)} out of ${pathway.name}`}
                      onClick={() => {
                        removeRun.mutate(run.dropId);
                      }}
                    />
                  ) : null}
                </li>
              ))}
            </ul>
            {adder}
          </details>
        )}
      </div>
      {changes ? (
        <div className={surfaces['row-actions']}>
          <RowAction
            kind="edit"
            label={`Edit ${pathway.name}`}
            onClick={() => {
              setEditing(true);
            }}
          />
          <RowAction
            kind="remove"
            label={`Remove ${pathway.name}`}
            onClick={() => {
              setRemoving(true);
            }}
          />
        </div>
      ) : null}
      {editing ? (
        <Sheet
          title={`Edit ${pathway.name}`}
          onClose={() => {
            setEditing(false);
          }}
          initialFocus="first-field"
        >
          <PathwayForm
            initial={{
              name: pathway.name,
              kind: pathway.kind,
              capacity: pathway.capacity,
              tradeSize: pathway.tradeSize,
              notes: pathway.notes,
            }}
            mutation={update}
            submitLabel={t('pathways_page.save_pathway')}
            onSaved={() => {
              setEditing(false);
            }}
            onCancel={() => {
              setEditing(false);
            }}
          />
        </Sheet>
      ) : null}
      {removing ? (
        <RemoveSheet
          title={`Remove ${pathway.name}?`}
          verb="Remove"
          pendingLabel="Removing…"
          id={pathway.id}
          mutation={remove}
          onClose={() => {
            setRemoving(false);
          }}
        >
          <p>
            {t('pathways_page.this_removes_the_pathway')} <strong>{pathway.name}</strong>
            {t('pathways_page.the_runs_it_held_stay')}
          </p>
        </RemoveSheet>
      ) : null}
    </li>
  );
}

function PathwayList({
  pathways,
  runs,
}: {
  readonly pathways: readonly PathwayView[];
  readonly runs: readonly RunOption[];
}) {
  if (pathways.length === 0) {
    return (
      <div className={surfaces['empty']}>
        <Icon name="layers" size="1.5rem" />
        <p>{t('pathways_page.no_pathways_yet_add_a')}</p>
      </div>
    );
  }
  return (
    <ul className={surfaces['rows']} aria-label={t('drop_page.pathways')}>
      {pathways.map((pathway) => (
        <PathwayRow key={pathway.id} pathway={pathway} runs={runs} />
      ))}
    </ul>
  );
}

export function PathwaysPage({ id }: { readonly id: string }) {
  const property = useProperty(id);
  const clientId = property.data?.path[0]?.id ?? null;
  useReportCurrentClient(clientId);
  useDocumentTitle(
    property.data === undefined ? undefined : `${property.data.property.name} pathways`,
  );
  const tree = useClientTree(clientId);
  const pathways = usePathways(id);
  const create = useCreatePathway(id);
  const runs = useMemo(() => runsInProperty(tree.data, id), [tree.data, id]);
  return (
    <QueryState
      query={property}
      what="property"
      render={({ property: data, path }) => (
        <>
          <Breadcrumb path={[...path, { type: 'property', id, name: 'Pathways' }]} />
          <PageHeader
            title={
              <>
                {t('pathways_page.pathways_for')} {data.name}
              </>
            }
            lead={t('pathways_page.conduits_trays_j_hooks_and')}
          />
          <Section
            title={t('drop_page.pathways')}
            count={pathways.data?.pathways.length}
            addLabel={t('pathways_page.add_pathway')}
            addForm={(close) => (
              <PathwayForm
                mutation={create}
                submitLabel={t('pathways_page.add_pathway')}
                onSaved={close}
                onCancel={close}
              />
            )}
          >
            <QueryState
              query={pathways}
              what="pathways"
              render={(loaded) => <PathwayList pathways={loaded.pathways} runs={runs} />}
            />
          </Section>
        </>
      )}
    />
  );
}
