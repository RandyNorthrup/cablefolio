// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  danteImportInputSchema,
  danteImportResultSchema,
  danteRouteEnvelopeSchema,
  danteRouteInputSchema,
  danteRouteListSchema,
  danteRoutePatchSchema,
} from '../../../shared/dante.ts';
import {
  circuitEnvelopeSchema,
  circuitInputSchema,
  circuitListSchema,
  circuitPatchSchema,
} from '../../../shared/schemas/circuit.ts';
import {
  ipReservationEnvelopeSchema,
  ipReservationInputSchema,
  ipReservationPatchSchema,
  subnetUsageResponseSchema,
} from '../../../shared/schemas/ip.ts';
import {
  vlanEnvelopeSchema,
  vlanInputSchema,
  vlanListSchema,
  vlanPatchSchema,
} from '../../../shared/schemas/vlan.ts';
import {
  wlanEnvelopeSchema,
  wlanInputSchema,
  wlanListSchema,
  wlanPatchSchema,
} from '../../../shared/schemas/wlan.ts';
import { tOpenApi } from '../i18n.ts';
import { createBody, created, json, jsonBody, noContent, type RouteDocs } from '../route-doc.ts';

// worker/routes/vlans.ts, ip.ts, circuits.ts, and wlans.ts, all mounted at /api.

