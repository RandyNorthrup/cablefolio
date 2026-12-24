// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import {
  ATTENTION_ROW_LIMIT,
  GEOCODE_LOOKUPS_PER_HOUR,
  OFFLINE_BUNDLE_MEDIA_LIMIT,
  RESOURCE_PAGE_SIZE,
  RESOURCE_PAGE_SIZE_MAX,
  SEARCH_RESULT_LIMIT,
  SHOW_ARCHIVED_PARAM,
  SHOW_ARCHIVED_VALUE,
  SYNC_MANIFEST_LIMIT,
} from '../../../shared/constants.ts';
import { namingSchemeInputSchema, namingSchemeSchema } from '../../../shared/naming.ts';
import { addressQuerySchema, addressSuggestionsSchema } from '../../../shared/schemas/address.ts';
import { attentionSchema } from '../../../shared/schemas/attention.ts';
import { timestampSchema } from '../../../shared/schemas/common.ts';
import { overviewSchema } from '../../../shared/schemas/overview.ts';
import {
  RESOURCE_PARAM,
  RESOURCE_TYPES,
  resourcePageSchema,
} from '../../../shared/schemas/resources.ts';
import {
  labelMatchQuerySchema,
  labelMatchResponseSchema,
  searchQuerySchema,
  searchResponseSchema,
} from '../../../shared/schemas/search.ts';
import { offlineBundleSchema, syncManifestSchema } from '../../../shared/schemas/sync.ts';
import {
  topologyViewEnvelopeSchema,
  topologyViewInputSchema,
  topologyViewListSchema,
  topologyViewPatchSchema,
} from '../../../shared/schemas/topology-view.ts';
import { COLUMNS_PARAM } from '../../../shared/table-columns.ts';
import { XLSX_CONTENT_TYPE } from '../../office/xlsx.ts';
import { MEDIA_TYPE } from '../constants.ts';
import { tOpenApi } from '../i18n.ts';
import { created, file, json, jsonBody, noContent, type RouteDocs } from '../route-doc.ts';

// worker/routes/{search,sync,overview,naming,topology-views,geocode,resources}.ts, each mounted at /api.

/** `?archived=1`: archived clients and properties too; left out otherwise. */
const showArchived = z.optional(
  z
    .literal(SHOW_ARCHIVED_VALUE)
    .check(z.describe('`1` to include archived clients and properties, left out otherwise')),
);

/** What an account limited to one client gets from an estate-wide read. */
const LIMITED_SEES_OWN = 'An account limited to one client sees its client’s alone.';

/** The scope, filters, and sort every Resources route reads (worker/routes/resources.ts `commonOptions`). */
const resourceQuery = {
  [RESOURCE_PARAM.scope]: z.optional(
    z
      .string()
      .check(
        z.describe('`client:<id>` or `property:<id>` to narrow the table; ignored when malformed'),
      ),
  ),
  [RESOURCE_PARAM.archived]: showArchived,
  [RESOURCE_PARAM.filters]: z.optional(
    z
      .string()
      .check(
        z.describe(
          'A JSON object of column key to the text the cell must contain; ignored when malformed',
        ),
      ),
  ),
  [RESOURCE_PARAM.sort]: z.optional(
    z
      .string()
      .check(z.describe('The column key to sort by; an unknown key keeps the default order')),
  ),
  [RESOURCE_PARAM.dir]: z.optional(
    z.enum(['asc', 'desc']).check(z.describe('The sort direction; ascending unless `desc`')),
  ),
};

/** The column pick every table download takes (worker/http/table-columns.ts). */
const columnsQuery = {
  [COLUMNS_PARAM]: z.optional(
    z
      .string()
      .check(
        z.describe(
          'Comma-separated column headings to carry, in that order; a heading the table lacks is refused (400). Every column when absent',
        ),
      ),
  ),
};

/** What a Resources download carries, shared by the CSV and the workbook. */
const RESOURCE_EXPORT = `Every row matching the table’s scope, filters, and sort (not one page), headed as the table is. \`type\` is one of ${RESOURCE_TYPES.join(', ')}. ${LIMITED_SEES_OWN}`;

