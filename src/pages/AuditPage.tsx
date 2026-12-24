// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { lazy, Suspense, useEffect, useState } from 'react';
import { Link } from 'wouter';
import { formatDay, formatWhen } from '../../shared/date-format.ts';
import { nodeSegment } from '../../shared/navigation.ts';
import {
  AUDIT_NODE_TYPES,
  type AuditNode,
  auditTally,
  auditUnderWay,
  type AuditWalk,
  describeTally,
  groupByRoom,
  seenThisVisit,
} from '../../shared/schemas/audit-walk.ts';
import { useFinishAudit, useAuditWalk, useStartAudit, useVerifyNode } from '../api/audit-walk.ts';
import { useProperty } from '../api/hooks.ts';
import { Breadcrumb } from '../components/Breadcrumb.tsx';
import { ConfirmSheet } from '../components/ConfirmSheet.tsx';
import { errorsFromApi } from '../components/form/validation.ts';
import { Icon } from '../components/Icon.tsx';
import { NODE_KINDS } from '../components/node-kinds.ts';
import { PageHeader } from '../components/PageHeader.tsx';
import { Section } from '../components/Section.tsx';
import { StatusMessage } from '../components/StatusMessage.tsx';
import { useReportCurrentClient } from '../context/current-client.tsx';
import { useDocumentTitle } from '../hooks/use-document-title.ts';
import { t } from '../i18n/index.ts';
import { nodeHref } from '../navigation.ts';
import { deliverScanToAudit, listenForAuditScans } from '../scan/audit-hook.ts';
import { nodePathFromScan } from '../scan/node-url.ts';
import buttons from '../styles/buttons.module.css';
import surfaces from '../styles/surfaces.module.css';
import styles from './AuditPage.module.css';
import { QueryState } from './query-state.tsx';

// The audit walk of a property. A technician on a service visit starts an
// audit, then walks the site: each label scanned with the camera, each NFC tag
// tapped (a reader hands its path to the same door, see scan/audit-hook.ts), or
// each row checked stamps that room, rack, device, or run as seen. What has not
// been seen yet this visit is listed room by room, and shrinks as the walk goes
// on; finishing says how many were seen and how many were not. Every step is
// queued on the device with no signal and shown at once, because the place that
// most needs auditing is the basement.

const ScanSheet = lazy(async () => {
  const module = await import('../scan/ScanSheet.tsx');
  return { default: module.ScanSheet };
});

/** The node a scanned path names, among the walk's nodes; undefined when it is not one. */
function nodeOfPath(nodes: readonly AuditNode[], path: string): AuditNode | undefined {
  const [, segment, id] = path.split('/');
  const type = AUDIT_NODE_TYPES.find((kind) => nodeSegment(kind) === segment);
  return type === undefined
    ? undefined
    : nodes.find((node) => node.type === type && node.id === id);
}

/** "Last verified 3 Mar 2026 by Nora", or that it never has been. */
function lastSeen(node: AuditNode): string {
  if (node.verifiedAt === null) {
    return 'Never verified';
  }
  const by = node.verifiedBy === '' ? '' : ` by ${node.verifiedBy}`;
  return `Last verified ${formatDay(node.verifiedAt)}${by}`;
}

interface WalkProps {
  readonly propertyId: string;
  readonly audit: AuditWalk;
  readonly nodes: readonly AuditNode[];
}

