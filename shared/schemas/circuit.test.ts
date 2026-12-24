// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import {
  buildTelecomAuditCsv,
  type Circuit,
  circuitContractState,
  formatCents,
  summarizeTelecomAudit,
  telecomAuditFileName,
} from './circuit.ts';

const AT = '2026-12-01T00:00:00.000Z';

function makeCircuit(overrides: Partial<Circuit>): Circuit {
  return {
    id: 'c1',
    clientId: 'cl1',
    provider: 'Spectrum',
    reference: 'CIR-1',
    bandwidthDownMbps: 1000,
    bandwidthUpMbps: 100,
    handoff: 'RJ45 copper',
    aEnd: 'MDF',
    zEnd: 'POP',
    supportPhone: '555-0100',
    accountNumber: 'ACC-1',
    monthlyCostCents: 25_000,
    contractStart: '2025-01-01',
    contractEnd: '2028-01-01',
    notes: '',
    sortOrder: 0,
    createdAt: AT,
    updatedAt: AT,
    ...overrides,
  };
}

describe('circuit monthly cost and telecom audit', () => {
  it('formats cents and classifies contract end dates around the renewal window', () => {
    expect(formatCents(null)).toBe('');
    expect(formatCents(0)).toBe('0.00');
    expect(formatCents(19_995)).toBe('199.95');

    expect(circuitContractState('', '2026-12-01')).toBe('none');
    expect(circuitContractState('2026-11-30', '2026-12-01')).toBe('expired');
    expect(circuitContractState('2027-01-15', '2026-12-01', 90)).toBe('renewing');
    expect(circuitContractState('2027-06-01', '2026-12-01', 90)).toBe('active');
  });

  it('summarizes spend, unpriced counts, aggregate bandwidth, contracts, and provider groups', () => {
    const list: Circuit[] = [
      makeCircuit({
        id: '1',
        provider: 'Spectrum',
        monthlyCostCents: 20_000,
        bandwidthDownMbps: 500,
        bandwidthUpMbps: 50,
        contractEnd: '2026-10-01',
      }),
      makeCircuit({
        id: '2',
        provider: 'spectrum',
        monthlyCostCents: 15_000,
        bandwidthDownMbps: 1000,
        bandwidthUpMbps: 100,
        contractEnd: '2027-01-15',
      }),
      makeCircuit({
        id: '3',
        provider: 'AT&T',
        monthlyCostCents: null,
        bandwidthDownMbps: null,
        bandwidthUpMbps: null,
        contractEnd: '',
      }),
    ];

    expect(summarizeTelecomAudit(list, '2026-12-01', 90)).toEqual({
      totalCircuits: 3,
      pricedCircuits: 2,
      unpricedCircuits: 1,
      totalMonthlyCents: 35_000,
      totalAnnualCents: 420_000,
      totalDownMbps: 1500,
      totalUpMbps: 150,
      expiredContracts: 1,
      renewingSoon: 1,
      missingContractEnd: 1,
      byProvider: [
        {
          provider: 'AT&T',
          count: 1,
          pricedCount: 0,
          monthlyCents: 0,
          downMbps: 0,
          upMbps: 0,
        },
        {
          provider: 'Spectrum',
          count: 2,
          pricedCount: 2,
          monthlyCents: 35_000,
          downMbps: 1500,
          upMbps: 150,
        },
      ],
    });
  });

  it('writes a UTF-8 BOM formula-safe telecom audit CSV with annual cost and cost per 100 Mbps', () => {
    const list = [
      makeCircuit({
        provider: '=HYPERLINK("x")',
        monthlyCostCents: 20_000,
        bandwidthDownMbps: 500,
        contractEnd: '2027-01-10',
      }),
      makeCircuit({
        id: '2',
        provider: 'Starlink',
        monthlyCostCents: null,
        bandwidthDownMbps: 0,
        contractEnd: '',
      }),
    ];
    const csv = buildTelecomAuditCsv(list, '2026-12-01', 90);
    expect(csv.startsWith('\uFEFFProvider,Reference,Account number')).toBe(true);
    expect(csv).toContain("'=HYPERLINK(");
    // 200.00/mo -> 2400.00/yr, 200 / (500/100) = 40.00 per 100 Mbps down.
    expect(csv).toContain('200.00,2400.00,40.00');
    expect(csv).toContain('Renewing soon');
    expect(csv).toContain('No end date');

    expect(telecomAuditFileName('Brightwater Dental!')).toBe(
      'brightwater-dental-telecom-audit.csv',
    );
    expect(telecomAuditFileName(' ')).toBe('client-telecom-audit.csv');
  });
});
