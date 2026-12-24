// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Link } from 'wouter';
import {
  CABLE_TYPE_LABELS,
  describeCableTest,
  DROP_COLOR_LABELS,
  DROP_STATUS_LABELS,
  TERMINATION_TYPE_LABELS,
} from '../../shared/cable.ts';
import { indexClient } from '../../shared/connections.ts';
import { formatDay } from '../../shared/date-format.ts';
import { PATHWAY_KIND_LABELS } from '../../shared/schemas/pathway.ts';
import { dropStatusMark } from '../../shared/status-marks.ts';
import { useClientTree, useConnections, useDrop, useUpdateDrop } from '../api/hooks.ts';
import { usePlanRunLength } from '../api/plan-floors.ts';
import { Breadcrumb } from '../components/Breadcrumb.tsx';
import { ConfirmDelete } from '../components/ConfirmDelete.tsx';
import { EntityHeader } from '../components/EntityHeader.tsx';
import { DropForm } from '../components/forms/DropForm.tsx';
import { dropFormOptions } from '../components/forms/property-nodes.ts';
import { ReadingForm } from '../components/forms/ReadingForm.tsx';
import { Icon } from '../components/Icon.tsx';
import { lastVerifiedFact } from '../components/last-verified.ts';
import { NodeNotices } from '../components/NodeNotices.tsx';
import { Abreast, PageLayout } from '../components/PageLayout.tsx';
import { ReadingsList } from '../components/ReadingsList.tsx';
import { RecordAside } from '../components/RecordAside.tsx';
import { RecordNav, RecordPart, recordTitle } from '../components/RecordNav.tsx';
import { RecordFiles, RecordHistory } from '../components/RecordParts.tsx';
import { Section } from '../components/Section.tsx';
import { useReportCurrentClient } from '../context/current-client.tsx';
import { useDocumentTitle } from '../hooks/use-document-title.ts';
import { t } from '../i18n/index.ts';
import { nodeHref, pathwaysHref, type RecordSection } from '../navigation.ts';
import { WriteNfcTag } from '../scan/WriteNfcTag.tsx';
import buttons from '../styles/buttons.module.css';
import surfaces from '../styles/surfaces.module.css';
import { QueryState } from './query-state.tsx';

interface DropPageProps {
  readonly id: string;
  /** The part of the page to show; undefined for its overview. */
  readonly section?: RecordSection<'drop'> | undefined;
}

