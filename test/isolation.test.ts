// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { Hono } from 'hono';
import { beforeAll, describe, expect, it } from 'vitest';
import { HTTP_STATUS, SESSION_COOKIE_NAME } from '../shared/constants.ts';
import { BLANK_LINK_DETAILS } from '../shared/schemas/connection.ts';
import { RESOURCE_TYPES } from '../shared/schemas/resources.ts';
import {
  enforceClientScope,
  placeOfRequest,
  UNPLACED_GROUPS,
} from '../worker/http/client-scope.ts';
import { handleError } from '../worker/http/errors.ts';
import { requireSession, withConfig } from '../worker/http/middleware.ts';
import { requestContext } from '../worker/http/request-context.ts';
import { app } from '../worker/index.ts';
import { ROUTE_DOCS } from '../worker/openapi/registry.ts';
import { S3_ACCESS_KEY, S3_ORIGIN, S3_SECRET } from './backups/fake-s3.ts';
import { type ApiInit, call } from './helpers.ts';
import { pngHeader } from './images.ts';
import { attachmentForm, DEVICE, photoForm } from './site.ts';
import { buildEstate, createTenant, type Estate, estateIds, type Tenant } from './tenancy.ts';
import type { AppEnv } from '../worker/app-env.ts';

// The isolation suite. Two organizations hold the same shapes — one of every
// record kind the API addresses by id — and every route of the API reference
// (the registry the OpenAPI document is built from, worker/openapi/registry.ts)
// has a case here, asked in both directions:
//
//   PATH   the route's ids are the other organization's: the answer is the
//          404 a missing record gets, and carries nothing of the other's;
//   LIST   a read of the organization's own estate or settings: the answer
//          carries none of the other organization's ids or names;
//   WRITE  a change to the organization itself (a setting, a record of its
//          own library): the other organization's view of the same thing is
//          byte for byte what it was;
//   OWN    the signed-in person's own account, or nothing a tenant holds: the
//          answer still carries nothing of the other organization's;
//   BODY   the path is the organization's own and an id in the body or the
//          query is the other's: refused (400, 404, or 409), never the record.
//
// A route in the registry without a case, or a case for a route that is no
// longer there, fails the suite, the way the registry itself is held against
// the app (test/openapi.test.ts): a new route cannot ship without saying how it
// keeps organizations apart.

const OWN_PASSWORD = 'isolation-alpha-phrase-long-1';
const OTHER_PASSWORD = 'isolation zeta phrase long 2';
const LOGO_EDGE = 64;
const SINCE = '2000-01-01T00:00:00.000Z';

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;
type Method = (typeof METHODS)[number];

/** A registry key (`GET /api/clients/:id`) as its method and its path pattern. */
function routeOf(key: string): { readonly method: Method; readonly pattern: string } {
  const [verb = '', pattern = ''] = key.split(' ', 2);
  const method = METHODS.find((known) => known === verb);
  if (method === undefined) {
    throw new Error(`Not a route: ${key}`);
  }
  return { method, pattern };
}
interface Request {
  readonly method: Method;
  readonly path: string;
  readonly init?: ApiInit;
}
/** One organization as a case sees it: its session and its records. */
interface Side {
  readonly tenant: Tenant;
  readonly estate: Estate;
}

const PATH = { kind: 'path' } as const;
const LIST = { kind: 'list' } as const;
interface WriteCase {
  readonly kind: 'write';
  /** The write, given a fresh name where it takes one. */
  readonly write: (side: Side, fresh: string) => Request;
  /** What the other organization reads of the same thing, before and after. */
  readonly seenAt: string;
}
interface OwnCase {
  readonly kind: 'own';
  readonly request: (side: Side) => Request;
}
interface BodyCase {
  readonly kind: 'body';
  readonly request: (own: Estate, other: Estate) => Request;
  /** The refusal it gets: 400, 404, or 409, never a 2xx. */
  readonly status: number;
}
type Case = typeof PATH | typeof LIST | WriteCase | OwnCase | BodyCase;

function jsonRequest(method: Method, path: string, value: unknown): Request {
  return { method, path, init: { method, json: value } };
}
function writeCase(seenAt: string, make: WriteCase['write']): WriteCase {
  return { kind: 'write', write: make, seenAt };
}
function ownCase(request: OwnCase['request']): OwnCase {
  return { kind: 'own', request };
}
function bodyCase(request: BodyCase['request'], status: number): BodyCase {
  return { kind: 'body', request, status };
}
/** A backup destination to add, named as the write case asks. */
function backupInput(name: string): Readonly<Record<string, unknown>> {
  return {
    name,
    provider: 'r2',
    endpoint: S3_ORIGIN,
    region: 'auto',
    bucket: 'isolation-backups',
    prefix: '',
    accessKeyId: S3_ACCESS_KEY,
    secretAccessKey: S3_SECRET,
    passphrase: 'an isolation passphrase, long enough',
    keep: 7,
    hourUtc: 3,
  };
}
/** A service notice as the operator writes one. */
const NOTICE_DRAFT = { kind: 'prices', subject: 'Isolation', body: 'Not yours to send.' };
function logoForm(): FormData {
  return photoForm(pngHeader(LOGO_EDGE, LOGO_EDGE), null, undefined, 'image/png');
}

