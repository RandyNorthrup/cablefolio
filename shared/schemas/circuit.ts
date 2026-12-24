// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import {
  CENTS_PER_UNIT,
  CIRCUIT_BANDWIDTH_MAX_MBPS,
  CIRCUIT_END_MAX_LENGTH,
  CIRCUIT_HANDOFFS,
  CIRCUIT_NOTES_MAX_LENGTH,
  CIRCUIT_PROVIDER_MAX_LENGTH,
  CIRCUIT_REFERENCE_MAX_LENGTH,
  CURRENCY_DECIMALS,
  MBPS_PER_GBPS,
  SHORT_TEXT_MAX_LENGTH,
} from '../constants.ts';
import { csvFile } from '../csv.ts';
import { commonRecord } from '../i18n/index.ts';
import { dateSchema, idSchema, sortOrderSchema, timestampSchema } from './common.ts';

// An ISP circuit as a record of the client: the provider, their reference for
// it, the bandwidth each way, how it hands off, where each end lands, the
// support line, the account, and the contract dates. A gateway's WAN link
// points at one by id and keeps its own address fields, because the address is
// the link's and the service is the circuit's. The contract end feeds the same
// "expiring records" lists a domain or a license does.

const shortText = z.string().check(z.trim(), z.maxLength(SHORT_TEXT_MAX_LENGTH));
const notes = z.string().check(z.trim(), z.maxLength(CIRCUIT_NOTES_MAX_LENGTH));
const end = z.string().check(z.trim(), z.maxLength(CIRCUIT_END_MAX_LENGTH));

/** Bandwidth in Mbps, or null while nobody has recorded it. */
const bandwidthSchema = z.nullable(
  z.number().check(z.nonnegative(), z.lte(CIRCUIT_BANDWIDTH_MAX_MBPS)),
);

/** A contract date as an ISO day, or blank: not every service has one. */
const contractDateSchema = z.union([dateSchema, z.literal('')]);

/** Monthly recurring cost in whole non-negative cents, or null when unrecorded. */
const monthlyCostSchema = z._default(z.nullable(z.int().check(z.nonnegative())), null);

export const circuitHandoffSchema = z.enum(['', ...CIRCUIT_HANDOFFS]);

export const circuitSchema = z.object({
  id: idSchema,
  clientId: idSchema,
  provider: z.string(),
  reference: z.string(),
  bandwidthDownMbps: bandwidthSchema,
  bandwidthUpMbps: bandwidthSchema,
  handoff: circuitHandoffSchema,
  aEnd: z.string(),
  zEnd: z.string(),
  supportPhone: z.string(),
  accountNumber: z.string(),
  monthlyCostCents: monthlyCostSchema,
  contractStart: z.string(),
  contractEnd: z.string(),
  notes: z.string(),
  sortOrder: sortOrderSchema,
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
});
export type Circuit = z.infer<typeof circuitSchema>;

const circuitFields = {
  provider: z
    .string()
    .check(z.trim(), z.minLength(1, 'Required'), z.maxLength(CIRCUIT_PROVIDER_MAX_LENGTH)),
  reference: z.string().check(z.trim(), z.maxLength(CIRCUIT_REFERENCE_MAX_LENGTH)),
  bandwidthDownMbps: bandwidthSchema,
  bandwidthUpMbps: bandwidthSchema,
  handoff: circuitHandoffSchema,
  aEnd: end,
  zEnd: end,
  supportPhone: shortText,
  accountNumber: shortText,
  monthlyCostCents: monthlyCostSchema,
  contractStart: contractDateSchema,
  contractEnd: contractDateSchema,
  notes,
};

export const circuitInputSchema = z.object(circuitFields);
export type CircuitInput = z.infer<typeof circuitInputSchema>;

export const circuitPatchSchema = z.partial(z.object(circuitFields));
export type CircuitPatch = z.infer<typeof circuitPatchSchema>;

export const circuitEnvelopeSchema = z.object({ circuit: circuitSchema });

export const circuitListSchema = z.object({
  /** The client's circuits, by provider. */
  circuits: z.array(circuitSchema),
});

