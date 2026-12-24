// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useMemo, useState } from 'react';
import { formatDay } from '../../shared/date-format.ts';
import { localTodayIso } from '../../shared/item-swap.ts';
import {
  bandwidthText,
  buildTelecomAuditCsv,
  type Circuit,
  formatCents,
  summarizeTelecomAudit,
  TELECOM_RENEWAL_WINDOW_DAYS,
  telecomAuditFileName,
} from '../../shared/schemas/circuit.ts';
import { useCircuits, useDeleteCircuit, useUpdateCircuit } from '../api/circuits.ts';
import { useMayWrite } from '../auth/session.ts';
import { t } from '../i18n/index.ts';
import { QueryState } from '../pages/query-state.tsx';
import { saveBlob } from '../save-file.ts';
import buttons from '../styles/buttons.module.css';
import surfaces from '../styles/surfaces.module.css';
import { Facts } from './Facts.tsx';
import { CircuitForm, type CircuitFormValues } from './forms/CircuitForm.tsx';
import { Icon } from './Icon.tsx';
import { RemoveSheet } from './RemoveSheet.tsx';
import { EditRemove } from './RowAction.tsx';
import { Sheet } from './Sheet.tsx';
import styles from './Vlans.module.css';
import { ActionsHeading } from './Vlans.tsx';

// The client's ISP circuits: one row per service, with the bandwidth each way,
// how it hands off, and the contract dates. A gateway's WAN link points at one
// of these, so the provider and the account are recorded once however many
// links land on the service.

/** The row as the form holds it: the speeds are text until they are submitted. */
function formValues(circuit: Circuit): CircuitFormValues {
  return {
    provider: circuit.provider,
    reference: circuit.reference,
    bandwidthDownMbps: circuit.bandwidthDownMbps === null ? '' : String(circuit.bandwidthDownMbps),
    bandwidthUpMbps: circuit.bandwidthUpMbps === null ? '' : String(circuit.bandwidthUpMbps),
    handoff: circuit.handoff,
    aEnd: circuit.aEnd,
    zEnd: circuit.zEnd,
    supportPhone: circuit.supportPhone,
    accountNumber: circuit.accountNumber,
    monthlyCost: formatCents(circuit.monthlyCostCents),
    contractStart: circuit.contractStart,
    contractEnd: circuit.contractEnd,
    notes: circuit.notes,
  };
}

function EditCircuit({
  circuit,
  onClose,
}: {
  readonly circuit: Circuit;
  readonly onClose: () => void;
}) {
  const update = useUpdateCircuit(circuit.id);
  return (
    <Sheet title={`Edit ${circuit.provider}`} onClose={onClose} initialFocus="first-field">
      <CircuitForm
        initial={formValues(circuit)}
        mutation={update}
        submitLabel={t('circuits.save_circuit')}
        onSaved={onClose}
        onCancel={onClose}
      />
    </Sheet>
  );
}

function Row({
  circuit,
  changes,
  onEdit,
  onRemove,
}: {
  readonly circuit: Circuit;
  /** The account may edit and remove it (a field seat may not). */
  readonly changes: boolean;
  readonly onEdit: () => void;
  readonly onRemove: () => void;
}) {
  const speeds = [
    bandwidthText(circuit.bandwidthDownMbps),
    bandwidthText(circuit.bandwidthUpMbps),
  ].filter((part) => part !== '');
  return (
    <tr>
      <td data-label="Provider">{circuit.provider}</td>
      <td data-label="Reference">{circuit.reference}</td>
      <td data-label="Bandwidth">{speeds.join(' / ')}</td>
      <td data-label="Hand-off">{circuit.handoff}</td>
      <td data-label={t('circuits.monthly')} className={styles['amount']}>
        {formatCents(circuit.monthlyCostCents)}
      </td>
      <td data-label="Contract ends">
        {circuit.contractEnd === '' ? '' : formatDay(circuit.contractEnd)}
      </td>
      <td data-label="Support">{circuit.supportPhone}</td>
      {changes ? (
        <td className={styles['action-cell']}>
          <span className={styles['actions']}>
            <EditRemove subject={circuit.provider} onEdit={onEdit} onRemove={onRemove} />
          </span>
        </td>
      ) : null}
    </tr>
  );
}

type TelecomSummary = ReturnType<typeof summarizeTelecomAudit>;

/** "$120.00/mo ($1,440.00/yr) · 2 unpriced": what the circuits cost, and how many do not say. */
function spendText(summary: TelecomSummary): string {
  if (summary.pricedCircuits === 0) {
    return t('wan_editor.not_recorded');
  }
  const cost = {
    monthly: formatCents(summary.totalMonthlyCents),
    annual: formatCents(summary.totalAnnualCents),
  };
  return summary.unpricedCircuits > 0
    ? t('circuits.spend_with_unpriced', { ...cost, count: summary.unpricedCircuits })
    : t('circuits.spend', cost);
}