/** Every route of the API reference, and how it keeps two organizations apart. */
const CASES: Readonly<Record<string, Case>> = {
  // The sample client is one per organization (0127): adding one, then
  // removing it, leaves the other organization's guided path as it was (the add
  // is listed first, so the removal finds it).
  'POST /api/sample-client': writeCase('/api/first-run', () => ({
    method: 'POST',
    path: '/api/sample-client',
  })),
  'DELETE /api/sample-client': writeCase('/api/first-run', () => ({
    method: 'DELETE',
    path: '/api/sample-client',
  })),
  'GET /api/first-run': LIST,
  'GET /api/annotations/:type/:id/provenance': PATH,
  'POST /api/clients/:id/properties/from-template': PATH,
  'POST /api/properties/:id/work-orders/from-template': PATH,
  'POST /api/racks/:id/device-sets': PATH,
  // The MCP endpoint takes a token alone; a session cookie is answered 401
  // before anything is read. test/feature-tenancy.test.ts asks each
  // organization's token for the other's records through every kind of tool.
  'POST /api/mcp': ownCase(() =>
    jsonRequest('POST', '/api/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  ),
  'DELETE /api/annotations/:type/:id/relationships/:relationshipId': PATH,
  'DELETE /api/annotations/:type/:id/responsible': PATH,
  'DELETE /api/annotations/:type/:id/tags/:tagId': PATH,
  'DELETE /api/articles/:id': PATH,
  'DELETE /api/attachments/:id': PATH,
  'DELETE /api/attachments/:id/pins/:nodeType/:nodeId': PATH,
  'DELETE /api/checklist-items/:id': PATH,
  'DELETE /api/checklist-templates/:id': PATH,
  'DELETE /api/checklists/:id': PATH,
  'DELETE /api/circuits/:id': PATH,
  'DELETE /api/clients/:id': PATH,
  'DELETE /api/connections/:id': PATH,
  'DELETE /api/contacts/:id': PATH,
  'DELETE /api/drops/:id': PATH,
  'DELETE /api/drops/:id/readings/:readingId': PATH,
  'DELETE /api/floors/:id': PATH,
  'DELETE /api/ip-reservations/:id': PATH,
  'DELETE /api/items/:id': PATH,
  'DELETE /api/notes/:id': PATH,
  'DELETE /api/pathways/:id': PATH,
  'DELETE /api/pathways/:id/runs/:dropId': PATH,
  'DELETE /api/photos/:id': PATH,
  'DELETE /api/port-groups/:id': PATH,
  'DELETE /api/power/:id': PATH,
  'DELETE /api/presets/:id': PATH,
  'DELETE /api/presets/:id/picture': PATH,
  'DELETE /api/properties/:id': PATH,
  'DELETE /api/racks/:id': PATH,
  'DELETE /api/records/:id': PATH,
  'DELETE /api/recycle-bin/:id': PATH,
  'DELETE /api/reservations/:id': PATH,
  'DELETE /api/rooms/:id': PATH,
  'DELETE /api/service/:id': PATH,
  'DELETE /api/shapes/:id': PATH,
  'GET /api/properties/:id/snapshots': PATH,
  'POST /api/properties/:id/snapshots': PATH,
  'GET /api/snapshots/:id': PATH,
  'GET /api/snapshots/:id/download.zip': PATH,
  'GET /api/snapshots/:id/attestation': PATH,
  'GET /api/snapshots/:id/verify': PATH,
  'GET /api/snapshots/:id/signature': PATH,
  'POST /api/snapshots/:id/signoff': PATH,
  'DELETE /api/snapshots/:id': PATH,
  // What main brought: a property's Dante routes, each route by its own id, and
  // the handover pack.
  'GET /api/:kind{properties}/:id/dante-routes': PATH,
  'POST /api/:kind{properties}/:id/dante-routes': PATH,
  'POST /api/:kind{properties}/:id/dante-routes/import': PATH,
  'PATCH /api/dante-routes/:id': PATH,
  'DELETE /api/dante-routes/:id': PATH,
  'GET /api/properties/:id/handover.zip': PATH,
  'DELETE /api/stacks/:id': PATH,
  'DELETE /api/stock-places/:id': PATH,
  'DELETE /api/views/:id': PATH,
  'DELETE /api/vlans/:id': PATH,
  'DELETE /api/webhooks/:id': PATH,
  'DELETE /api/wlans/:id': PATH,
  'DELETE /api/work-order-lines/:id': PATH,
  'DELETE /api/work-orders/:id': PATH,
  'GET /api/:kind{clients}/:id/circuits': PATH,
  'GET /api/:kind{clients}/:id/wlans': PATH,
  'GET /api/:kind{clients|properties}/:id/articles': PATH,
  'GET /api/:kind{clients|properties}/:id/contacts': PATH,
  'GET /api/:kind{clients|properties}/:id/equipment.csv': PATH,
  'GET /api/:kind{clients|properties}/:id/equipment.xlsx': PATH,
  'GET /api/:kind{clients|properties}/:id/report': PATH,
  'GET /api/:kind{clients|properties}/:id/report.docx': PATH,
  'GET /api/:kind{clients|properties}/:id/report.pdf': PATH,
  'GET /api/:kind{clients|properties}/:id/vlans': PATH,
  'GET /api/:kind{clients|properties|rooms|racks|items|drops}/:id/attachments': PATH,
  'GET /api/:kind{clients|properties|rooms|racks|items|drops}/:id/flags': PATH,
  'GET /api/:kind{clients|properties|rooms|racks|items|drops}/:id/history': PATH,
  'GET /api/:kind{clients|properties|rooms|racks|items|drops}/:id/notes': PATH,
  'GET /api/:kind{clients|properties|rooms|racks|items|drops}/:id/photos': PATH,
  'GET /api/annotations/:type/:id/candidates': PATH,
  'GET /api/annotations/:type/:id/people': PATH,
  'GET /api/annotations/:type/:id/relationships': PATH,
  'GET /api/annotations/:type/:id/responsible': PATH,
  'GET /api/annotations/:type/:id/tags': PATH,
  'GET /api/articles/:id': PATH,
  'GET /api/articles/:id/pdf': PATH,
  'GET /api/articles/:id/reviews': PATH,
  'GET /api/attachments/:id/file': PATH,
  'GET /api/attachments/:id/pins': PATH,
  'GET /api/attachments/:id/revisions': PATH,
  'GET /api/checklist-templates/:id': PATH,
  'GET /api/checklists/:id': PATH,
  'GET /api/circuits/:id': PATH,
  'GET /api/clients/:id': PATH,
  'GET /api/clients/:id/connections': PATH,
  'GET /api/clients/:id/counts': PATH,
  'GET /api/clients/:id/photos/archived': PATH,
  'GET /api/clients/:id/port-groups': PATH,
  'GET /api/clients/:id/power': PATH,
  'GET /api/clients/:id/records': PATH,
  'GET /api/clients/:id/service-requests': PATH,
  'GET /api/clients/:id/stacks': PATH,
  'GET /api/clients/:id/tree': PATH,
  'GET /api/clients/:id/views': PATH,
  'GET /api/drops/:id': PATH,
  'GET /api/drops/:id/readings': PATH,
  'GET /api/floors/:id/shapes': PATH,
  'GET /api/items/:id': PATH,
  'GET /api/items/:id/counts': PATH,
  'GET /api/items/:id/power': PATH,
  'GET /api/items/:id/service': PATH,
  'GET /api/pathways/:id': PATH,
  'GET /api/photos/:id/file': PATH,
  'GET /api/photos/:id/thumb': PATH,
  'GET /api/presets/:id/picture': PATH,
  'GET /api/properties/:id': PATH,
  'GET /api/properties/:id/audit-walk': PATH,
  'GET /api/properties/:id/checklists': PATH,
  'GET /api/properties/:id/completeness': PATH,
  'GET /api/properties/:id/counts': PATH,
  'GET /api/properties/:id/drops.csv': PATH,
  'GET /api/properties/:id/drops.xlsx': PATH,
  'GET /api/properties/:id/files': PATH,
  'GET /api/properties/:id/files.zip': PATH,
  'GET /api/properties/:id/floors': PATH,
  'GET /api/properties/:id/inventory': PATH,
  'GET /api/properties/:id/labels.csv': PATH,
  'GET /api/properties/:id/labels.xlsx': PATH,
  'GET /api/properties/:id/map': PATH,
  'GET /api/properties/:id/move': PATH,
  'GET /api/properties/:id/offline': PATH,
  'GET /api/properties/:id/panels.csv': PATH,
  'GET /api/properties/:id/panels.xlsx': PATH,
  'GET /api/properties/:id/pathways': PATH,
  'GET /api/properties/:id/photo-timeline': PATH,
  'GET /api/properties/:id/records': PATH,
  'GET /api/properties/:id/work-orders': PATH,
  'GET /api/racks/:id': PATH,
  'GET /api/racks/:id/counts': PATH,
  'GET /api/records/:id': PATH,
  'GET /api/resources/:type': LIST,
  'GET /api/resources/:type/export.csv': LIST,
  'GET /api/resources/:type/export.xlsx': LIST,
  'GET /api/rooms/:id': PATH,
  'GET /api/rooms/:id/counts': PATH,
  'GET /api/rooms/:id/move': PATH,
  'GET /api/service/:id': PATH,
  'GET /api/signoffs/:id/image': PATH,
  'GET /api/users/:id/avatar': PATH,
  'GET /api/users/:id/exposure': PATH,
  'GET /api/users/:id/exposure.csv': PATH,
  'GET /api/vlans/:id': PATH,
  'GET /api/vlans/:id/addresses': PATH,
  'GET /api/webhooks/:id/deliveries': PATH,
  'GET /api/wlans/:id': PATH,
  'GET /api/work-orders/:id': PATH,
  'PATCH /api/annotations/:type/:id/tags/:tagId': PATH,
  'PATCH /api/articles/:id': PATH,
  'PATCH /api/attachments/:id': PATH,
  'PATCH /api/checklist-items/:id': PATH,
  'PATCH /api/checklist-templates/:id': PATH,
  'PATCH /api/checklists/:id': PATH,
  'PATCH /api/circuits/:id': PATH,
  'PATCH /api/clients/:id': PATH,
  'PATCH /api/connections/:id': PATH,
  'PATCH /api/contacts/:id': PATH,
  'PATCH /api/custom-types/:id': PATH,
  'PATCH /api/drops/:id': PATH,
  'PATCH /api/floors/:id': PATH,
  'PATCH /api/ip-reservations/:id': PATH,
  'PATCH /api/items/:id': PATH,
  'PATCH /api/notes/:id': PATH,
  'PATCH /api/pathways/:id': PATH,
  'PATCH /api/photos/:id': PATH,
  'PATCH /api/presets/:id': PATH,
  'PATCH /api/properties/:id': PATH,
  'PATCH /api/racks/:id': PATH,
  'PATCH /api/records/:id': PATH,
  'PATCH /api/reservations/:id': PATH,
  'PATCH /api/rooms/:id': PATH,
  'PATCH /api/service-requests/:id': PATH,
  'PATCH /api/service/:id': PATH,
  'PATCH /api/shapes/:id': PATH,
  'PATCH /api/stock-places/:id': PATH,
  'PATCH /api/views/:id': PATH,
  'PATCH /api/vlans/:id': PATH,
  'PATCH /api/webhooks/:id': PATH,
  'PATCH /api/wlans/:id': PATH,
  'PATCH /api/work-order-lines/:id': PATH,
  'PATCH /api/work-orders/:id': PATH,
  'POST /api/:kind{clients}/:id/circuits': PATH,
  'POST /api/:kind{clients}/:id/wlans': PATH,
  'POST /api/:kind{clients|properties}/:id/:action{archive|unarchive}': PATH,
  'POST /api/:kind{clients|properties}/:id/articles': PATH,
  'POST /api/:kind{clients|properties}/:id/contacts': PATH,
  'POST /api/:kind{clients|properties}/:id/vlans': PATH,
  'POST /api/:kind{clients|properties|rooms|racks|items|drops}/:id/attachments': PATH,
  'POST /api/:kind{clients|properties|rooms|racks|items|drops}/:id/notes': PATH,
  'POST /api/:kind{clients|properties|rooms|racks|items|drops}/:id/photos': PATH,
  'POST /api/:kind{properties|rooms|racks|items|drops}/:id/nfc-tags': PATH,
  'POST /api/annotations/:type/:id/relationships': PATH,
  'POST /api/annotations/:type/:id/tags': PATH,
  'POST /api/articles/:id/reviews': PATH,
  'POST /api/attachments/:id/archive': PATH,
  'POST /api/attachments/:id/restore': PATH,
  'POST /api/attachments/:id/revision': PATH,
  'POST /api/changes/:id/revert': PATH,
  'POST /api/checklists/:id/items': PATH,
  'POST /api/checklists/:id/signoff': PATH,
  'POST /api/clients/:id/connections': PATH,
  'POST /api/clients/:id/port-groups': PATH,
  'POST /api/clients/:id/power': PATH,
  'POST /api/clients/:id/properties': PATH,
  'POST /api/clients/:id/records': PATH,
  'POST /api/clients/:id/service-requests': PATH,
  'POST /api/clients/:id/stacks': PATH,
  'POST /api/clients/:id/views': PATH,
  'POST /api/drops/:id/readings': PATH,
  'POST /api/floors/:id/shapes': PATH,
  'POST /api/items/:id/duplicate': PATH,
  'POST /api/items/:id/move': PATH,
  'POST /api/items/:id/preset': PATH,
  'POST /api/items/:id/service': PATH,
  'POST /api/items/:id/stock': PATH,
  'POST /api/pathways/:id/runs': PATH,
  'POST /api/photos/:id/archive': PATH,
  'POST /api/photos/:id/restore': PATH,
  'POST /api/properties/:id/audit-walk': PATH,
  'POST /api/properties/:id/audit-walk/finish': PATH,
  'POST /api/properties/:id/audit-walk/verify': PATH,
  'POST /api/properties/:id/checklists': PATH,
  'POST /api/properties/:id/floors': PATH,
  'POST /api/properties/:id/import': PATH,
  'POST /api/properties/:id/import/preview': PATH,
  'POST /api/properties/:id/items': PATH,
  'POST /api/properties/:id/move': PATH,
  'POST /api/properties/:id/pathways': PATH,
  'POST /api/properties/:id/records': PATH,
  'POST /api/properties/:id/rooms': PATH,
  'POST /api/properties/:id/work-orders': PATH,
  'POST /api/racks/:id/duplicate': PATH,
  'POST /api/racks/:id/items': PATH,
  'POST /api/racks/:id/reservations': PATH,
  'POST /api/recycle-bin/:id/restore': PATH,
  'POST /api/rooms/:id/drops': PATH,
  'POST /api/rooms/:id/drops/batch': PATH,
  'POST /api/rooms/:id/duplicate': PATH,
  'POST /api/rooms/:id/import': PATH,
  'POST /api/rooms/:id/items': PATH,
  'POST /api/rooms/:id/move': PATH,
  'POST /api/rooms/:id/racks': PATH,
  'POST /api/rooms/:id/rooms': PATH,
  'POST /api/signoffs/:id/reopen': PATH,
  'POST /api/vlans/:id/reservations': PATH,
  'POST /api/webhooks/:id/secret': PATH,
  'POST /api/webhooks/:id/test': PATH,
  'POST /api/work-orders/:id/complete': PATH,
  'POST /api/work-orders/:id/lines': PATH,
  'POST /api/work-orders/:id/signoff': PATH,
  'PUT /api/annotations/:type/:id/responsible': PATH,
  'PUT /api/attachments/:id/pins/:nodeType/:nodeId': PATH,
  'PUT /api/presets/:id/picture': PATH,
  'PUT /api/properties/:id/floors/order': PATH,
  'PUT /api/racks/:id/order': PATH,
  'PUT /api/stacks/:id': PATH,
  'GET /api/annotations': LIST,
  'GET /api/attention': LIST,
  'GET /api/audit': LIST,
  'GET /api/audit/export.csv': LIST,
  'GET /api/checklist-templates': LIST,
  'GET /api/clients': LIST,
  'GET /api/custom-types': LIST,
  'GET /api/export': LIST,
  'GET /api/history': LIST,
  'GET /api/invitations': LIST,
  'GET /api/items/makes': LIST,
  'GET /api/label-match': LIST,
  'GET /api/location-cards': LIST,
  'GET /api/map/properties': LIST,
  'GET /api/naming': LIST,
  'GET /api/organization': LIST,
  'GET /api/overview': LIST,
  'GET /api/presets': LIST,
  'GET /api/presets/library.json': LIST,
  'GET /api/recycle-bin': LIST,
  'GET /api/report-settings': LIST,
  'GET /api/report-settings/logo': LIST,
  'GET /api/search': LIST,
  'GET /api/stock-places': LIST,
  'GET /api/sync/manifest': LIST,
  'GET /api/users': LIST,
  'GET /api/webhooks': LIST,
  'GET /api/health': ownCase(() => ({ method: 'GET', path: '/api/health' })),
  'GET /api/openapi.json': ownCase(() => ({ method: 'GET', path: '/api/openapi.json' })),
  'GET /api/geocode/address': ownCase(() => ({
    method: 'GET',
    path: '/api/geocode/address?q=1%20Main%20Street',
  })),
  // The overview map picture names properties by their points; without a
  // Mapbox token it answers 503 and names nothing at all.
  'GET /api/map': ownCase(() => ({ method: 'GET', path: '/api/map' })),
  'GET /api/users/me': ownCase(() => ({ method: 'GET', path: '/api/users/me' })),
  'POST /api/clients': writeCase('/api/clients', (_side, fresh) =>
    jsonRequest('POST', '/api/clients', { name: `${fresh} Co` }),
  ),
  'POST /api/webhooks': writeCase('/api/webhooks', (_side, fresh) =>
    jsonRequest('POST', '/api/webhooks', {
      url: `https://hooks.example.test/ok/${fresh.toLowerCase()}`,
      events: ['audit'],
    }),
  ),
  'POST /api/stock-places': writeCase('/api/stock-places', (_side, fresh) =>
    jsonRequest('POST', '/api/stock-places', { name: fresh, kind: 'van', notes: '' }),
  ),
  'POST /api/custom-types': writeCase('/api/custom-types', (_side, fresh) =>
    jsonRequest('POST', '/api/custom-types', {
      name: fresh,
      target: 'item',
      fields: [{ key: 'code', label: 'Code', kind: 'text', required: false, options: [] }],
    }),
  ),
  'POST /api/presets': writeCase('/api/presets', (_side, fresh) =>
    jsonRequest('POST', '/api/presets', {
      name: fresh,
      type: 'switch',
      make: fresh,
      model: '',
      units: 1,
      details: { portCount: 8 },
      extras: [],
      layout: null,
      saleEnds: null,
      supportEnds: null,
    }),
  ),
  'POST /api/presets/import': writeCase('/api/presets', (_side, fresh) =>
    jsonRequest('POST', '/api/presets/import', {
      presets: [
        {
          name: fresh,
          type: 'switch',
          make: fresh,
          model: '',
          units: 1,
          details: { portCount: 8 },
          extras: [],
          layout: null,
          saleEnds: null,
          supportEnds: null,
        },
      ],
    }),
  ),
  'POST /api/checklist-templates': writeCase('/api/checklist-templates', (_side, fresh) =>
    jsonRequest('POST', '/api/checklist-templates', {
      name: fresh,
      steps: [{ text: `${fresh} step` }],
    }),
  ),
  'PUT /api/naming': writeCase('/api/naming', () =>
    jsonRequest('PUT', '/api/naming', { separator: '-', pad: 3, enforced: false, prefixes: {} }),
  ),
  'PUT /api/report-settings': writeCase('/api/report-settings', (_side, fresh) =>
    jsonRequest('PUT', '/api/report-settings', {
      company: fresh,
      cover: '',
      footer: '',
      sections: {},
    }),
  ),
  'PUT /api/report-settings/logo': writeCase('/api/report-settings', () => ({
    method: 'PUT',
    path: '/api/report-settings/logo',
    init: { method: 'PUT', body: logoForm() },
  })),
  'DELETE /api/report-settings/logo': writeCase('/api/report-settings', () => ({
    method: 'DELETE',
    path: '/api/report-settings/logo',
  })),
};

/**
 * The session's own routes beyond the API reference: a token never reaches them
 * (worker/auth/api-token.ts), so they are not in the registry, but each still
 * keeps two organizations apart. Every route the app answers under these
 * prefixes has a case (the first test below), the way every registry route has
 * one in CASES.
 */
const SESSION_ROUTE_PREFIXES = [
  '/api/users/me/organizations',
  '/api/users/me/identities',
  '/api/users/me/email',
  '/api/organization/sign-in',
  '/api/organization/preferences',
  '/api/organization/keys',
  '/api/organization/export',
  '/api/organization/deletion',
  '/api/organization/support-grants',
  '/api/platform',
  '/api/organization/billing',
  // The import review queue, the backup destinations, and the expiry
  // digest's setting — none opens to a token.
  '/api/imports',
  '/api/clients/:id/imports',
  '/api/backups',
  '/api/users/me/digest',
] as const;
/** Where only the writes are the session's own: a token may read these (worker/auth/api-token.ts). */
const SESSION_WRITE_PREFIXES = ['/api/users', '/api/invitations'] as const;
const SESSION_CASES: Readonly<Record<string, Case>> = {
  // The accounts and the invitations: a token reads them and never writes them.
  'DELETE /api/invitations/:id': PATH,
  'DELETE /api/users/:id': PATH,
  'DELETE /api/users/:id/sessions': PATH,
  'PATCH /api/users/:id': PATH,
  'POST /api/invitations/:id/resend': PATH,
  'POST /api/users/:id/password': PATH,
  'PATCH /api/users/me': ownCase(() =>
    jsonRequest('PATCH', '/api/users/me', { displayName: 'Isolation person' }),
  ),
  'PUT /api/users/me/avatar': ownCase(() => ({
    method: 'PUT',
    path: '/api/users/me/avatar',
    init: { method: 'PUT', body: logoForm() },
  })),
  'DELETE /api/users/me/avatar': ownCase(() => ({
    method: 'DELETE',
    path: '/api/users/me/avatar',
  })),
  'POST /api/users': writeCase('/api/users', (_side, fresh) =>
    jsonRequest('POST', '/api/users', {
      username: fresh.toLowerCase(),
      email: '',
      role: 'user',
      password: 'isolation-write-phrase-long-3',
      mustChangePassword: false,
    }),
  ),
  'POST /api/users/transfer': bodyCase(
    (_own, other) => jsonRequest('POST', '/api/users/transfer', { userId: other.member }),
    HTTP_STATUS.NOT_FOUND,
  ),
  // An invitation is a mail the test Worker cannot send; the limit it names is
  // checked first, so another organization's client is refused either way.
  'POST /api/invitations': bodyCase(
    (_own, other) =>
      jsonRequest('POST', '/api/invitations', {
        email: `borrowed-${crypto.randomUUID().slice(0, 8)}@example.test`,
        role: 'client',
        clientScope: other.client,
      }),
    HTTP_STATUS.BAD_REQUEST,
  ),
  'POST /api/users/me/password': ownCase(() =>
    jsonRequest('POST', '/api/users/me/password', {
      currentPassword: 'not-this-persons-phrase-1',
      newPassword: 'isolation-next-phrase-long-4',
    }),
  ),
  'DELETE /api/users/me/sessions': ownCase(() => ({
    method: 'DELETE',
    path: '/api/users/me/sessions',
  })),
  'DELETE /api/users/me/sessions/:id': ownCase(() => ({
    method: 'DELETE',
    path: `/api/users/me/sessions/${crypto.randomUUID()}`,
  })),
  'POST /api/users/me/mfa/setup': ownCase(() => jsonRequest('POST', '/api/users/me/mfa/setup', {})),
  'POST /api/users/me/mfa/enable': ownCase(() =>
    jsonRequest('POST', '/api/users/me/mfa/enable', { code: '000000' }),
  ),
  'POST /api/users/me/mfa/recovery-codes': ownCase(() =>
    jsonRequest('POST', '/api/users/me/mfa/recovery-codes', { code: '000000' }),
  ),
  'POST /api/users/me/mfa/disable': ownCase(() =>
    jsonRequest('POST', '/api/users/me/mfa/disable', { code: '000000' }),
  ),
  'POST /api/users/me/tokens': ownCase(() =>
    jsonRequest('POST', '/api/users/me/tokens', { name: 'isolation', scope: 'read' }),
  ),
  'DELETE /api/users/me/tokens/:id': ownCase(() => ({
    method: 'DELETE',
    path: `/api/users/me/tokens/${crypto.randomUUID()}`,
  })),
  'DELETE /api/users/:id/mfa': PATH,
  'DELETE /api/users/:id/tokens/:tokenId': bodyCase(
    (_own, other) => ({
      method: 'DELETE',
      path: `/api/users/${other.member}/tokens/${crypto.randomUUID()}`,
    }),
    HTTP_STATUS.NOT_FOUND,
  ),
  'GET /api/users/me/organizations': ownCase(() => ({
    method: 'GET',
    path: '/api/users/me/organizations',
  })),
  'POST /api/users/me/organizations/switch': bodyCase(
    (_own, other) =>
      jsonRequest('POST', '/api/users/me/organizations/switch', {
        organizationId: other.organization,
      }),
    HTTP_STATUS.NOT_FOUND,
  ),
  'DELETE /api/users/me/organizations/:id': bodyCase(
    (_own, other) => ({
      method: 'DELETE',
      path: `/api/users/me/organizations/${other.organization}`,
    }),
    HTTP_STATUS.NOT_FOUND,
  ),
  'GET /api/users/me/identities': ownCase(() => ({
    method: 'GET',
    path: '/api/users/me/identities',
  })),
  'DELETE /api/users/me/identities/:provider': ownCase(() => ({
    method: 'DELETE',
    path: '/api/users/me/identities/google',
  })),
  'POST /api/users/me/email/verification': ownCase(() => ({
    method: 'POST',
    path: '/api/users/me/email/verification',
  })),
  'PUT /api/organization/sign-in': writeCase('/api/organization', () =>
    jsonRequest('PUT', '/api/organization/sign-in', { trustProviderMfa: true }),
  ),
  'PUT /api/organization/preferences': writeCase('/api/organization', () =>
    jsonRequest('PUT', '/api/organization/preferences', { locale: 'en', currency: 'USD' }),
  ),
  'GET /api/organization/keys': ownCase(() => ({
    method: 'GET',
    path: '/api/organization/keys',
  })),
  'POST /api/organization/keys/rotate': writeCase('/api/organization/keys', () => ({
    method: 'POST',
    path: '/api/organization/keys/rotate',
  })),
  'GET /api/organization/export': LIST,
  'GET /api/organization/export.zip': LIST,
  'GET /api/organization/deletion': ownCase(() => ({
    method: 'GET',
    path: '/api/organization/deletion',
  })),
  'POST /api/organization/deletion': ownCase(() =>
    jsonRequest('POST', '/api/organization/deletion', { confirm: 'wrong-name' }),
  ),
  'DELETE /api/organization/deletion': ownCase(() => ({
    method: 'DELETE',
    path: '/api/organization/deletion',
  })),
  'GET /api/organization/support-grants': LIST,
  'POST /api/organization/support-grants': writeCase('/api/organization/support-grants', () =>
    jsonRequest('POST', '/api/organization/support-grants', {
      reason: 'Isolation check',
      durationHours: 4,
    }),
  ),
  'DELETE /api/organization/support-grants/:id': bodyCase(
    (_own, other) => ({
      method: 'DELETE',
      path: `/api/organization/support-grants/${other.organization}`,
    }),
    HTTP_STATUS.NOT_FOUND,
  ),
  // Platform administration is refused (403) to every non-default tenant organization.
  'GET /api/platform/organizations': ownCase(() => ({
    method: 'GET',
    path: '/api/platform/organizations',
  })),
  'GET /api/platform/organizations/:id': bodyCase(
    (_own, other) => ({ method: 'GET', path: `/api/platform/organizations/${other.organization}` }),
    HTTP_STATUS.FORBIDDEN,
  ),
  'GET /api/platform/organizations/:id/support': bodyCase(
    (_own, other) => ({
      method: 'GET',
      path: `/api/platform/organizations/${other.organization}/support`,
    }),
    HTTP_STATUS.FORBIDDEN,
  ),
  // The operator's notices reach every organization; a tenant's owner neither reads nor sends one.
  'GET /api/platform/notices': ownCase(() => ({ method: 'GET', path: '/api/platform/notices' })),
  'GET /api/platform/notices/audience': ownCase(() => ({
    method: 'GET',
    path: '/api/platform/notices/audience',
  })),
  'GET /api/platform/notices/:id': bodyCase(
    () => ({ method: 'GET', path: `/api/platform/notices/${crypto.randomUUID()}` }),
    HTTP_STATUS.FORBIDDEN,
  ),
  'POST /api/platform/notices/test': bodyCase(
    () => jsonRequest('POST', '/api/platform/notices/test', NOTICE_DRAFT),
    HTTP_STATUS.FORBIDDEN,
  ),
  'POST /api/platform/notices': bodyCase(
    () =>
      jsonRequest('POST', '/api/platform/notices', { ...NOTICE_DRAFT, id: crypto.randomUUID() }),
    HTTP_STATUS.FORBIDDEN,
  ),
  // Billing is off in this suite's Worker, so each answers that it is not set
  // up; none may name the other organization either way. The billing suites
  // hold Checkout and the portal to their own organization
  // (test/billing.test.ts) and the webhook to the one Stripe names
  // (test/billing-isolation.test.ts).
  'POST /api/organization/billing/checkout': ownCase(() =>
    jsonRequest('POST', '/api/organization/billing/checkout', { tier: 'pro', interval: 'month' }),
  ),
  'POST /api/organization/billing/plan/preview': ownCase(() =>
    jsonRequest('POST', '/api/organization/billing/plan/preview', {
      tier: 'business',
      interval: 'month',
    }),
  ),
  'POST /api/organization/billing/plan': ownCase(() =>
    jsonRequest('POST', '/api/organization/billing/plan', {
      tier: 'business',
      interval: 'month',
      staffSeats: 1,
      fieldSeats: 0,
      amountDue: 0,
      credit: 0,
      renewalAmount: null,
      prorationDate: 1,
    }),
  ),
  'POST /api/organization/billing/portal': ownCase(() => ({
    method: 'POST',
    path: '/api/organization/billing/portal',
  })),
  'GET /api/organization/billing/prices': ownCase(() => ({
    method: 'GET',
    path: '/api/organization/billing/prices',
  })),
  // The plans and policies are the server's configuration, the same for every
  // organization; the trial's one extension is the session's own
  // organization's.
  'GET /api/organization/billing/plans': ownCase(() => ({
    method: 'GET',
    path: '/api/organization/billing/plans',
  })),
  'POST /api/organization/billing/trial-extension': ownCase(() => ({
    method: 'POST',
    path: '/api/organization/billing/trial-extension',
  })),
  // The import review queue (migration 0124): each batch is one organization's
  // — the account-wide one in each estate names no client, so the guard places
  // it by its organization alone.
  'GET /api/imports': LIST,
  'POST /api/imports': writeCase('/api/imports', (_side, fresh) =>
    jsonRequest('POST', '/api/imports', {
      source: 'hudu-export',
      fileName: `${fresh}.zip`,
      asOf: '2026-11-02',
    }),
  ),
  'GET /api/imports/:id': PATH,
  'POST /api/imports/:id/rows': PATH,
  'POST /api/imports/:id/files': PATH,
  'POST /api/imports/:id/decide': PATH,
  'GET /api/clients/:id/imports': PATH,
  'POST /api/clients/:id/imports': PATH,
  // Backup destinations (migration 0125): listed, changed, tested, and run in
  // their own organization alone.
  'GET /api/backups': LIST,
  'POST /api/backups': writeCase('/api/backups', (_side, fresh) =>
    jsonRequest('POST', '/api/backups', backupInput(fresh)),
  ),
  'PATCH /api/backups/:id': PATH,
  'DELETE /api/backups/:id': PATH,
  'POST /api/backups/:id/test': PATH,
  'POST /api/backups/:id/run': PATH,
  'GET /api/backups/:id/runs': PATH,
  // The expiry digest's setting (migration 0126): the person's in the session's
  // organization; mail is off in this Worker, so turning it off is the change
  // made.
  'GET /api/users/me/digest': ownCase(() => ({ method: 'GET', path: '/api/users/me/digest' })),
  'PUT /api/users/me/digest': writeCase('/api/users/me/digest', () =>
    jsonRequest('PUT', '/api/users/me/digest', { frequency: 'off' }),
  ),
};

/** Every case: the registry's and the session's own. */
const ALL_CASES: Readonly<Record<string, Case>> = { ...CASES, ...SESSION_CASES };

/** A link's details left blank, as the form sends them. */
const LINK = {
  medium: 'cable',
  fiberMode: null,
  termination: 'rj45',
  dropId: null,
  ...BLANK_LINK_DETAILS,
  notes: '',
};

/**
 * The ids a route takes from its body or its query, beyond the path the guard
 * reads: each one sent with the organization's own path and the other
 * organization's id, and the status it must be refused with.
 */
const BODY_CASES: Readonly<Record<string, BodyCase>> = {
  'POST /api/items/:id/stock to another organization’s stock place': bodyCase(
    (own, other) =>
      jsonRequest('POST', `/api/items/${own.item}/stock`, { stockPlaceId: other.stockPlace }),
    HTTP_STATUS.NOT_FOUND,
  ),
  'POST /api/properties/:id/checklists from another organization’s template': bodyCase(
    (own, other) =>
      jsonRequest('POST', `/api/properties/${own.property}/checklists`, {
        name: 'Borrowed',
        template: other.template,
      }),
    HTTP_STATUS.BAD_REQUEST,
  ),
  'POST /api/clients/:id/records of another organization’s custom type': bodyCase(
    (own, other) =>
      jsonRequest('POST', `/api/clients/${own.client}/records`, {
        kind: 'other',
        name: 'Borrowed layout',
        identifier: '',
        expiresOn: '',
        renewalNotes: '',
        customTypeId: other.customType,
        customValues: {},
      }),
    HTTP_STATUS.BAD_REQUEST,
  ),
  'POST /api/users limited to another organization’s client': bodyCase(
    (_own, other) =>
      jsonRequest('POST', '/api/users', {
        username: `borrowed-${crypto.randomUUID().slice(0, 8)}`,
        email: '',
        role: 'user',
        password: 'borrowed phrase long enough 1',
        mustChangePassword: false,
        clientScope: other.client,
      }),
    HTTP_STATUS.BAD_REQUEST,
  ),
  'PATCH /api/users/:id limited to another organization’s client': bodyCase(
    (own, other) => jsonRequest('PATCH', `/api/users/${own.member}`, { clientScope: other.client }),
    HTTP_STATUS.BAD_REQUEST,
  ),
  'PUT /api/annotations/:type/:id/responsible: another organization’s account': bodyCase(
    (own, other) =>
      jsonRequest('PUT', `/api/annotations/item/${own.item}/responsible`, {
        kind: 'account',
        id: other.member,
      }),
    HTTP_STATUS.NOT_FOUND,
  ),
  'POST /api/annotations/:type/:id/relationships to another organization’s device': bodyCase(
    (own, other) =>
      jsonRequest('POST', `/api/annotations/item/${own.item}/relationships`, {
        kind: 'depends_on',
        toType: 'item',
        toId: other.item,
        note: '',
      }),
    HTTP_STATUS.NOT_FOUND,
  ),
  'GET /api/annotations/:type/:id/candidates under another organization’s client': bodyCase(
    (own, other) => ({
      method: 'GET',
      path: `/api/annotations/item/${own.item}/candidates?q=${other.marker}&clientId=${other.client}`,
    }),
    HTTP_STATUS.NOT_FOUND,
  ),
  'GET /api/rooms/:id/move into another organization’s property': bodyCase(
    (own, other) => ({
      method: 'GET',
      path: `/api/rooms/${own.room}/move?propertyId=${other.property}`,
    }),
    HTTP_STATUS.NOT_FOUND,
  ),
  'POST /api/rooms/:id/move into another organization’s property': bodyCase(
    (own, other) =>
      jsonRequest('POST', `/api/rooms/${own.room}/move`, { propertyId: other.property }),
    HTTP_STATUS.NOT_FOUND,
  ),
  'GET /api/properties/:id/move to another organization’s client': bodyCase(
    (own, other) => ({
      method: 'GET',
      path: `/api/properties/${own.property}/move?clientId=${other.client}`,
    }),
    HTTP_STATUS.NOT_FOUND,
  ),
  'POST /api/properties/:id/move to another organization’s client': bodyCase(
    (own, other) =>
      jsonRequest('POST', `/api/properties/${own.property}/move`, { clientId: other.client }),
    HTTP_STATUS.NOT_FOUND,
  ),
  'POST /api/clients/:id/connections to another organization’s device': bodyCase(
    (own, other) =>
      jsonRequest('POST', `/api/clients/${own.client}/connections`, {
        a: { itemId: own.item, port: 6 },
        b: { itemId: other.item, port: 6 },
        ...LINK,
      }),
    HTTP_STATUS.BAD_REQUEST,
  ),
  'POST /api/clients/:id/power from another organization’s UPS': bodyCase(
    (own, other) =>
      jsonRequest('POST', `/api/clients/${own.client}/power`, {
        sourceItemId: other.ups,
        outlet: 3,
        fedItemId: own.ap,
      }),
    HTTP_STATUS.BAD_REQUEST,
  ),
  'POST /api/vlans/:id/reservations for another organization’s device': bodyCase(
    (own, other) =>
      jsonRequest('POST', `/api/vlans/${own.vlan}/reservations`, {
        address: '10.0.10.20',
        purpose: '',
        itemId: other.item,
        mac: '',
        notes: '',
      }),
    HTTP_STATUS.NOT_FOUND,
  ),
  'PATCH /api/ip-reservations/:id onto another organization’s device': bodyCase(
    (own, other) =>
      jsonRequest('PATCH', `/api/ip-reservations/${own.ipReservation}`, { itemId: other.item }),
    HTTP_STATUS.NOT_FOUND,
  ),
  'POST /api/racks/:id/items hanging off another organization’s port': bodyCase(
    (own, other) =>
      jsonRequest('POST', `/api/racks/${own.rack}/items`, {
        ...DEVICE,
        type: 'switch',
        name: 'Borrowed port',
        details: { portCount: 8 },
        portParentItemId: other.item,
        portParentPort: 1,
      }),
    HTTP_STATUS.BAD_REQUEST,
  ),
  'PATCH /api/items/:id with another organization’s supplier contact': bodyCase(
    (own, other) =>
      jsonRequest('PATCH', `/api/items/${own.item}`, { supplierContactId: other.contact }),
    HTTP_STATUS.BAD_REQUEST,
  ),
  'GET /api/resources/:type narrowed to another organization’s client': bodyCase(
    (_own, other) => ({
      method: 'GET',
      path: `/api/resources/devices?scope=client:${other.client}`,
    }),
    HTTP_STATUS.NOT_FOUND,
  ),
  'POST /api/pathways/:id/runs with another organization’s run': bodyCase(
    (own, other) =>
      jsonRequest('POST', `/api/pathways/${own.pathway}/runs`, { dropId: other.drop }),
    HTTP_STATUS.NOT_FOUND,
  ),
  'DELETE /api/pathways/:id/runs/:dropId of another organization’s run': bodyCase(
    (own, other) => ({ method: 'DELETE', path: `/api/pathways/${own.pathway}/runs/${other.drop}` }),
    HTTP_STATUS.NOT_FOUND,
  ),
  'POST /api/work-orders/:id/lines for another organization’s device': bodyCase(
    (own, other) =>
      jsonRequest('POST', `/api/work-orders/${own.workOrder}/lines`, {
        kind: 'item',
        subjectId: other.item,
      }),
    HTTP_STATUS.BAD_REQUEST,
  ),
  'PUT /api/attachments/:id/pins/:nodeType/:nodeId of another organization’s device': bodyCase(
    (own, other) =>
      jsonRequest('PUT', `/api/attachments/${own.plan}/pins/item/${other.item}`, {
        x: 0.5,
        y: 0.5,
      }),
    HTTP_STATUS.NOT_FOUND,
  ),
  'DELETE /api/attachments/:id/pins/:nodeType/:nodeId of another organization’s device': bodyCase(
    (own, other) => ({
      method: 'DELETE',
      path: `/api/attachments/${own.plan}/pins/item/${other.item}`,
    }),
    HTTP_STATUS.NOT_FOUND,
  ),
  'PATCH /api/annotations/:type/:id/tags/:tagId of another organization’s tag': bodyCase(
    (own, other) =>
      jsonRequest('PATCH', `/api/annotations/item/${own.item}/tags/${other.tag}`, {
        color: 'red',
      }),
    HTTP_STATUS.NOT_FOUND,
  ),
  'DELETE /api/annotations/:type/:id/tags/:tagId of another organization’s tag': bodyCase(
    (own, other) => ({
      method: 'DELETE',
      path: `/api/annotations/item/${own.item}/tags/${other.tag}`,
    }),
    HTTP_STATUS.NOT_FOUND,
  ),
  'DELETE /api/annotations/:type/:id/relationships/:relationshipId of another organization':
    bodyCase(
      (own, other) => ({
        method: 'DELETE',
        path: `/api/annotations/item/${own.item}/relationships/${other.relationship}`,
      }),
      HTTP_STATUS.NOT_FOUND,
    ),
  'DELETE /api/drops/:id/readings/:readingId of another organization’s run': bodyCase(
    (own, other) => ({
      method: 'DELETE',
      path: `/api/drops/${own.drop}/readings/${other.reading}`,
    }),
    HTTP_STATUS.NOT_FOUND,
  ),
  'POST /api/attachments/:id/revision replaying another organization’s file id': bodyCase(
    (own, other) => {
      const form = attachmentForm(pngHeader(LOGO_EDGE, LOGO_EDGE), 'revision.png', 'plan');
      form.set('id', other.plan);
      return {
        method: 'POST',
        path: `/api/attachments/${own.plan}/revision`,
        init: { method: 'POST', body: form },
      };
    },
    HTTP_STATUS.CONFLICT,
  ),
  'POST /api/properties/:id/dante-routes replaying another organization’s route id': bodyCase(
    (own, other) =>
      jsonRequest('POST', `/api/properties/${own.property}/dante-routes`, {
        id: other.danteRoute,
        txDevice: 'Borrowed',
        txChannel: '1',
        rxDevice: 'Borrowed',
        rxChannel: '1',
      }),
    HTTP_STATUS.CONFLICT,
  ),
  'POST /api/clients replaying another organization’s client id': bodyCase(
    (_own, other) => jsonRequest('POST', '/api/clients', { id: other.client, name: 'Borrowed' }),
    HTTP_STATUS.CONFLICT,
  ),
  'POST /api/stock-places replaying another organization’s place id': bodyCase(
    (_own, other) =>
      jsonRequest('POST', '/api/stock-places', {
        id: other.stockPlace,
        name: 'Borrowed',
        kind: 'van',
        notes: '',
      }),
    HTTP_STATUS.CONFLICT,
  ),
  'POST /api/presets replaying another organization’s preset id': bodyCase(
    (_own, other) =>
      jsonRequest('POST', '/api/presets', {
        id: other.preset,
        name: `Borrowed ${crypto.randomUUID().slice(0, 8)}`,
        type: 'switch',
        make: '',
        model: '',
        details: { portCount: 8 },
      }),
    HTTP_STATUS.CONFLICT,
  ),
  'POST /api/custom-types replaying another organization’s type id': bodyCase(
    (_own, other) =>
      jsonRequest('POST', '/api/custom-types', {
        id: other.customType,
        name: `Borrowed ${crypto.randomUUID().slice(0, 8)}`,
        target: 'item',
        fields: [{ key: 'code', label: 'Code', kind: 'text', required: false, options: [] }],
      }),
    HTTP_STATUS.CONFLICT,
  ),
  'POST /api/checklist-templates replaying another organization’s template id': bodyCase(
    (_own, other) =>
      jsonRequest('POST', '/api/checklist-templates', {
        id: other.template,
        name: `Borrowed ${crypto.randomUUID().slice(0, 8)}`,
        steps: [{ text: 'Borrowed step' }],
      }),
    HTTP_STATUS.CONFLICT,
  ),
};

/** The record a route group's `:id` names, of an estate. */
const GROUP_RECORD: Readonly<Record<string, keyof Omit<Estate, 'marker' | 'hookPath'>>> = {
  clients: 'client',
  properties: 'property',
  rooms: 'room',
  racks: 'rack',
  items: 'item',
  drops: 'drop',
  pathways: 'pathway',
  contacts: 'contact',
  articles: 'article',
  records: 'record',
  service: 'serviceEntry',
  connections: 'connection',
  'port-groups': 'portGroup',
  stacks: 'stack',
  power: 'feed',
  vlans: 'vlan',
  'ip-reservations': 'ipReservation',
  circuits: 'circuit',
  wlans: 'wlan',
  photos: 'photo',
  attachments: 'plan',
  floors: 'floor',
  shapes: 'shape',
  checklists: 'checklist',
  'checklist-items': 'checklistItem',
  'work-orders': 'workOrder',
  'work-order-lines': 'workOrderLine',
  signoffs: 'signoff',
  snapshots: 'snapshot',
  'dante-routes': 'danteRoute',
  'service-requests': 'serviceRequest',
  views: 'view',
  reservations: 'rackReservation',
  notes: 'note',
  presets: 'preset',
  'custom-types': 'customType',
  'checklist-templates': 'template',
  'stock-places': 'stockPlace',
  webhooks: 'webhook',
  users: 'member',
  invitations: 'invitation',
  'recycle-bin': 'binEntry',
  changes: 'change',
  annotations: 'item',
  imports: 'importBatch',
  backups: 'backup',
};
/** The other parameters a route path names, of an estate. */
const PARAM_RECORD: Readonly<Record<string, keyof Omit<Estate, 'marker' | 'hookPath'>>> = {
  tagId: 'tag',
  relationshipId: 'relationship',
  readingId: 'reading',
  dropId: 'drop',
  nodeId: 'item',
};
/** The kinds a typed parameter is filled with. */
const PARAM_WORD: Readonly<Record<string, string>> = { type: 'item', nodeType: 'item' };
const ALTERNATIVES = /^:(?<name>\w+)\{(?<options>[\w|-]+)\}$/u;
const PARAMETER = /^:(?<name>\w+)$/u;

/** Every concrete path of a route pattern, its ids taken from `estate`: one per alternative it allows. */
function pathsOf(pattern: string, estate: Estate): string[] {
  let paths = [''];
  let group = '';
  for (const segment of pattern.split('/').slice(1)) {
    const choice = ALTERNATIVES.exec(segment)?.groups;
    if (choice !== undefined) {
      const options = (choice['options'] ?? '').split('|');
      paths = paths.flatMap((path) => options.map((option) => `${path}/${option}`));
      continue;
    }
    const name = PARAMETER.exec(segment)?.groups?.['name'];
    if (name === undefined) {
      group = segment;
      paths = paths.map((path) => `${path}/${segment}`);
      continue;
    }
    paths = paths.map((path) => {
      const kind = path.split('/').at(-1) ?? group;
      const word = PARAM_WORD[name];
      if (word !== undefined) {
        return `${path}/${word}`;
      }
      const record =
        name === 'id' ? (GROUP_RECORD[kind] ?? GROUP_RECORD[group]) : PARAM_RECORD[name];
      if (record === undefined) {
        throw new Error(`No record fills :${name} in ${pattern}`);
      }
      return `${path}/${estate[record]}`;
    });
  }
  return paths;
}

/** The reads a LIST route answers with, the queries it needs filled in. */
function listPaths(pattern: string, other: Estate): string[] {
  if (pattern.includes(':type')) {
    return RESOURCE_TYPES.map((type) => pattern.replace(':type', type));
  }
  const query: Readonly<Record<string, string>> = {
    '/api/search': `?q=${other.marker}`,
    '/api/label-match': `?q=${other.marker}-D1&confidence=95`,
    '/api/sync/manifest': `?since=${SINCE}`,
  };
  return [`${pattern}${query[pattern] ?? ''}`];
}

let alpha: Side;
let zeta: Side;

/** Send a request as one side; the reply's status and text. */
async function send(side: Side, request: Request): Promise<{ status: number; text: string }> {
  const response = await call(request.path, {
    ...(request.init ?? { method: request.method }),
    cookie: side.tenant.cookie,
  });
  return { status: response.status, text: await response.text() };
}

/**
 * A reply without the time and status of each webhook's last delivery. An
 * organization's own earlier writes are still being delivered to its webhook
 * while the other organization writes, so those two move by themselves.
 */
function settled(text: string): string {
  return text.replaceAll(/"lastDeliveryAt":[^,]+,"lastStatus":[^,]+,/gu, '');
}

/** What of `other` a reply names: its ids, and its marker in any case. */
function leaked(text: string, other: Estate): string[] {
  const lower = text.toLowerCase();
  return [
    ...estateIds(other).filter((id) => text.includes(id)),
    ...(lower.includes(other.marker.toLowerCase()) ? [other.marker] : []),
  ];
}

beforeAll(async () => {
  const ownTenant = await createTenant('alpha', OWN_PASSWORD);
  const otherTenant = await createTenant('zeta', OTHER_PASSWORD);
  alpha = { tenant: ownTenant, estate: await buildEstate(ownTenant.api, 'Alpha') };
  zeta = { tenant: otherTenant, estate: await buildEstate(otherTenant.api, 'Zeta') };
  // Only one of them has a logo, so the other's logo route must not answer with it.
  await zeta.tenant.api('/api/report-settings/logo', {
    method: 'PUT',
    body: logoForm(),
  });
});

/** The two directions every case is asked in. */
function directions(): [Side, Side][] {
  return [
    [alpha, zeta],
    [zeta, alpha],
  ];
}

describe('the isolation suite', () => {
  it('has a case for every route of the API reference, and none for a route that is gone', () => {
    const routes = [...ROUTE_DOCS.keys()].toSorted();
    const cases = Object.keys(CASES).toSorted();
    expect({
      missing: routes.filter((route) => !cases.includes(route)),
      stale: cases.filter((case_) => !routes.includes(case_)),
    }).toEqual({ missing: [], stale: [] });
  });

  it('has a case for every session-only route of the identity block, and none for a route that is gone', () => {
    const routes = [
      ...new Set(
        app.routes
          .filter(
            (route) =>
              route.method !== 'ALL' &&
              (SESSION_ROUTE_PREFIXES.some((prefix) => route.path.startsWith(prefix)) ||
                (route.method !== 'GET' &&
                  SESSION_WRITE_PREFIXES.some((prefix) => route.path.startsWith(prefix)))),
          )
          .map((route) => `${route.method} ${route.path}`),
      ),
    ].toSorted();
    const cases = Object.keys(SESSION_CASES).toSorted();
    expect({
      missing: routes.filter((route) => !cases.includes(route)),
      stale: cases.filter((case_) => !routes.includes(case_)),
    }).toEqual({ missing: [], stale: [] });
  });

  it('answers every route addressed by another organization’s ids with the missing-record 404', async () => {
    const answered: string[] = [];
    for (const [key, entry] of Object.entries(ALL_CASES)) {
      if (entry.kind !== 'path') {
        continue;
      }
      const { method, pattern } = routeOf(key);
      for (const [me, other] of directions()) {
        for (const path of pathsOf(pattern, other.estate)) {
          const init: ApiInit = method === 'GET' ? {} : { method, json: {} };
          const { status, text } = await send(me, { method, path, init });
          const named = leaked(text, other.estate);
          if (status !== HTTP_STATUS.NOT_FOUND || named.length > 0) {
            answered.push(`${method} ${path} as ${me.estate.marker}: ${String(status)} ${text}`);
          }
        }
      }
    }
    expect(answered).toEqual([]);
  });

  it('answers the same route about its own records, so the 404 above is the guard’s and not a typo', async () => {
    for (const [me] of directions()) {
      const { status } = await send(me, { method: 'GET', path: `/api/items/${me.estate.item}` });
      expect(status).toBe(HTTP_STATUS.OK);
    }
  });

  it('reads none of the other organization’s records in any list, setting, or export', async () => {
    const answered: string[] = [];
    for (const [key, entry] of Object.entries(ALL_CASES)) {
      if (entry.kind !== 'list') {
        continue;
      }
      const pattern = key.split(' ', 2)[1] ?? '';
      for (const [me, other] of directions()) {
        for (const path of listPaths(pattern, other.estate)) {
          const { status, text } = await send(me, { method: 'GET', path });
          const named = leaked(text, other.estate);
          if (named.length > 0 || status === HTTP_STATUS.INTERNAL_SERVER_ERROR) {
            answered.push(
              `GET ${path} as ${me.estate.marker}: ${String(status)} names ${named.join(', ')}`,
            );
          }
        }
      }
    }
    expect(answered).toEqual([]);
  });

  it('changes nothing the other organization reads when one changes its own settings and library', async () => {
    const changed: string[] = [];
    for (const [key, entry] of Object.entries(ALL_CASES)) {
      if (entry.kind !== 'write') {
        continue;
      }
      for (const [me, other] of directions()) {
        const before = await send(other, { method: 'GET', path: entry.seenAt });
        const fresh = `Fresh${crypto.randomUUID().slice(0, 8)}`;
        const request = entry.write(me, fresh);
        const { status } = await send(me, request);
        const after = await send(other, { method: 'GET', path: entry.seenAt });
        const differs = settled(after.text) !== settled(before.text);
        if (status >= HTTP_STATUS.BAD_REQUEST || differs) {
          changed.push(
            `${key} as ${me.estate.marker}: ${String(status)}, ${entry.seenAt} changed: ${String(differs)}`,
          );
        }
      }
    }
    expect(changed).toEqual([]);
  });

  it('answers the person’s own routes with nothing of the other organization', async () => {
    const answered: string[] = [];
    for (const [key, entry] of Object.entries(ALL_CASES)) {
      if (entry.kind !== 'own') {
        continue;
      }
      for (const [me, other] of directions()) {
        const { status, text } = await send(me, entry.request(me));
        const named = leaked(text, other.estate);
        if (named.length > 0 || status === HTTP_STATUS.INTERNAL_SERVER_ERROR) {
          answered.push(
            `${key} as ${me.estate.marker}: ${String(status)} names ${named.join(', ')}`,
          );
        }
      }
    }
    expect(answered).toEqual([]);
  });

  it('refuses every id of the other organization sent in a body or a query', async () => {
    const accepted: string[] = [];
    const cases: [string, BodyCase][] = [
      ...Object.entries(ALL_CASES).filter(
        (pair): pair is [string, BodyCase] => pair[1].kind === 'body',
      ),
      ...Object.entries(BODY_CASES),
    ];
    for (const [name, entry] of cases) {
      for (const [me, other] of directions()) {
        const request = entry.request(me.estate, other.estate);
        const { status, text } = await send(me, request);
        const named = leaked(text, other.estate);
        if (status !== entry.status || named.length > 0) {
          accepted.push(`${name} as ${me.estate.marker}: ${String(status)} ${text}`);
        }
      }
    }
    expect(accepted).toEqual([]);
  });
});

/** The route groups the app addresses by a record's id: `clients` of `/api/clients/:id/tree`. */
function groupsById(): string[] {
  const groups = app.routes.flatMap((route) => {
    const [root, api, group = '', id = ''] = route.path.split('/');
    if (route.method === 'ALL' || root !== '' || api !== 'api' || !id.startsWith(':id')) {
      return [];
    }
    return ALTERNATIVES.exec(group)?.groups?.['options']?.split('|') ?? [group];
  });
  return [...new Set(groups)].toSorted();
}

describe('the tenant guard fails closed', () => {
  it('places every route group addressed by a record’s id, or names why it does not', async () => {
    const groups = groupsById();
    expect(groups).toContain('dante-routes');
    const unplaced: string[] = [];
    for (const group of groups) {
      const placed = await placeOfRequest(env.DB, `/api/${group}/${crypto.randomUUID()}`);
      if (placed.kind === 'unplaced') {
        unplaced.push(group);
      }
    }
    expect(unplaced).toEqual([...UNPLACED_GROUPS.keys()].toSorted());
  });

  it('refuses a record of a group nobody listed to every account, the owner included', async () => {
    const bare = new Hono<AppEnv>();
    bare.onError(handleError);
    bare.use('*', requestContext, withConfig, requireSession, enforceClientScope);
    bare.get('/api/unlisted/:id', (c) => c.json({ reached: c.req.param('id') }));
    bare.get('/api/unlisted', (c) => c.json({ reached: 'the list' }));
    const headers = { Cookie: `${SESSION_COOKIE_NAME}=${alpha.tenant.cookie}` };
    const listed = await bare.request('https://map.test/api/unlisted', { headers }, env);
    expect(listed.status).toBe(HTTP_STATUS.OK);
    const byId = await bare.request(
      `https://map.test/api/unlisted/${crypto.randomUUID()}`,
      { headers },
      env,
    );
    expect(byId.status).toBe(HTTP_STATUS.NOT_FOUND);
    expect(await byId.text()).not.toContain('reached');
  });
});
