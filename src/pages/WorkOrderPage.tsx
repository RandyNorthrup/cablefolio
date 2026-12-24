// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { Link, useLocation } from 'wouter';
import { formatDay, formatWhen } from '../../shared/date-format.ts';
import { canRemoveChecklist } from '../../shared/roles.ts';
import { ticketDisplayLabel } from '../../shared/schemas/common.ts';
import { signerText, standingSignoff } from '../../shared/schemas/signoff.ts';
import { shownName } from '../../shared/schemas/user.ts';
import {
  WORK_ORDER_LINE_KIND_LABELS,
  WORK_ORDER_STATE_LABELS,
  type WorkOrderLineView,
  workOrderProgress,
} from '../../shared/schemas/work-order.ts';
import { SIGNED_OFF_MARK } from '../../shared/status-marks.ts';
import {
  canVerifyWorkOrderLine,
  remainingUnaddressedLines,
  unaddressedWorkOrderLines,
} from '../../shared/work-orders.ts';
import {
  useCompleteWorkOrder,
  useDeleteWorkOrder,
  useUpdateWorkOrder,
  useWorkOrder,
} from '../api/work-orders.ts';
import { sessionActor, useMayWrite, useSession } from '../auth/session.ts';
import { Breadcrumb } from '../components/Breadcrumb.tsx';
import { DeleteSheet } from '../components/ConfirmDelete.tsx';
import { ConfirmSheet } from '../components/ConfirmSheet.tsx';
import { EntityHeader } from '../components/EntityHeader.tsx';
import fields from '../components/form/fields.module.css';
import { TextField } from '../components/form/fields.tsx';
import { errorsFromApi } from '../components/form/validation.ts';
import { WorkOrderForm } from '../components/forms/WorkOrderForm.tsx';
import { Icon } from '../components/Icon.tsx';
import { PageLayout } from '../components/PageLayout.tsx';
import { Section } from '../components/Section.tsx';
import { SignOff } from '../components/SignOff.tsx';
import { AddWorkOrderLine, WorkOrderLines } from '../components/WorkOrderLines.tsx';
import { useReportCurrentClient } from '../context/current-client.tsx';
import { useDocumentTitle } from '../hooks/use-document-title.ts';
import { t } from '../i18n/index.ts';
import { checklistHref, nodeHref, sectionHref } from '../navigation.ts';
import buttons from '../styles/buttons.module.css';
import confirm from '../styles/confirm.module.css';
import surfaces from '../styles/surfaces.module.css';
import { QueryState } from './query-state.tsx';
import styles from './WorkOrderPage.module.css';

// One work order: its standing in the header (state, day, assignee, progress,
// who made it, when it was completed), its own fields behind Edit, the lines it
// is made of with a picker for more, the material list worked out from them,
// and — while it is not done — Complete, which marks every line done and
// installs the planned devices in one action. Delete sits behind a confirm for
// whoever made it or a manager. The customer signs the order off at the foot of
// the page; a signed order is locked — no Edit, Complete, or Delete, and its
// lines as they stand — until a manager re-opens it.

interface WorkOrderPageProps {
  readonly id: string;
}

