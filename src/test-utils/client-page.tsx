// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { render, screen } from '@testing-library/react';
import { expect } from 'vitest';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { App } from '../App.tsx';
import { emptyContactsRoutes } from './contacts.ts';
import { type FakeApiCall, type FakeHandler, fakeApi } from './fake-api.ts';
import { baseRoutes, client, clientPath, IDS, property, signedInSession } from './fixtures.ts';
import { emptyAttachmentRoutes, emptyNotesRoutes, emptyPhotoRoutes } from './notes.ts';

/**
 * The client page of the fixtures' client, drawn for an account of `role` on
 * a Worker that holds the credential key, with `extra` answering the reads a
 * test is about: what the vault and credential-exchange tests start from.
 */
export async function openClientPage(
  extra: Record<string, FakeHandler>,
  role: 'owner' | 'user' = 'owner',
): Promise<{ calls: FakeApiCall[] }> {
  const api = fakeApi({
    ...baseRoutes(),
    ...emptyNotesRoutes(),
    ...emptyContactsRoutes(),
    ...emptyAttachmentRoutes(),
    ...emptyPhotoRoutes(),
    'GET /api/auth/session': {
      status: HTTP_STATUS.OK,
      body: { ...signedInSession, role, credentials: true },
    },
    [`GET /api/clients/${IDS.client}`]: {
      status: HTTP_STATUS.OK,
      body: { client, properties: [property], path: clientPath },
    },
    ...extra,
  });
  render(<App initialPath={`/clients/${IDS.client}/credentials`} />);
  expect(await screen.findByRole('heading', { level: 1, name: 'Acme Dental' })).toBeInTheDocument();
  return api;
}