/** Field key → the label its form shows; the history names edits by these. */
export const CIRCUIT_FIELD_LABELS: Readonly<Record<keyof CircuitInput, string>> = commonRecord({
  provider: 'label.circuit_field.provider',
  reference: 'label.circuit_field.reference',
  bandwidthDownMbps: 'label.circuit_field.bandwidthdownmbps',
  bandwidthUpMbps: 'label.circuit_field.bandwidthupmbps',
  handoff: 'label.circuit_field.handoff',
  aEnd: 'label.circuit_field.aend',
  zEnd: 'label.circuit_field.zend',
  supportPhone: 'label.circuit_field.supportphone',
  accountNumber: 'label.circuit_field.accountnumber',
  monthlyCostCents: 'label.circuit_field.monthlycostcents',
  contractStart: 'label.circuit_field.contractstart',
  contractEnd: 'label.circuit_field.contractend',
  notes: 'label.circuit_field.notes',
});

/** "1 Gbps" or "500 Mbps"; '' when the speed is not recorded. */
export function bandwidthText(mbps: number | null): string {
  if (mbps === null) {
    return '';
  }
  return mbps >= MBPS_PER_GBPS ? `${String(mbps / MBPS_PER_GBPS)} Gbps` : `${String(mbps)} Mbps`;
}

/** "Spectrum · ACME-12345 · 1 Gbps / 100 Mbps", leaving out what is blank. */
export function describeCircuit(
  circuit: Pick<Circuit, 'bandwidthDownMbps' | 'bandwidthUpMbps' | 'provider' | 'reference'>,
): string {
  const down = bandwidthText(circuit.bandwidthDownMbps);
  const up = bandwidthText(circuit.bandwidthUpMbps);
  const speed = [down, up].filter((part) => part !== '').join(' / ');
  return [circuit.provider, circuit.reference, speed].filter((part) => part !== '').join(' · ');
}

/** Months per year for annualized telecom audit totals. */
export const MONTHS_PER_YEAR = 12;
/** Default window for flagging circuit contracts coming up for renewal. */
export const TELECOM_RENEWAL_WINDOW_DAYS = 90;
const MS_PER_DAY = 86_400_000;
const ISO_DAY_LENGTH = 10;
const MAX_SLUG_LENGTH = 60;
const MBPS_COST_UNIT = 100;

/** Format whole cents as a fixed-decimal currency-neutral amount ("199.00"), or '' when null. */
export function formatCents(cents: number | null): string {
  return cents === null ? '' : (cents / CENTS_PER_UNIT).toFixed(CURRENCY_DECIMALS);
}

/** Contract renewal classification for a single circuit on `todayIso` ('YYYY-MM-DD'). */
export type CircuitContractState = 'none' | 'expired' | 'renewing' | 'active';

function addDaysIso(dayIso: string, days: number): string {
  const base = Date.parse(`${dayIso}T00:00:00.000Z`);
  return Number.isNaN(base)
    ? dayIso
    : new Date(base + days * MS_PER_DAY).toISOString().slice(0, ISO_DAY_LENGTH);
}

export function circuitContractState(
  contractEnd: string,
  todayIso: string,
  soonDays: number = TELECOM_RENEWAL_WINDOW_DAYS,
): CircuitContractState {
  const endDay = contractEnd.trim();
  if (endDay === '') {
    return 'none';
  }
  if (endDay < todayIso) {
    return 'expired';
  }
  return endDay <= addDaysIso(todayIso, soonDays) ? 'renewing' : 'active';
}

export interface ProviderSpendSummary {
  readonly provider: string;
  readonly count: number;
  readonly pricedCount: number;
  readonly monthlyCents: number;
  readonly downMbps: number;
  readonly upMbps: number;
}

export interface TelecomAuditSummary {
  readonly totalCircuits: number;
  readonly pricedCircuits: number;
  readonly unpricedCircuits: number;
  readonly totalMonthlyCents: number;
  readonly totalAnnualCents: number;
  readonly totalDownMbps: number;
  readonly totalUpMbps: number;
  readonly expiredContracts: number;
  readonly renewingSoon: number;
  readonly missingContractEnd: number;
  readonly byProvider: readonly ProviderSpendSummary[];
}