export function WorkOrderPage({ id }: WorkOrderPageProps) {
  const detail = useWorkOrder(id);
  const clientId = detail.data?.path[0]?.id ?? null;
  const propertyId = detail.data?.workOrder.propertyId ?? null;
  useReportCurrentClient(clientId);
  useDocumentTitle(detail.data?.workOrder.title);
  const update = useUpdateWorkOrder(id);
  const complete = useCompleteWorkOrder(id);
  const [, navigate] = useLocation();
  const remove = useDeleteWorkOrder(id, () => {
    navigate(propertyId === null ? '/' : sectionHref('property', propertyId, 'work'), {
      replace: true,
    });
  });
  const session = useSession();
  const [confirming, setConfirming] = useState<'delete' | 'complete' | null>(null);
  const [verifiedIds, setVerifiedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [closeReason, setCloseReason] = useState('');
  const actor = sessionActor(session.data);
  // A field seat signs the order off and does nothing else to it.
  const mayWrite = useMayWrite();

  const openComplete = () => {
    setVerifiedIds(new Set());
    setCloseReason('');
    setConfirming('complete');
  };

  return (
    <QueryState
      query={detail}
      what="work order"
      render={({ workOrder, lines, materials, signoffs, path }) => {
        const done = lines.filter((line) => line.done).length;
        const standing = standingSignoff(signoffs);
        const locked = standing !== null;
        const removable =
          !locked &&
          actor !== null &&
          canRemoveChecklist(actor, workOrder.userId) &&
          mayWrite({ method: 'DELETE', path: `/api/work-orders/${workOrder.id}` });
        const completes =
          workOrder.state !== 'done' &&
          !locked &&
          mayWrite({ method: 'POST', path: `/api/work-orders/${workOrder.id}/complete` });
        const planned = lines.filter(
          (line) => line.subject.kind === 'item' && line.subject.status === 'planned',
        ).length;
        const pendingLines = unaddressedWorkOrderLines(lines, workOrder.createdAt);
        const verifiablePending = pendingLines.filter((line) => canVerifyWorkOrderLine(line));
        const remaining = remainingUnaddressedLines(lines, workOrder.createdAt, verifiedIds);
        const needsReason = remaining.length > 0;
        const trimmedReason = closeReason.trim();
        const blockedByGate = needsReason && trimmedReason === '';
        return (
          <>
            <Breadcrumb
              path={[
                ...path,
                { type: 'property', id: workOrder.propertyId, name: workOrder.title },
              ]}
              back={sectionHref('property', workOrder.propertyId, 'work')}
            />
            <EntityHeader
              kind="Work order"
              icon="file-text"
              name={workOrder.title}
              mark={locked ? SIGNED_OFF_MARK : null}
              summary={[
                { label: 'State', value: WORK_ORDER_STATE_LABELS[workOrder.state] },
                {
                  label: 'Scheduled for',
                  value: workOrder.scheduledOn === null ? '' : formatDay(workOrder.scheduledOn),
                },
                { label: 'Assigned to', value: workOrder.assignee },
                {
                  label: t('ticket.ticket_label'),
                  value: ticketDisplayLabel(workOrder.ticketRef, workOrder.ticketUrl),
                  href: workOrder.ticketUrl,
                },
                { label: 'Progress', value: workOrderProgress({ done, total: lines.length }) },
                {
                  label: 'Made by',
                  value: `${shownName(workOrder)} · ${formatWhen(workOrder.createdAt)}`,
                  // A name and a moment read as one phrase, the room of two
                  // facts: in one it wrapped and left "PM" alone on a line.
                  wide: true,
                },
                {
                  label: 'Completed',
                  value: workOrder.completedAt === null ? '' : formatWhen(workOrder.completedAt),
                },
                {
                  label: t('work_order_page.close_note'),
                  value: workOrder.closeReason,
                  wide: true,
                },
                {
                  label: 'Signed off',
                  value:
                    standing === null
                      ? ''
                      : `${signerText(standing)} · ${formatWhen(standing.signedAt)}`,
                  wide: true,
                },
              ]}
              editForm={
                locked
                  ? undefined
                  : (close) => (
                      <WorkOrderForm
                        initial={workOrder}
                        mutation={update}
                        submitLabel={t('work_order_page.save_work_order')}
                        onSaved={close}
                        onCancel={close}
                      />
                    )
              }
              actions={
                completes ? (
                  <button className={buttons['primary']} type="button" onClick={openComplete}>
                    <Icon name="check" />
                    <span>{t('work_order_page.complete')}</span>
                  </button>
                ) : null
              }
              more={
                removable ? (
                  <button
                    className={buttons['danger']}
                    type="button"
                    aria-label={`Delete ${workOrder.title}`}
                    onClick={() => {
                      setConfirming('delete');
                    }}
                  >
                    <Icon name="trash" />
                    <span>{t('confirm_delete.delete')}</span>
                  </button>
                ) : undefined
              }
            />
            <PageLayout
              aside={
                <>
                  {workOrder.notes === '' ? null : (
                    <Section title={t('notes_log.notes_2')}>
                      <p className={styles['notes']}>{workOrder.notes}</p>
                    </Section>
                  )}
                  <Section title={t('sign_off.customer_sign_off')}>
                    <SignOff
                      target={{ kind: 'work_order', id: workOrder.id }}
                      what="work order"
                      signoffs={signoffs}
                      openNote={
                        done === lines.length
                          ? ''
                          : `${String(lines.length - done)} ${lines.length - done === 1 ? 'task is' : 'tasks are'} not done yet; the signature records the order as it stands.`
                      }
                    />
                  </Section>
                </>
              }
            >
              <Section
                title={t('work_order_page.lines')}
                count={lines.length}
                addLabel={locked ? undefined : t('work_order_page.add_task')}
                addWrite={{ method: 'POST', path: `/api/work-orders/${workOrder.id}/lines` }}
                addForm={(close) => (
                  <AddWorkOrderLine
                    workOrderId={workOrder.id}
                    lines={lines}
                    clientId={clientId}
                    propertyId={workOrder.propertyId}
                    onDone={close}
                  />
                )}
              >
                <WorkOrderLines lines={lines} locked={locked} />
              </Section>
              <Section title={t('work_order_page.materials')} count={materials.length}>
                {materials.length === 0 ? (
                  <div className={surfaces['empty']}>
                    <Icon name="layers" size="1.5rem" />
                    <p>{t('work_order_page.nothing_to_bring_yet_list')}</p>
                  </div>
                ) : (
                  <div className={surfaces['scroll']}>
                    <table
                      className={`${surfaces['table'] ?? ''} ${styles['materials'] ?? ''}`}
                      aria-label={t('work_order_page.materials')}
                    >
                      <thead>
                        {/* The count first, beside what it counts, rather than
                          a column's width away across the table. The table
                          scrolls in its own box, as every table does. */}
                        <tr>
                          <th scope="col" className={styles['count']}>
                            {t('drop_batch_form.how_many')}
                          </th>
                          <th scope="col">{t('work_order_page.bring')}</th>
                          <th scope="col">{t('work_order_page.detail')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {materials.map((row) => (
                          <tr key={`${row.label}|${row.detail}`}>
                            <td className={styles['count']}>{row.count}</td>
                            <td>{row.label}</td>
                            <td>{row.detail}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Section>
            </PageLayout>
            {confirming === 'delete' ? (
              <DeleteSheet
                name={workOrder.title}
                remove={remove}
                onClose={() => {
                  setConfirming(null);
                }}
              >
                <p className={confirm['text']}>
                  {t('attachments.this_removes')} <strong>{workOrder.title}</strong>{' '}
                  {t('checklist_page.and_its')} {lines.length} {t('work_order_page.line')}
                  {lines.length === 1 ? '' : 's'}
                  {t('work_order_page.the_devices_runs_and_checklists')}
                </p>
              </DeleteSheet>
            ) : null}
            {confirming === 'complete' ? (
              <ConfirmSheet
                title={`Complete ${workOrder.title}?`}
                groupLabel={`Confirm completing ${workOrder.title}`}
                confirmLabel={complete.isPending ? 'Completing…' : 'Complete'}
                disabled={complete.isPending || blockedByGate}
                error={complete.isError ? errorsFromApi(complete.error)['_form'] : undefined}
                onConfirm={() => {
                  const verifyLineIds = [...verifiedIds];
                  complete.mutate(
                    verifyLineIds.length === 0 && trimmedReason === ''
                      ? undefined
                      : { verifyLineIds, reason: trimmedReason },
                    {
                      onSuccess: () => {
                        setConfirming(null);
                      },
                    },
                  );
                }}
                onClose={() => {
                  setConfirming(null);
                }}
              >
                <p className={confirm['text']}>
                  {t('work_order_page.every_line_is_marked_done')}{' '}
                  {planned === 0
                    ? 'It lists no planned devices, so nothing on the map changes.'
                    : `${String(planned)} planned ${planned === 1 ? 'device' : 'devices'} on it ${planned === 1 ? 'becomes' : 'become'} installed as of today, with a history row each.`}
                </p>
                {pendingLines.length === 0 ? null : (
                  <CloseGateList
                    pending={pendingLines}
                    verifiableCount={verifiablePending.length}
                    verifiedIds={verifiedIds}
                    onToggle={(lineId, checked) => {
                      setVerifiedIds((previous) => {
                        const next = new Set(previous);
                        if (checked) {
                          next.add(lineId);
                        } else {
                          next.delete(lineId);
                        }
                        return next;
                      });
                    }}
                    onVerifyAll={() => {
                      setVerifiedIds(new Set(verifiablePending.map((line) => line.id)));
                    }}
                    onNavigate={() => {
                      setConfirming(null);
                    }}
                  />
                )}
                {needsReason ? (
                  <div className={styles['gate-reason']}>
                    <TextField
                      label={t('work_order_page.reason_for_closing')}
                      value={closeReason}
                      onChange={setCloseReason}
                      hint={t('work_order_page.reason_hint')}
                      multiline
                    />
                  </div>
                ) : null}
              </ConfirmSheet>
            ) : null}
          </>
        );
      }}
    />
  );
}

function lineHref(line: WorkOrderLineView): string {
  return line.kind === 'checklist'
    ? checklistHref(line.subjectId)
    : nodeHref(line.kind, line.subjectId);
}

interface CloseGateListProps {
  readonly pending: readonly WorkOrderLineView[];
  readonly verifiableCount: number;
  readonly verifiedIds: ReadonlySet<string>;
  readonly onToggle: (lineId: string, checked: boolean) => void;
  readonly onVerifyAll: () => void;
  readonly onNavigate: () => void;
}

/** Records touched by the work order that have not been edited or verified yet. */
function CloseGateList({
  pending,
  verifiableCount,
  verifiedIds,
  onToggle,
  onVerifyAll,
  onNavigate,
}: CloseGateListProps) {
  const allChecked = verifiableCount > 0 && verifiedIds.size >= verifiableCount;
  return (
    <div className={styles['gate']}>
      <div className={styles['gate-head']}>
        <p className={confirm['text']}>
          {t('work_order_page.review_records', { count: pending.length })}
        </p>
        {verifiableCount > 1 && !allChecked ? (
          <button
            type="button"
            className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
            onClick={onVerifyAll}
          >
            {t('work_order_page.verify_all')}
          </button>
        ) : null}
      </div>
      <ul className={styles['gate-list']} aria-label={t('work_order_page.records_to_verify')}>
        {pending.map((line) => {
          const verifiable = canVerifyWorkOrderLine(line);
          const progress = line.subject.checklist;
          return (
            <li key={line.id} className={styles['gate-row']}>
              <div className={styles['gate-info']}>
                <span className={styles['gate-kind']}>
                  {WORK_ORDER_LINE_KIND_LABELS[line.kind]}
                </span>
                <Link href={lineHref(line)} onClick={onNavigate}>
                  {line.subject.name}
                </Link>
              </div>
              {verifiable ? (
                <label className={`${fields['checkbox'] ?? ''} ${styles['gate-check'] ?? ''}`}>
                  <input
                    type="checkbox"
                    aria-label={t('work_order_page.verify_named', { name: line.subject.name })}
                    checked={verifiedIds.has(line.id)}
                    onChange={(event) => {
                      onToggle(line.id, event.target.checked);
                    }}
                  />
                  <span aria-hidden="true">{t('work_order_page.verify')}</span>
                </label>
              ) : (
                <span className={styles['gate-meta']}>
                  {progress === undefined
                    ? t('work_order_page.open_checklist')
                    : t('work_order_page.done_of_total', {
                        done: progress.done,
                        total: progress.total,
                      })}
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
