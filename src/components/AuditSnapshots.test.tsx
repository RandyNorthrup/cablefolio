// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS, SNAPSHOT_DEFAULT_ATTESTATION } from '../../shared/constants.ts';
import { createQueryClient } from '../App.tsx';
import { fakeApi, type FakeHandler } from '../test-utils/fake-api.ts';
import { IDS, organizationFixture, signedInSession } from '../test-utils/fixtures.ts';
import { AuditSnapshots } from './AuditSnapshots.tsx';
import { ToastProvider, ToastRegion } from './Toast.tsx';
import type { PropertySnapshot, SnapshotVerification } from '../../shared/schemas/snapshot.ts';

const S1 = '11111111-1111-4111-8111-111111111111';
const S2 = '22222222-2222-4222-8222-222222222222';
const HASH_A = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';
const HASH_BAD = 'ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff';
const AT = '2026-12-06T14:00:00.000Z';

function snapshotFixture(overrides: Partial<PropertySnapshot> = {}): PropertySnapshot {
  return {
    id: S1,
    propertyId: IDS.property,
    label: 'Q4 2026 Cyber Insurance',
    purpose: 'insurance',
    notes: 'Renewal baseline',
    capturedAt: AT,
    sizeBytes: 42_000,
    archiveSha256: HASH_A,
    fileCount: 7,
    createdBy: IDS.owner,
    createdByUsername: 'randy',
    createdByDisplayName: 'Randy',
    createdAt: AT,
    signoff: null,
    manifest: {
      schemaVersion: 1,
      snapshotId: S1,
      propertyId: IDS.property,
      propertyName: 'Headquarters',
      clientName: 'Acme Corp',
      organizationName: 'Harbor IT',
      label: 'Q4 2026 Cyber Insurance',
      purpose: 'insurance',
      notes: 'Renewal baseline',
      capturedAt: AT,
      createdByUsername: 'randy',
      pdfIncluded: false,
      pdfNote: 'No browser binding configured',
      counts: {
        rooms: 2,
        racks: 1,
        items: 5,
        drops: 12,
        connections: 4,
        checklists: 1,
        signoffs: 0,
        photos: 3,
      },
      exclusions: ['device_credentials', 'vault_secrets'],
      files: [{ path: 'As-built-report.html', sizeBytes: 12_000, sha256: HASH_A }],
    },
    ...overrides,
  };
}

function renderSnapshots(mode: 'staff' | 'portal', routes: Record<string, FakeHandler>) {
  fakeApi({
    'GET /api/auth/session': {
      status: HTTP_STATUS.OK,
      body:
        mode === 'portal'
          ? { ...signedInSession, role: 'client', clientScope: IDS.client }
          : signedInSession,
    },
    ...routes,
  });
  render(
    <QueryClientProvider client={createQueryClient()}>
      <ToastProvider>
        <AuditSnapshots propertyId={IDS.property} mode={mode} />
        <ToastRegion />
      </ToastProvider>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
});