/** The rooms still holding something not seen this visit, each node with its check. */
function NotSeen({ propertyId, audit, nodes }: WalkProps) {
  const verify = useVerifyNode(propertyId);
  const waiting = nodes.filter((node) => !seenThisVisit(node, audit));
  if (waiting.length === 0) {
    return (
      <div className={surfaces['empty']}>
        <Icon name="check" size="1.5rem" />
        <p>{t('audit_page.everything_has_been_seen_this')}</p>
      </div>
    );
  }
  return (
    <div className={styles['rooms']}>
      {groupByRoom(waiting).map((group) => (
        <section key={group.roomId} className={styles['room']} aria-label={group.roomName}>
          <h3 className={styles['room-name']}>{group.roomName}</h3>
          <ul className={styles['nodes']}>
            {group.nodes.map((node) => (
              <li key={node.id} className={styles['node']}>
                <Link className={styles['name']} href={nodeHref(node.type, node.id)}>
                  <Icon name={NODE_KINDS[node.type].icon} size="1rem" />
                  <span>{node.name}</span>
                </Link>
                <span className={styles['last']}>
                  {NODE_KINDS[node.type].label} · {lastSeen(node)}
                </span>
                <button
                  className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''} ${styles['tick'] ?? ''}`}
                  type="button"
                  aria-label={`Seen: ${node.name}`}
                  disabled={verify.isPending}
                  onClick={() => {
                    verify.mutate(node);
                  }}
                >
                  <Icon name="check" />
                  <span>{t('audit_page.seen')}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** What has been seen this visit, newest stamp first: a plain list, nothing to do there. */
function SeenList({ audit, nodes }: Omit<WalkProps, 'propertyId'>) {
  const seen = nodes
    .filter((node) => seenThisVisit(node, audit))
    .toSorted((a, b) => (b.verifiedAt ?? '').localeCompare(a.verifiedAt ?? ''));
  return seen.length === 0 ? (
    <p className={styles['hint']}>{t('audit_page.nothing_yet_scan_a_label')}</p>
  ) : (
    <ul className={styles['seen']} aria-label={t('audit_page.seen_this_visit')}>
      {seen.map((node) => (
        <li key={node.id}>
          <Icon name="check" size="1rem" />
          <span>
            {node.name} <span className={styles['last']}>({node.roomName})</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

/** The camera, with what it found said in words: seen, or not one of this property's. */
function useScanStamp(propertyId: string, nodes: readonly AuditNode[]) {
  const { mutate } = useVerifyNode(propertyId);
  const [said, setSaid] = useState('');
  useEffect(
    () =>
      listenForAuditScans((path) => {
        const node = nodeOfPath(nodes, path);
        if (node === undefined) {
          return false;
        }
        mutate(node);
        setSaid(`Seen: ${node.name}`);
        return true;
      }),
    [nodes, mutate],
  );
  return { said, setSaid };
}

function Walk({ propertyId, audit, nodes }: WalkProps) {
  const start = useStartAudit(propertyId);
  const finish = useFinishAudit(propertyId);
  const [scanning, setScanning] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [finished, setFinished] = useState('');
  const { said, setSaid } = useScanStamp(propertyId, nodes);
  const underWay = auditUnderWay(audit);
  const tally = auditTally(nodes, audit);
  return (
    <>
      <Section
        title={t('audit_page.this_visit')}
        actions={
          underWay ? (
            <>
              <button
                className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
                type="button"
                onClick={() => {
                  setFinishing(true);
                }}
              >
                <Icon name="check" />
                <span>{t('audit_page.finish_audit')}</span>
              </button>
              <button
                className={`${buttons['primary'] ?? ''} ${buttons['small'] ?? ''}`}
                type="button"
                onClick={() => {
                  setScanning(true);
                }}
              >
                <Icon name="camera" />
                <span>{t('audit_page.scan_a_label')}</span>
              </button>
            </>
          ) : (
            <button
              className={`${buttons['primary'] ?? ''} ${buttons['small'] ?? ''}`}
              type="button"
              disabled={start.isPending}
              onClick={() => {
                setFinished('');
                start.mutate();
              }}
            >
              <Icon name="eye" />
              <span>{start.isPending ? 'Starting…' : 'Start audit'}</span>
            </button>
          )
        }
      >
        {underWay ? (
          <>
            <p className={styles['tally']}>
              <strong>{tally.seen}</strong> {t('completeness.of')} {nodes.length}{' '}
              {t('audit_page.seen_this_visit_2')}
            </p>
            <p className={surfaces['facts']}>
              {t('audit_page.audit_under_way_since')} {formatWhen(audit.startedAt ?? '')}
              {audit.startedBy === '' ? '' : `, started by ${audit.startedBy}`}.
            </p>
          </>
        ) : (
          <p className={styles['tally']}>
            {audit.finishedAt === null
              ? 'This property has never been audited.'
              : `Last audit finished ${formatWhen(audit.finishedAt)}.`}
          </p>
        )}
        {start.isError ? (
          <p className={styles['error']} role="alert">
            {errorsFromApi(start.error)['_form']}
          </p>
        ) : null}
        {said === '' ? null : <StatusMessage>{said}</StatusMessage>}
        {finished === '' ? null : <StatusMessage>{finished}</StatusMessage>}
      </Section>
      {underWay ? (
        <>
          <Section title={t('audit_page.not_yet_seen_this_visit')} count={tally.notSeen}>
            <NotSeen propertyId={propertyId} audit={audit} nodes={nodes} />
          </Section>
          <Section title={t('audit_page.seen_this_visit')} count={tally.seen}>
            <SeenList audit={audit} nodes={nodes} />
          </Section>
        </>
      ) : null}
      {scanning ? (
        <Suspense fallback={<StatusMessage>{t('fields.loading_the_camera')}</StatusMessage>}>
          <ScanSheet
            title={t('audit_page.scan_a_label')}
            label={t('item_links.label')}
            onUse={(value) => {
              setScanning(false);
              const path = nodePathFromScan(value, window.location.origin);
              if (path === null) {
                setSaid('That code is not one of this app’s labels.');
              } else if (!deliverScanToAudit(path)) {
                setSaid('That label is not a room, rack, device, or run of this property.');
              }
            }}
            onClose={() => {
              setScanning(false);
            }}
          />
        </Suspense>
      ) : null}
      {finishing ? (
        <ConfirmSheet
          title={t('audit_page.finish_the_audit')}
          confirmLabel={finish.isPending ? 'Finishing…' : 'Finish audit'}
          confirmClassName={buttons['primary']}
          disabled={finish.isPending}
          error={finish.isError ? errorsFromApi(finish.error)['_form'] : undefined}
          onConfirm={() => {
            finish.mutate(undefined, {
              onSuccess: () => {
                setFinishing(false);
                setFinished(`Audit finished: ${describeTally(tally)}.`);
              },
            });
          }}
          onClose={() => {
            setFinishing(false);
          }}
        >
          <p>
            {describeTally(tally)} {t('audit_page.this_visit_what_was_not')}
          </p>
        </ConfirmSheet>
      ) : null}
    </>
  );
}

export function AuditPage({ id }: { readonly id: string }) {
  const property = useProperty(id);
  const walk = useAuditWalk(id);
  useReportCurrentClient(property.data?.property.clientId ?? null);
  useDocumentTitle(
    property.data === undefined ? undefined : `Audit · ${property.data.property.name}`,
  );
  return (
    <QueryState
      query={property}
      what="property"
      render={({ path }) => (
        <>
          <Breadcrumb
            path={[...path, { type: 'property', id, name: t('audit_page.audit_walk') }]}
          />
          <PageHeader
            title={t('audit_page.audit_walk')}
            lead={t('audit_page.walk_the_site_and_mark')}
          />
          <QueryState
            query={walk}
            what="audit"
            render={(data) => <Walk propertyId={id} audit={data.audit} nodes={data.nodes} />}
          />
        </>
      )}
    />
  );
}