/** Roll up monthly/annual spend, bandwidth, contract status, and per-provider totals. */
export function summarizeTelecomAudit(
  circuits: readonly Circuit[],
  todayIso: string,
  soonDays: number = TELECOM_RENEWAL_WINDOW_DAYS,
): TelecomAuditSummary {
  let pricedCircuits = 0;
  let totalMonthlyCents = 0;
  let totalDownMbps = 0;
  let totalUpMbps = 0;
  let expiredContracts = 0;
  let renewingSoon = 0;
  let missingContractEnd = 0;
  const groups = new Map<
    string,
    {
      provider: string;
      count: number;
      pricedCount: number;
      monthlyCents: number;
      downMbps: number;
      upMbps: number;
    }
  >();

  for (const circuit of circuits) {
    const key = circuit.provider.trim().toLowerCase();
    const group = groups.get(key) ?? {
      provider: circuit.provider.trim(),
      count: 0,
      pricedCount: 0,
      monthlyCents: 0,
      downMbps: 0,
      upMbps: 0,
    };
    group.count += 1;
    if (circuit.monthlyCostCents !== null) {
      pricedCircuits += 1;
      totalMonthlyCents += circuit.monthlyCostCents;
      group.pricedCount += 1;
      group.monthlyCents += circuit.monthlyCostCents;
    }
    if (circuit.bandwidthDownMbps !== null) {
      totalDownMbps += circuit.bandwidthDownMbps;
      group.downMbps += circuit.bandwidthDownMbps;
    }
    if (circuit.bandwidthUpMbps !== null) {
      totalUpMbps += circuit.bandwidthUpMbps;
      group.upMbps += circuit.bandwidthUpMbps;
    }
    groups.set(key, group);

    const state = circuitContractState(circuit.contractEnd, todayIso, soonDays);
    switch (state) {
      case 'expired': {
        expiredContracts += 1;

        break;
      }
      case 'renewing': {
        renewingSoon += 1;

        break;
      }
      case 'none': {
        missingContractEnd += 1;
        break;
      }
      case 'active': {
        break;
      }
    }
  }

  return {
    totalCircuits: circuits.length,
    pricedCircuits,
    unpricedCircuits: circuits.length - pricedCircuits,
    totalMonthlyCents,
    totalAnnualCents: totalMonthlyCents * MONTHS_PER_YEAR,
    totalDownMbps,
    totalUpMbps,
    expiredContracts,
    renewingSoon,
    missingContractEnd,
    byProvider: [...groups.values()].toSorted((a, b) => a.provider.localeCompare(b.provider)),
  };
}

const CONTRACT_STATE_LABELS: Readonly<Record<CircuitContractState, string>> = {
  none: 'No end date',
  expired: 'Expired',
  renewing: 'Renewing soon',
  active: 'Active',
};

const AUDIT_HEADERS = [
  'Provider',
  'Reference',
  'Account number',
  'Download (Mbps)',
  'Upload (Mbps)',
  'Hand-off',
  'A end',
  'Z end',
  'Monthly cost',
  'Annual cost',
  'Cost per 100 Mbps down',
  'Contract start',
  'Contract end',
  'Contract status',
  'Support line',
  'Notes',
] as const;

/** Build a UTF-8 BOM, formula-safe telecom audit CSV for a client's circuits. */
export function buildTelecomAuditCsv(
  circuits: readonly Circuit[],
  todayIso: string,
  soonDays: number = TELECOM_RENEWAL_WINDOW_DAYS,
): string {
  const rows = circuits.map((circuit) => {
    const annual =
      circuit.monthlyCostCents === null
        ? ''
        : formatCents(circuit.monthlyCostCents * MONTHS_PER_YEAR);
    const per100 =
      circuit.monthlyCostCents === null ||
      circuit.bandwidthDownMbps === null ||
      circuit.bandwidthDownMbps <= 0
        ? ''
        : (
            circuit.monthlyCostCents /
            CENTS_PER_UNIT /
            (circuit.bandwidthDownMbps / MBPS_COST_UNIT)
          ).toFixed(CURRENCY_DECIMALS);
    const state = circuitContractState(circuit.contractEnd, todayIso, soonDays);
    return [
      circuit.provider,
      circuit.reference,
      circuit.accountNumber,
      circuit.bandwidthDownMbps ?? '',
      circuit.bandwidthUpMbps ?? '',
      circuit.handoff,
      circuit.aEnd,
      circuit.zEnd,
      formatCents(circuit.monthlyCostCents),
      annual,
      per100,
      circuit.contractStart,
      circuit.contractEnd,
      CONTRACT_STATE_LABELS[state],
      circuit.supportPhone,
      circuit.notes,
    ];
  });
  return csvFile(AUDIT_HEADERS, rows);
}

/** Safe download filename: `<slug>-telecom-audit.csv`. */
export function telecomAuditFileName(clientName: string): string {
  const slug = clientName
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/gu, '-')
    .replaceAll(/^-|-$/gu, '')
    .slice(0, MAX_SLUG_LENGTH);
  return `${slug === '' ? 'client' : slug}-telecom-audit.csv`;
}