export const searchViewDocs: RouteDocs = {
  'GET /api/search': {
    tag: 'Search and views',
    summary: tOpenApi('openapi.search_views.search_everything'),
    description: `Every node whose names, addresses, serials, IPs, port labels, details, extras, cable run labels, or notes contain the text, each with the matched field and the path down to it; ${String(SEARCH_RESULT_LIMIT)} at most, \`truncated\` when more matched. Archived records are found and marked. ${LIMITED_SEES_OWN}`,
    query: z.object({ q: searchQuerySchema.check(z.describe('The text to find')) }),
    reply: json('SearchResponse', searchResponseSchema),
  },
  'GET /api/label-match': {
    tag: 'Search and views',
    summary: tOpenApi('openapi.search_views.match_text_read_off_a_label'),
    description: `The records the text read off a sticker names, by serial, MAC, short ID, or cable ID: one match, a pick list, or none. Each says how strongly it matched and whether it was found in the property of the record named in \`at\`, in its client, or elsewhere. ${LIMITED_SEES_OWN}`,
    query: z.object({
      q: labelMatchQuerySchema.shape.q.check(z.describe('The text read off the label')),
      at: z.optional(
        z
          .string()
          .check(
            z.describe(
              'The record the reader was opened on, as `<type>:<id>` (for example `item:<id>`)',
            ),
          ),
      ),
      confidence: z.optional(
        labelMatchQuerySchema.shape.confidence.check(
          z.describe('How sure the reader was of the text, 0 to 100; 0 when absent'),
        ),
      ),
    }),
    reply: json('LabelMatchResponse', labelMatchResponseSchema),
  },
  'GET /api/sync/manifest': {
    tag: 'Search and views',
    summary: tOpenApi('openapi.search_views.list_what_has_changed_since_a'),
    description: `For a device refreshing what it keeps offline: \`changed\` (every client, property, room, rack, device, drop, VLAN, contact, and checklist whose row moved, by version), \`deleted\` (each node a delete removed; a cascade reports its root), \`touched\` (nodes something under them changed on without moving their own row: a note, photo, file, link, or power feed), and \`at\`, the server’s clock, to send as the next \`since\`. \`truncated\` past ${String(SYNC_MANIFEST_LIMIT)} of any of them: ask again from \`at\`. ${LIMITED_SEES_OWN}`,
    query: z.object({
      since: timestampSchema.check(z.describe('The `at` of the last manifest (an ISO timestamp)')),
    }),
    reply: json('SyncManifest', syncManifestSchema),
  },
  'GET /api/properties/:id/offline': {
    tag: 'Search and views',
    summary: tOpenApi('openapi.search_views.get_one_property_whole_for_keeping'),
    description: `The property, its client and path, the room tree with racks, devices, and runs, plus its records, custom types, VLANs, contacts, checklists with their steps and sign-offs, notes, the client’s pinned flags, the links and power feeds with both ends in the property, photo and file metadata (never bytes; at most ${String(OFFLINE_BUNDLE_MEDIA_LIMIT)} of each, \`truncated\` past that), which devices have credentials stored and whether access codes are, and its audit walk. No credential, access code, or token value is in it.`,
    reply: json('OfflineBundle', offlineBundleSchema),
  },
  'GET /api/overview': {
    tag: 'Search and views',
    summary: tOpenApi('openapi.search_views.get_the_dashboard_s_figures'),
    description: `Counts across every client: properties, devices by type, drops by cable type, cable length, switch ports, rack units, PoE watts in use against what is declared, changes per half hour for the last 31 days, and how much is missing a detail (\`gaps\`). ${LIMITED_SEES_OWN}`,
    query: z.object({ [SHOW_ARCHIVED_PARAM]: showArchived }),
    reply: json('Overview', overviewSchema),
  },
  'GET /api/attention': {
    tag: 'Search and views',
    summary: tOpenApi('openapi.search_views.list_the_records_behind_needs_attention'),
    description: `The first ${String(ATTENTION_ROW_LIMIT)} of each gap the dashboard counts, with the total: devices without an IP, warranties ending or ended, devices past end of support, runs with no far end or no length, properties without an address or that the map could not place, and client records expiring or expired; each with the path down to where it sits. ${LIMITED_SEES_OWN}`,
    query: z.object({ [SHOW_ARCHIVED_PARAM]: showArchived }),
    reply: json('Attention', attentionSchema),
  },
  'GET /api/naming': {
    tag: 'Administration',
    summary: tOpenApi('openapi.search_views.get_the_naming_scheme'),
    description: tOpenApi('openapi.search_views.the_account_s_short_id_scheme'),
    reply: json('NamingScheme', namingSchemeSchema),
  },
  'PUT /api/naming': {
    tag: 'Administration',
    summary: tOpenApi('openapi.search_views.replace_the_naming_scheme'),
    description: tOpenApi('openapi.search_views.admin_or_owner_only_and_only'),
    body: jsonBody(namingSchemeInputSchema),
    reply: json('NamingScheme', namingSchemeSchema),
  },
  'GET /api/clients/:id/views': {
    tag: 'Search and views',
    summary: tOpenApi('openapi.search_views.list_a_client_s_saved_topology'),
    description: tOpenApi('openapi.search_views.every_saved_view_of_the_client'),
    reply: json('TopologyViewList', topologyViewListSchema),
  },
  'POST /api/clients/:id/views': {
    tag: 'Search and views',
    summary: tOpenApi('openapi.search_views.save_a_topology_view'),
    description: tOpenApi('openapi.search_views.its_property_and_rooms_must_be'),
    body: jsonBody(topologyViewInputSchema),
    reply: created('TopologyViewEnvelope', topologyViewEnvelopeSchema),
  },
  'PATCH /api/views/:id': {
    tag: 'Search and views',
    summary: tOpenApi('openapi.search_views.edit_a_saved_topology_view'),
    description: tOpenApi('openapi.search_views.change_its_name_scope_filters_or'),
    body: jsonBody(topologyViewPatchSchema),
    reply: json('TopologyViewEnvelope', topologyViewEnvelopeSchema),
  },
  'DELETE /api/views/:id': {
    tag: 'Search and views',
    summary: tOpenApi('openapi.search_views.remove_a_saved_topology_view'),
    reply: noContent(),
  },
  'GET /api/geocode/address': {
    tag: 'Search and views',
    summary: tOpenApi('openapi.search_views.suggest_addresses'),
    description: `Address suggestions for the property form, each with line 1, city, region, and postal code, looked up through Mapbox. 503 \`address_lookup_unavailable\` when no Mapbox token is configured (leave the field a plain input); ${String(GEOCODE_LOOKUPS_PER_HOUR)} lookups an hour per account.`,
    query: z.object({ q: addressQuerySchema.check(z.describe('The address typed so far')) }),
    reply: json('AddressSuggestions', addressSuggestionsSchema),
  },
  'GET /api/resources/:type/export.csv': {
    tag: 'Reports and exports',
    summary: tOpenApi('openapi.search_views.download_a_resources_table_as_csv'),
    description: `${RESOURCE_EXPORT} UTF-8 with a byte-order mark.`,
    query: z.object({ ...resourceQuery, ...columnsQuery }),
    reply: file(MEDIA_TYPE.csv, 'The table as CSV, as an attachment named for the type'),
  },
  'GET /api/resources/:type/export.xlsx': {
    tag: 'Reports and exports',
    summary: tOpenApi('openapi.search_views.download_a_resources_table_as_an'),
    description: `${RESOURCE_EXPORT} Text stays text, numbers are numbers, and the header is bold, frozen, and filtered.`,
    query: z.object({ ...resourceQuery, ...columnsQuery }),
    reply: file(XLSX_CONTENT_TYPE, 'The table as a workbook, as an attachment named for the type'),
  },
  'GET /api/resources/:type': {
    tag: 'Search and views',
    summary: tOpenApi('openapi.search_views.get_one_page_of_a_resources'),
    description: `\`type\` is one of ${RESOURCE_TYPES.join(', ')}; any other is a 404. Rows of text cells by column key, with the links of the cells that link, the total matching, and the page; the Worker scopes, filters, sorts, and pages, so a device downloads one page rather than the estate. ${LIMITED_SEES_OWN} A scope under another client is a 404.`,
    query: z.object({
      ...resourceQuery,
      [RESOURCE_PARAM.page]: z.optional(
        z.int().check(z.describe('The page, counted from 0; 0 when absent or not a number')),
      ),
      [RESOURCE_PARAM.pageSize]: z.optional(
        z
          .int()
          .check(
            z.describe(
              `Rows a page, ${String(RESOURCE_PAGE_SIZE)} by default, kept within 1 to ${String(RESOURCE_PAGE_SIZE_MAX)}`,
            ),
          ),
      ),
    }),
    reply: json('ResourcePage', resourcePageSchema),
  },
};