export const networkDocs: RouteDocs = {
  'GET /api/:kind{clients|properties}/:id/vlans': {
    tag: 'Network',
    summary: tOpenApi('openapi.network.list_the_vlans_of_a_client'),
    description: tOpenApi('openapi.network.for_a_client_every_vlan_it'),
    reply: json('VlanList', vlanListSchema),
  },
  'POST /api/:kind{clients|properties}/:id/vlans': {
    tag: 'Network',
    summary: tOpenApi('openapi.network.add_a_vlan_to_a_client'),
    description: tOpenApi('openapi.network.on_a_client_a_row_the'),
    body: createBody(vlanInputSchema),
    reply: created('VlanEnvelope', vlanEnvelopeSchema),
  },
  'GET /api/vlans/:id': {
    tag: 'Network',
    summary: tOpenApi('openapi.network.get_a_vlan'),
    reply: json('VlanEnvelope', vlanEnvelopeSchema),
  },
  'PATCH /api/vlans/:id': {
    tag: 'Network',
    summary: tOpenApi('openapi.network.edit_a_vlan'),
    description: tOpenApi('openapi.network.any_of_its_fields_moving_the'),
    body: jsonBody(vlanPatchSchema),
    reply: json('VlanEnvelope', vlanEnvelopeSchema),
  },
  'DELETE /api/vlans/:id': {
    tag: 'Network',
    summary: tOpenApi('openapi.network.remove_a_vlan'),
    description: tOpenApi('openapi.network.recorded_vlan_removed_on_the_property'),
    reply: noContent(),
  },
  'GET /api/vlans/:id/addresses': {
    tag: 'Network',
    summary: tOpenApi('openapi.network.get_a_subnet_s_address_space'),
    description: tOpenApi('openapi.network.worked_out_on_every_read_one'),
    reply: json('SubnetUsageResponse', subnetUsageResponseSchema),
  },
  'POST /api/vlans/:id/reservations': {
    tag: 'Network',
    summary: tOpenApi('openapi.network.reserve_an_address_on_a_subnet'),
    description: tOpenApi('openapi.network.sets_an_address_aside_a_mac'),
    body: createBody(ipReservationInputSchema),
    reply: created('IpReservationEnvelope', ipReservationEnvelopeSchema),
  },
  'PATCH /api/ip-reservations/:id': {
    tag: 'Network',
    summary: tOpenApi('openapi.network.edit_an_address_reservation'),
    description: tOpenApi('openapi.network.any_of_its_fields_moving_it'),
    body: jsonBody(ipReservationPatchSchema),
    reply: json('IpReservationEnvelope', ipReservationEnvelopeSchema),
  },
  'DELETE /api/ip-reservations/:id': {
    tag: 'Network',
    summary: tOpenApi('openapi.network.release_an_address_reservation'),
    description: tOpenApi('openapi.network.recorded_in_the_history_of_the'),
    reply: noContent(),
  },
  'GET /api/:kind{clients}/:id/circuits': {
    tag: 'Network',
    summary: tOpenApi('openapi.network.list_a_client_s_isp_circuits'),
    description: tOpenApi('openapi.network.by_provider'),
    reply: json('CircuitList', circuitListSchema),
  },
  'POST /api/:kind{clients}/:id/circuits': {
    tag: 'Network',
    summary: tOpenApi('openapi.network.add_an_isp_circuit_to_a'),
    description: tOpenApi('openapi.network.recorded_in_the_client_s_history'),
    body: createBody(circuitInputSchema),
    reply: created('CircuitEnvelope', circuitEnvelopeSchema),
  },
  'GET /api/circuits/:id': {
    tag: 'Network',
    summary: tOpenApi('openapi.network.get_an_isp_circuit'),
    reply: json('CircuitEnvelope', circuitEnvelopeSchema),
  },
  'PATCH /api/circuits/:id': {
    tag: 'Network',
    summary: tOpenApi('openapi.network.edit_an_isp_circuit'),
    description: tOpenApi('openapi.network.any_of_its_fields_recorded_field'),
    body: jsonBody(circuitPatchSchema),
    reply: json('CircuitEnvelope', circuitEnvelopeSchema),
  },
  'DELETE /api/circuits/:id': {
    tag: 'Network',
    summary: tOpenApi('openapi.network.remove_an_isp_circuit'),
    description: tOpenApi('openapi.network.the_wan_links_that_named_it'),
    reply: noContent(),
  },
  'GET /api/:kind{clients}/:id/wlans': {
    tag: 'Network',
    summary: tOpenApi('openapi.network.list_a_client_s_wireless_networks'),
    description: tOpenApi('openapi.network.by_ssid'),
    reply: json('WlanList', wlanListSchema),
  },
  'POST /api/:kind{clients}/:id/wlans': {
    tag: 'Network',
    summary: tOpenApi('openapi.network.add_a_wireless_network_to_a'),
    description: tOpenApi('openapi.network.the_band_and_security_come_from'),
    body: createBody(wlanInputSchema),
    reply: created('WlanEnvelope', wlanEnvelopeSchema),
  },
  'GET /api/wlans/:id': {
    tag: 'Network',
    summary: tOpenApi('openapi.network.get_a_wireless_network'),
    reply: json('WlanEnvelope', wlanEnvelopeSchema),
  },
  'PATCH /api/wlans/:id': {
    tag: 'Network',
    summary: tOpenApi('openapi.network.edit_a_wireless_network'),
    description: tOpenApi('openapi.network.any_of_its_fields_an_ssid'),
    body: jsonBody(wlanPatchSchema),
    reply: json('WlanEnvelope', wlanEnvelopeSchema),
  },
  'DELETE /api/wlans/:id': {
    tag: 'Network',
    summary: tOpenApi('openapi.network.remove_a_wireless_network'),
    description: tOpenApi('openapi.network.first_takes_it_off_every_access'),
    reply: noContent(),
  },
  'GET /api/:kind{properties}/:id/dante-routes': {
    tag: 'Network',
    summary: 'List Dante audio routes on a property',
    description:
      'Recorded TX device/channel to RX device/channel subscriptions for the property, in matrix order.',
    reply: json('DanteRouteList', danteRouteListSchema),
  },
  'POST /api/:kind{properties}/:id/dante-routes': {
    tag: 'Network',
    summary: 'Add a Dante audio route',
    description: 'Adds one transmitter-to-receiver channel subscription on the property.',
    body: createBody(danteRouteInputSchema),
    reply: created('DanteRouteEnvelope', danteRouteEnvelopeSchema),
  },
  'POST /api/:kind{properties}/:id/dante-routes/import': {
    tag: 'Network',
    summary: 'Import Dante audio routes',
    description:
      'Atomically imports parsed Dante Controller preset XML or CSV channel subscriptions, appending or replacing the property’s existing table.',
    body: jsonBody(danteImportInputSchema),
    reply: created('DanteImportResult', danteImportResultSchema),
  },
  'PATCH /api/dante-routes/:id': {
    tag: 'Network',
    summary: 'Edit a Dante audio route',
    body: jsonBody(danteRoutePatchSchema),
    reply: json('DanteRouteEnvelope', danteRouteEnvelopeSchema),
  },
  'DELETE /api/dante-routes/:id': {
    tag: 'Network',
    summary: 'Remove a Dante audio route',
    reply: noContent(),
  },
};