describe('AuditSnapshots', () => {
  it('freezes a snapshot, verifies integrity pass/fail/missing, deletes unsigned, and hides delete once signed', async () => {
    const signedSnap = snapshotFixture({
      id: S2,
      label: 'Signed Handover 2026',
      purpose: 'handover',
      notes: '',
      fileCount: 1,
      signoff: {
        signedAt: AT,
        signerName: 'Dana Reyes',
        signerRole: 'IT Director',
        signerEmail: 'dana@acme.example',
        method: 'drawn',
        hasImage: true,
        attestation: SNAPSHOT_DEFAULT_ATTESTATION,
        signedSha256: HASH_A,
        signedByUserId: IDS.owner,
        signedByUsername: 'dana',
        signedVia: 'portal',
      },
    });
    let list: PropertySnapshot[] = [signedSnap];
    let verifyReply: SnapshotVerification = {
      snapshotId: S1,
      verified: true,
      objectPresent: true,
      expectedSha256: HASH_A,
      actualSha256: HASH_A,
      expectedBytes: 42_000,
      actualBytes: 42_000,
      signedOff: false,
      signedSha256Matches: true,
      checkedAt: AT,
    };

    renderSnapshots('staff', {
      [`GET /api/properties/${IDS.property}/snapshots`]: () => ({
        status: HTTP_STATUS.OK,
        body: { snapshots: list },
      }),
      [`POST /api/properties/${IDS.property}/snapshots`]: (body) => {
        const input = body as { label: string; purpose: 'insurance'; notes: string };
        const created = snapshotFixture({
          label: input.label,
          purpose: input.purpose,
          notes: input.notes,
        });
        list = [created, ...list];
        return { status: HTTP_STATUS.CREATED, body: { snapshot: created } };
      },
      [`GET /api/snapshots/${S1}/verify`]: () => ({
        status: HTTP_STATUS.OK,
        body: verifyReply,
      }),
      [`GET /api/snapshots/${S2}/verify`]: () => ({
        status: HTTP_STATUS.INTERNAL_SERVER_ERROR,
        body: { error: 'internal', message: 'Boom' },
      }),
      [`DELETE /api/snapshots/${S1}`]: () => {
        list = list.filter((entry) => entry.id !== S1);
        return { status: HTTP_STATUS.NO_CONTENT, body: null };
      },
    });

    expect(await screen.findByText('Signed Handover 2026')).toBeInTheDocument();
    expect(screen.getByText('via Client portal')).toBeInTheDocument();
    expect(screen.getByAltText('Signature of Dana Reyes')).toHaveAttribute(
      'src',
      `/api/snapshots/${S2}/signature`,
    );
    expect(
      screen.queryByRole('button', { name: 'Delete snapshot Signed Handover 2026' }),
    ).toBeNull();

    // Freeze a new snapshot.
    fireEvent.click(screen.getByRole('button', { name: 'Freeze snapshot' }));
    const dialog = await screen.findByRole('dialog', { name: 'Freeze snapshot' });
    fireEvent.change(within(dialog).getByLabelText(/Snapshot label/u), {
      target: { value: 'SOC 2 Annual Pack' },
    });
    fireEvent.change(within(dialog).getByLabelText(/Purpose/u), {
      target: { value: 'insurance' },
    });
    fireEvent.change(within(dialog).getByLabelText(/Notes/u), {
      target: { value: 'Auditor copy' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Freeze snapshot' }));

    expect(await screen.findByText('SOC 2 Annual Pack')).toBeInTheDocument();

    const cards = screen.getAllByRole('listitem');
    const firstCard = cards[0];
    const secondCard = cards[1];
    expect(firstCard).toBeDefined();
    expect(secondCard).toBeDefined();

    // Verify pass.
    fireEvent.click(within(firstCard!).getByRole('button', { name: 'Verify hash' }));
    expect(await screen.findByText(/SHA-256 verified/u)).toBeInTheDocument();

    // Verify mismatch (tampered).
    verifyReply = { ...verifyReply, verified: false, actualSha256: HASH_BAD };
    fireEvent.click(within(firstCard!).getByRole('button', { name: 'Verify hash' }));
    expect(await screen.findByText(/Integrity check failed/u)).toBeInTheDocument();

    // Verify missing object.
    verifyReply = { ...verifyReply, objectPresent: false, actualSha256: null, actualBytes: null };
    fireEvent.click(within(firstCard!).getByRole('button', { name: 'Verify hash' }));
    expect(await screen.findByText(/Archive missing from storage/u)).toBeInTheDocument();

    // Verify network/server error on second card.
    fireEvent.click(within(secondCard!).getByRole('button', { name: 'Verify hash' }));
    expect(await screen.findByText(/Could not verify the snapshot archive/u)).toBeInTheDocument();

    // Delete unsigned snapshot.
    fireEvent.click(screen.getByRole('button', { name: 'Delete snapshot SOC 2 Annual Pack' }));
    const confirmDialog = await screen.findByRole('dialog', {
      name: /Delete snapshot “SOC 2 Annual Pack”/u,
    });
    fireEvent.click(within(confirmDialog).getByRole('button', { name: 'Delete' }));
    await waitFor(() => {
      expect(screen.queryByText('SOC 2 Annual Pack')).toBeNull();
    });
  });

  it('shows the Business tier lock when audit_snapshots is absent from the plan', async () => {
    renderSnapshots('staff', {
      'GET /api/organization': {
        status: HTTP_STATUS.OK,
        body: {
          organization: organizationFixture({
            tier: 'pro',
            features: ['share_links'],
            availableIn: { audit_snapshots: 'business' },
          }),
        },
      },
      [`GET /api/properties/${IDS.property}/snapshots`]: {
        status: HTTP_STATUS.OK,
        body: { snapshots: [] },
      },
    });

    expect(await screen.findByText('No sealed snapshots yet.')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Freeze snapshot/u })).toBeDisabled();
    });
  });

  it('lets a client portal account sign off with typed signature without calling /api/organization', async () => {
    let orgCalled = false;
    let stored: PropertySnapshot = snapshotFixture();

    renderSnapshots('portal', {
      'GET /api/organization': () => {
        orgCalled = true;
        return { status: HTTP_STATUS.FORBIDDEN, body: { error: 'forbidden', message: 'Portal' } };
      },
      [`GET /api/properties/${IDS.property}/snapshots`]: () => ({
        status: HTTP_STATUS.OK,
        body: { snapshots: [stored] },
      }),
      [`POST /api/snapshots/${S1}/signoff`]: () => {
        stored = {
          ...stored,
          signoff: {
            signedAt: AT,
            signerName: 'Alex Morgan',
            signerRole: 'VP Operations',
            signerEmail: 'alex@acme.example',
            method: 'typed',
            hasImage: false,
            attestation: SNAPSHOT_DEFAULT_ATTESTATION,
            signedSha256: HASH_A,
            signedByUserId: IDS.owner,
            signedByUsername: 'alex',
            signedVia: 'portal',
          },
        };
        return { status: HTTP_STATUS.OK, body: { snapshot: stored } };
      },
    });

    expect(await screen.findByText('Q4 2026 Cyber Insurance')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Freeze snapshot/u })).toBeNull();
    expect(screen.queryByRole('button', { name: /Delete snapshot/u })).toBeNull();
    expect(orgCalled).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'Sign off' }));
    const dialog = await screen.findByRole('dialog', {
      name: /Sign off — Q4 2026 Cyber Insurance/u,
    });

    // Validation catches missing signer name when the form submits past HTML constraint validation.
    fireEvent.submit(within(dialog).getByRole('form', { name: 'Sign off' }));
    expect(await within(dialog).findByRole('alert')).toBeInTheDocument();

    fireEvent.change(within(dialog).getByLabelText(/Signer’s name/u), {
      target: { value: 'Alex Morgan' },
    });
    fireEvent.change(within(dialog).getByLabelText(/^Role$/u), {
      target: { value: 'VP Operations' },
    });
    fireEvent.change(within(dialog).getByLabelText(/Signer email/u), {
      target: { value: 'alex@acme.example' },
    });
    // Chosen here rather than left to a browser with no canvas: jsdom has one
    // when a canvas package is installed, and the pad is then what it offers.
    fireEvent.click(within(dialog).getByRole('button', { name: 'Type the name' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sign off' }));

    await waitFor(() => {
      expect(screen.getByText('Alex Morgan (VP Operations)')).toBeInTheDocument();
    });
    const signCall = vi
      .mocked(fetch)
      .mock.calls.find(
        ([url, init]) => url === `/api/snapshots/${S1}/signoff` && init?.method === 'POST',
      );
    const form = signCall?.[1]?.body;
    expect(form).toBeInstanceOf(FormData);
    expect((form as FormData).get('signerName')).toBe('Alex Morgan');
    expect((form as FormData).get('signerEmail')).toBe('alex@acme.example');
    expect((form as FormData).get('method')).toBe('typed');
    expect(orgCalled).toBe(false);
  });
});