/** What the contracts need: those expired or up for renewal, else how many run. */
function contractsText(summary: TelecomSummary): string {
  const expired = summary.expiredContracts;
  const renewing = summary.renewingSoon;
  const days = TELECOM_RENEWAL_WINDOW_DAYS;
  if (expired > 0 && renewing > 0) {
    return t('circuits.contracts_expired_and_renewing', { expired, renewing, days });
  }
  if (expired > 0) {
    return t('circuits.contracts_expired', { count: expired });
  }
  if (renewing > 0) {
    return t('circuits.contracts_renewing', { count: renewing, days });
  }
  return summary.missingContractEnd === summary.totalCircuits
    ? t('circuits.no_end_dates')
    : t('circuits.contracts_active', { count: summary.totalCircuits - summary.missingContractEnd });
}

/**
 * The circuits as an audit file, for the section's heading. Nothing is drawn
 * until there is a circuit to put in it.
 */
export function TelecomAuditDownload({
  clientId,
  clientName,
}: {
  readonly clientId: string;
  readonly clientName: string;
}) {
  const circuits = useCircuits(clientId).data?.circuits ?? [];
  if (circuits.length === 0) {
    return null;
  }
  return (
    <button
      className={`${buttons['secondary'] ?? ''} ${buttons['small'] ?? ''}`}
      type="button"
      onClick={() => {
        saveBlob(
          new Blob([buildTelecomAuditCsv(circuits, localTodayIso())], {
            type: 'text/csv;charset=utf-8',
          }),
          telecomAuditFileName(clientName),
        );
      }}
    >
      <Icon name="download" />
      {t('circuits.audit_csv')}
    </button>
  );
}

function TelecomAuditBar({ circuits }: { readonly circuits: readonly Circuit[] }) {
  const today = useMemo(() => localTodayIso(), []);
  const summary = useMemo(() => summarizeTelecomAudit(circuits, today), [circuits, today]);
  const bandwidth =
    summary.totalDownMbps > 0 || summary.totalUpMbps > 0
      ? `${bandwidthText(summary.totalDownMbps) || '0 Mbps'} / ${bandwidthText(summary.totalUpMbps) || '0 Mbps'}`
      : t('wan_editor.not_recorded');
  return (
    <div role="region" aria-label={t('circuits.telecom_audit_summary')}>
      <Facts
        facts={[
          { label: t('circuits.monthly_spend'), value: spendText(summary) },
          { label: t('circuits.total_bandwidth'), value: bandwidth },
          { label: t('circuits.contracts'), value: contractsText(summary) },
        ]}
      />
    </div>
  );
}

export function Circuits({ clientId }: { readonly clientId: string }) {
  const circuits = useCircuits(clientId);
  const remove = useDeleteCircuit();
  const mayWrite = useMayWrite();
  const changes = (circuit: Circuit): boolean =>
    mayWrite({ method: 'PATCH', path: `/api/circuits/${circuit.id}` }) &&
    mayWrite({ method: 'DELETE', path: `/api/circuits/${circuit.id}` });
  const [editing, setEditing] = useState<Circuit | null>(null);
  const [removing, setRemoving] = useState<Circuit | null>(null);
  return (
    <>
      <QueryState
        query={circuits}
        what="circuits"
        render={({ circuits: list }) =>
          list.length === 0 ? (
            <div className={surfaces['empty']}>
              <Icon name="globe" size="1.5rem" />
              <p>{t('circuits.no_circuits_yet_add_one')}</p>
            </div>
          ) : (
            <>
              <TelecomAuditBar circuits={list} />
              <div className={surfaces['scroll']}>
                <table
                  className={`${surfaces['table'] ?? ''} ${surfaces['stack'] ?? ''} ${styles['table'] ?? ''}`}
                  aria-label={t('circuits.circuits')}
                >
                  <thead>
                    <tr>
                      <th scope="col">{t('circuits.provider')}</th>
                      <th scope="col">{t('circuits.reference')}</th>
                      <th scope="col">{t('circuits.bandwidth')}</th>
                      <th scope="col">{t('circuits.hand_off')}</th>
                      <th scope="col">{t('circuits.monthly')}</th>
                      <th scope="col">{t('circuits.contract_ends')}</th>
                      <th scope="col">{t('circuits.support')}</th>
                      <ActionsHeading shown={list.some((row) => changes(row))} />
                    </tr>
                  </thead>
                  <tbody>
                    {list.map((circuit) => (
                      <Row
                        key={circuit.id}
                        circuit={circuit}
                        changes={changes(circuit)}
                        onEdit={() => {
                          setEditing(circuit);
                        }}
                        onRemove={() => {
                          setRemoving(circuit);
                        }}
                      />
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )
        }
      />
      {editing === null ? null : (
        <EditCircuit
          circuit={editing}
          onClose={() => {
            setEditing(null);
          }}
        />
      )}
      {removing === null ? null : (
        <RemoveSheet
          title={`Remove ${removing.provider}?`}
          verb="Remove"
          pendingLabel="Removing…"
          id={removing.id}
          mutation={remove}
          onClose={() => {
            setRemoving(null);
          }}
        >
          <p>
            <strong>{removing.provider}</strong> {t('circuits.is_no_longer_recorded_as')}
          </p>
        </RemoveSheet>
      )}
    </>
  );
}
