// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { tOpenApi } from './i18n.ts';
// The groups the API reference lists its operations under, in the order the
// page shows them. Every route in the registry names exactly one.

export const TAGS = [
  { name: 'System', description: tOpenApi('openapi.tags.whether_the_service_is_up_and') },
  {
    name: 'Accounts',
    description: tOpenApi('openapi.tags.your_own_account_its_picture_and'),
  },
  { name: 'Clients', description: tOpenApi('openapi.tags.the_companies_you_document_and_their') },
  { name: 'Properties', description: tOpenApi('openapi.tags.a_client_s_sites_buildings_offices') },
  { name: 'Rooms', description: tOpenApi('openapi.tags.rooms_within_a_property_nested_as') },
  { name: 'Racks', description: tOpenApi('openapi.tags.racks_in_a_room_their_device') },
  {
    name: 'Devices',
    description: tOpenApi('openapi.tags.every_piece_of_equipment_switches_panels'),
  },
  {
    name: 'Cable runs',
    description: tOpenApi('openapi.tags.cable_runs_their_test_readings_and'),
  },
  {
    name: 'Links and power',
    description: tOpenApi('openapi.tags.port_to_port_links_lag_and'),
  },
  {
    name: 'Photos and files',
    description: tOpenApi('openapi.tags.photos_and_attached_files_on_any'),
  },
  {
    name: 'Plans and map',
    description: tOpenApi('openapi.tags.floor_plans_the_shapes_drawn_on'),
  },
  {
    name: 'Reports and exports',
    description: tOpenApi('openapi.tags.reports_spreadsheets_the_full_export_and'),
  },
  {
    name: 'Notes and annotations',
    description: tOpenApi('openapi.tags.notes_tags_who_is_responsible_relationships'),
  },
  {
    name: 'Network',
    description: tOpenApi('openapi.tags.vlans_ip_reservations_circuits_and_wireless'),
  },
  {
    name: 'Contacts and knowledge',
    description: tOpenApi('openapi.tags.contacts_articles_records_and_service_entries'),
  },
  {
    name: 'Stock and catalog',
    description: tOpenApi('openapi.tags.stock_places_custom_device_types_and'),
  },
  {
    name: 'Checklists and work orders',
    description: tOpenApi('openapi.tags.checklist_templates_checklists_work_orders_sign'),
  },
  {
    name: 'Search and views',
    description: tOpenApi('openapi.tags.search_the_resource_tables_the_overview'),
  },
  {
    name: 'Administration',
    description: tOpenApi('openapi.tags.the_audit_log_webhooks_the_recycle'),
  },
  {
    name: 'MCP server',
    description: tOpenApi('openapi.tags.the_read_only_mcp_server_a'),
  },
] as const;

export type TagName = (typeof TAGS)[number]['name'];
