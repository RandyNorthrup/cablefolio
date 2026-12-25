// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { isOnlineOnlyRoute } from './offline-policy.ts';

describe('offline route policy', () => {
  it.each([
    '/api/items/device/credentials',
    '/api/items/device/credentials?reveal=true',
    '/api/properties/property/access',
    '/api/clients/client/vault',
    '/api/vault/entry/reveal',
    '/api/users/me/tokens',
    '/api/users/me/mfa/setup',
    '/api/auth/session',
    '/api/webhooks',
    '/api/webhooks/hook/secret',
    '/api/properties/property/shares',
    '/api/shares/link',
    '/api/clients/client/service-requests',
    '/api/service-requests/request',
    '/api/clients/client/report.html',
    '/api/search?q=router',
    '/api/resources/items',
    '/api/map',
    '/api/export',
    // The account's list of warehouses and vans.
    '/api/stock-places',
    '/api/stock-places/place',
    // A property's photos and files as one zip, and its size.
    '/api/properties/property/files.zip',
    '/api/properties/property/files',
    // Credential exchange: one-time links and credential requests.
    '/api/vault/entry/secret-links',
    '/api/items/device/secret-links',
    '/api/clients/client/secret-links',
    '/api/secret-links/link',
    '/api/clients/client/credential-requests',
    '/api/credential-requests/request/submit',
    // A guest pass and an invitation, each answered with its live link.
    '/api/properties/property/guests',
    '/api/guest-passes/pass',
    '/api/invitations',
    '/api/invitations/invitation/resend',
    // The account's own administration.
    '/api/organization/billing/checkout',
    '/api/organization/billing/plan',
    '/api/organization/terms',
    '/api/organization/keys/rotate',
    '/api/organization/deletion',
    '/api/organization/support-grants/grant',
    '/api/platform/organizations/organization/support',
    '/api/platform/notices/test',
    '/api/billing/stripe',
    '/api/users/me/identities/google',
    '/api/auth/oidc/google/start',
    '/api/backups/destination/run',
    '/api/properties/property/snapshots',
    '/api/snapshots/snapshot/signoff',
    '/api/properties/property/handover.zip',
    'https://example.com/api/items',
    '',
  ])('requires an online request for %s', (path) => {
    expect(isOnlineOnlyRoute(path)).toBe(true);
  });

  it.each([
    '/api/clients',
    '/api/clients/client',
    '/api/properties/property',
    '/api/rooms/room/items',
    '/api/items/device/duplicate',
    '/api/items/device/credentials-status',
    '/api/properties/property/contacts',
    '/api/properties/property/vlans',
    '/api/racks/rack?allowReserved=true',
    '/api/drops/drop',
    '/api/notes/note',
    '/api/photos/photo',
    '/api/presets',
    // Moving one device into or out of stock is a write on that device.
    '/api/items/device/stock',
    // The plan and its limits, which draw a locked action as locked offline.
    '/api/organization',
  ])('allows ordinary site data at %s', (path) => {
    expect(isOnlineOnlyRoute(path)).toBe(false);
  });
});