export function DropPage({ id, section }: DropPageProps) {
  const drop = useDrop(id);
  const clientId = drop.data?.path[0]?.id ?? null;
  const propertyId = drop.data?.path[1]?.id ?? null;
  useReportCurrentClient(clientId);
  useDocumentTitle(recordTitle('drop', drop.data?.drop.label, section));
  const tree = useClientTree(clientId);
  const connections = useConnections(clientId);
  const update = useUpdateDrop(id);
  // What the property's plans can say about this run's length; offered only
  // while the run has no length of its own.
  const estimate = usePlanRunLength(propertyId ?? '', drop.data?.drop ?? null);
  const { origins, destinations, portsFor } = dropFormOptions(
    tree.data,
    propertyId,
    connections.data?.connections ?? [],
    drop.data?.drop.id ?? null,
  );
  // The link that travels over this run, in words: "Panel A port 3 ↔ AP Front".
  const carried = connections.data?.connections.find(
    (connection) => connection.dropId === drop.data?.drop.id,
  );
  const carries =
    carried === undefined || tree.data === undefined
      ? ''
      : (() => {
          const index = indexClient(tree.data);
          const endText = (end: typeof carried.a) =>
            `${index.items.get(end.itemId)?.name ?? ''}${end.port === null ? '' : ` port ${String(end.port)}`}`;
          return `${endText(carried.a)} ↔ ${endText(carried.b)}`;
        })();

  return (
    <QueryState
      query={drop}
      what="cable run"
      render={({ drop: data, fromNodeName, toNodeName, path, readings, pathways }) => (
        <>
          <Breadcrumb path={path} />
          <NodeNotices key={data.id} type="drop" id={data.id} path={path} />
          <EntityHeader
            node={{ type: 'drop', id: data.id }}
            kind="Cable run"
            icon="cable"
            name={data.label}
            identifier={data.identifier}
            path={path}
            mark={dropStatusMark(data.status)}
            nav={<RecordNav type="drop" id={data.id} section={section} />}
            summary={
              section === undefined
                ? [
                    { label: 'Cable ID', value: data.cableId },
                    {
                      label: 'Length',
                      value:
                        data.lengthValue === null
                          ? ''
                          : `${String(data.lengthValue)} ${data.lengthUnit}`,
                    },
                    { label: 'Status', value: DROP_STATUS_LABELS[data.status] },
                    {
                      label: 'Color on the map',
                      value: data.color === null ? 'Default (blue)' : DROP_COLOR_LABELS[data.color],
                    },
                    { label: 'Cable', value: CABLE_TYPE_LABELS[data.cableType] },
                    { label: 'Termination', value: TERMINATION_TYPE_LABELS[data.terminationType] },
                    { label: 'Test', value: describeCableTest(data, formatDay), wide: true },
                    {
                      label: 'Carries',
                      value:
                        carries === ''
                          ? data.status === 'active' && data.fromNode?.type === 'item'
                            ? 'No link yet: set a device at the far end, or link over this run from the device it lands on'
                            : ''
                          : carries,
                      wide: true,
                    },
                    {
                      label: 'Comes from',
                      value:
                        fromNodeName === null
                          ? ''
                          : `${fromNodeName}${data.fromNode?.port === null || data.fromNode?.port === undefined ? '' : ` port ${String(data.fromNode.port)}`}`,
                    },
                    { label: 'From location', value: data.fromLocationText, wide: true },
                    {
                      label: 'Goes to',
                      value:
                        toNodeName === null
                          ? ''
                          : `${toNodeName}${data.toNode?.port === null || data.toNode?.port === undefined ? '' : ` port ${String(data.toNode.port)}`}`,
                    },
                    lastVerifiedFact(data),
                  ]
                : undefined
            }
            // A run's facts are a field seat's capture.
            editWrite={{ method: 'PATCH', path: `/api/drops/${data.id}` }}
            editForm={(close) => (
              <DropForm
                drop={data}
                origins={origins}
                destinations={destinations}
                portsFor={portsFor}
                {...(estimate === null || data.lengthValue !== null
                  ? {}
                  : { planLength: estimate })}
                readings={readings}
                mutation={update}
                submitLabel={t('drop_page.save_drop')}
                onSaved={close}
                onCancel={close}
              />
            )}
            more={
              <>
                <WriteNfcTag
                  nodeType="drop"
                  nodeId={data.id}
                  name={data.label}
                  identifier={data.cableId}
                />
                <ConfirmDelete
                  type="drops"
                  id={data.id}
                  name={data.label}
                  afterHref={nodeHref('room', data.roomId)}
                />
              </>
            }
          />
          <RecordPart
            section={section}
            parts={{
              files: () => <RecordFiles type="drop" id={data.id} />,
              history: () => <RecordHistory type="drop" id={data.id} />,
            }}
            overview={
              <PageLayout aside={<RecordAside type="drop" id={id} />}>
                {/* What the plan can say about this run's length. It is
              offered only while the run has none of its own, and never written
              without someone accepting it. */}
                {data.lengthValue !== null || estimate === null ? null : (
                  <div className={surfaces['card']}>
                    <p>
                      {t('drop_page.this_run_s_two_devices')} {String(estimate.length)}{' '}
                      {estimate.unit}
                      {t('drop_page.that_is_the_shortest_the')}
                    </p>
                    <button
                      className={`${buttons['accent'] ?? ''} ${buttons['small'] ?? ''}`}
                      type="button"
                      disabled={update.isPending}
                      onClick={() => {
                        update.mutate({
                          lengthValue: estimate.length,
                          lengthUnit: estimate.unit,
                          lengthFromPlan: true,
                        });
                      }}
                    >
                      {t('drop_form.use')} {String(estimate.length)} {estimate.unit}{' '}
                      {t('drop_page.from_the_plan')}
                    </button>
                  </div>
                )}
                {/* The readings and the pathways side by side on a wide screen (Abreast). */}
                <Abreast>
                  <Section
                    title={t('drop_page.test_readings')}
                    count={readings.length}
                    addLabel={t('reading_form.record_a_reading')}
                    addWrite={{ method: 'POST', path: `/api/drops/${data.id}/readings` }}
                    addForm={(close) => (
                      <ReadingForm
                        dropId={data.id}
                        lengthUnit={data.lengthUnit}
                        onSaved={close}
                        onCancel={close}
                      />
                    )}
                  >
                    <ReadingsList dropId={data.id} readings={readings} />
                  </Section>
                  {/* The pathways as the app's rows, each named with its kind
                  beside it, and the way to the property's pathways page in the
                  heading row, rather than a bare bulleted list. */}
                  <Section
                    title={t('drop_page.pathways')}
                    count={pathways.length}
                    actions={
                      propertyId === null ? undefined : (
                        <Link
                          className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
                          href={pathwaysHref(propertyId)}
                        >
                          <Icon name="layers" />
                          <span>{t('drop_page.pathways_page')}</span>
                        </Link>
                      )
                    }
                  >
                    {pathways.length === 0 ? (
                      <div className={surfaces['empty']}>
                        <Icon name="layers" size="1.5rem" />
                        <p>{t('drop_page.not_in_any_pathway_add')}</p>
                      </div>
                    ) : (
                      <ul
                        className={surfaces['rows']}
                        aria-label={t('drop_page.pathways_this_run_threads')}
                      >
                        {pathways.map((pathway) => (
                          <li key={pathway.id} className={surfaces['row']}>
                            <p className={surfaces['row-name']}>
                              <Icon name="layers" />
                              <span>{pathway.name}</span>
                              <span className={surfaces['pill']}>
                                {PATHWAY_KIND_LABELS[pathway.kind]}
                              </span>
                            </p>
                          </li>
                        ))}
                      </ul>
                    )}
                  </Section>
                </Abreast>
              </PageLayout>
            }
          />
        </>
      )}
    />
  );
}
