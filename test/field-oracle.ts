// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

// What a field seat may do, written once from the approved list as plain route
// templates, for the tests that hold the boundary to it: the property test of
// `fieldSeatMay` (shared/field-seat.test.ts) and the walk over every route of
// the Worker (test/field-seats.test.ts). It shares no code or pattern with
// shared/field-seat.ts: templates are matched segment by segment, so a widened
// regex there disagrees with this somewhere.

/** The writes a field seat may make: capture, nothing else. */
export const CAPTURE_TEMPLATES: readonly string[] = [
  ...['clients', 'properties', 'rooms', 'racks', 'items', 'drops'].map(
    (node) => `POST /api/${node}/:id/photos`,
  ),
  'PATCH /api/photos/:id',
  'POST /api/rooms/:id/drops',
  'POST /api/rooms/:id/drops/batch',
  'PATCH /api/drops/:id',
  'POST /api/drops/:id/readings',
  'POST /api/drops/:id/attachments',
  ...['properties', 'rooms', 'racks'].map((node) => `POST /api/${node}/:id/items`),
  'PATCH /api/items/:id',
  ...['properties', 'rooms', 'racks', 'items', 'drops'].map(
    (node) => `POST /api/${node}/:id/nfc-tags`,
  ),
  'POST /api/properties/:id/checklists',
  'POST /api/checklists/:id/items',
  'POST /api/checklists/:id/signoff',
  'PATCH /api/checklist-items/:id',
  'POST /api/work-orders/:id/signoff',
  'POST /api/properties/:id/audit-walk',
  'POST /api/properties/:id/audit-walk/verify',
  'POST /api/properties/:id/audit-walk/finish',
];

/** The reads a field seat is refused: what runs the organization, never the map. */
export const REFUSED_READ_TEMPLATES: readonly string[] = [
  '/api/export',
  '/api/resources/:id/export.csv',
  '/api/resources/:id/export.xlsx',
  '/api/users',
  '/api/users/:id/exposure',
  '/api/users/:id/exposure.csv',
  '/api/invitations',
  '/api/audit/**',
  '/api/webhooks/**',
  '/api/organization/billing/**',
  '/api/organization/keys/**',
  '/api/organization/export',
  '/api/organization/export.zip',
  '/api/organization/deletion',
  '/api/organization/support-grants/**',
  '/api/platform/**',
  '/api/openapi.json',
];

const TOKENS_TEMPLATE = '/api/users/:id/tokens/**';
const OWN_ACCOUNT_TEMPLATE = '/api/users/me/**';
export const READ_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD']);

/** Whether a path fits a template: `:id` is one non-empty segment, a trailing `**` any rest. */
function fits(template: string, path: string): boolean {
  const want = template.split('/');
  const have = path.split('/');
  for (const [index, part] of want.entries()) {
    if (part === '**') {
      return true;
    }
    const segment = have[index];
    if (segment === undefined || (part === ':id' ? segment === '' : segment !== part)) {
      return false;
    }
  }
  return have.length === want.length;
}

/** What the approved list says of a request: may a field seat make it? */
export function fieldOracle(method: string, path: string): boolean {
  if (fits(TOKENS_TEMPLATE, path)) {
    return false;
  }
  if (fits(OWN_ACCOUNT_TEMPLATE, path)) {
    return true;
  }
  if (READ_METHODS.has(method)) {
    return !REFUSED_READ_TEMPLATES.some((template) => fits(template, path));
  }
  return CAPTURE_TEMPLATES.some((entry) => {
    const [verb = '', template = ''] = entry.split(' ');
    return verb === method && fits(template, path);
  });
}
