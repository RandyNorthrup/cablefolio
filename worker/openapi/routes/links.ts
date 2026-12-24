// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  connectionEnvelopeSchema,
  connectionInputSchema,
  connectionListSchema,
  connectionPatchSchema,
} from '../../../shared/schemas/connection.ts';
import {
  portGroupEnvelopeSchema,
  portGroupInputSchema,
} from '../../../shared/schemas/port-group.ts';
import {
  itemPowerSchema,
  powerFeedEnvelopeSchema,
  powerFeedInputSchema,
  powerListSchema,
} from '../../../shared/schemas/power.ts';
import {
  switchStackEnvelopeSchema,
  switchStackInputSchema,
} from '../../../shared/schemas/switch-stack.ts';
import { tOpenApi } from '../i18n.ts';
import {
  createBody,
  created,
  json,
  jsonBody,
  noContent,
  type RouteDocs,
  untyped,
} from '../route-doc.ts';

// worker/routes/connections.ts, port-groups.ts, switch-stacks.ts, and power.ts, all mounted at /api.

export const linkDocs: RouteDocs = {
  'GET /api/clients/:id/connections': {
    tag: 'Links and power',
    summary: tOpenApi('openapi.links.list_a_client_s_links'),
    description: tOpenApi('openapi.links.every_port_to_port_link_between'),
    reply: json('ConnectionList', connectionListSchema),
  },
  'POST /api/clients/:id/connections': {
    tag: 'Links and power',
    summary: tOpenApi('openapi.links.link_two_devices'),
    description: tOpenApi('openapi.links.the_shared_link_rules_decide_a'),
    body: createBody(connectionInputSchema),
    reply: created('ConnectionEnvelope', connectionEnvelopeSchema),
  },
  'PATCH /api/connections/:id': {
    tag: 'Links and power',
    summary: tOpenApi('openapi.links.edit_a_link'),
    description: tOpenApi('openapi.links.changes_the_label_status_and_notes'),
    body: jsonBody(connectionPatchSchema),
    reply: json('ConnectionEnvelope', connectionEnvelopeSchema),
  },
  'DELETE /api/connections/:id': {
    tag: 'Links and power',
    summary: tOpenApi('openapi.links.remove_a_link'),
    description: tOpenApi('openapi.links.its_ports_and_the_run_it'),
    reply: noContent(),
  },
  'GET /api/clients/:id/port-groups': {
    tag: 'Links and power',
    summary: tOpenApi('openapi.links.list_a_client_s_lag_and'),
    reply: untyped(
      'JSON object: { portGroups } — every LAG and mirror group on the client’s devices, each with its device (`itemId`), `kind`, `label`, `memberPorts`, `monitorPort` (null on a LAG), and `notes`',
    ),
  },
  'POST /api/clients/:id/port-groups': {
    tag: 'Links and power',
    summary: tOpenApi('openapi.links.make_a_lag_or_mirror_group'),
    description: tOpenApi('openapi.links.a_bond_of_a_device_s'),
    body: createBody(portGroupInputSchema),
    reply: created('PortGroupEnvelope', portGroupEnvelopeSchema),
  },
  'DELETE /api/port-groups/:id': {
    tag: 'Links and power',
    summary: tOpenApi('openapi.links.remove_a_lag_or_mirror_group'),
    reply: noContent(),
  },
  'GET /api/clients/:id/stacks': {
    tag: 'Links and power',
    summary: tOpenApi('openapi.links.list_a_client_s_switch_stacks'),
    reply: untyped(
      'JSON object: { stacks } — every switch stack of the client, each with its `name` and its `members` in stack order (`itemId`, `position`, and `master`, true on the one switch that runs the stack)',
    ),
  },
  'POST /api/clients/:id/stacks': {
    tag: 'Links and power',
    summary: tOpenApi('openapi.links.make_a_switch_stack'),
    description: tOpenApi('openapi.links.the_whole_stack_its_name_and'),
    body: createBody(switchStackInputSchema),
    reply: created('SwitchStackEnvelope', switchStackEnvelopeSchema),
  },
  'PUT /api/stacks/:id': {
    tag: 'Links and power',
    summary: tOpenApi('openapi.links.rename_a_switch_stack_and_replace'),
    description: tOpenApi('openapi.links.the_body_is_the_whole_stack'),
    body: jsonBody(switchStackInputSchema),
    reply: json('SwitchStackEnvelope', switchStackEnvelopeSchema),
  },
  'DELETE /api/stacks/:id': {
    tag: 'Links and power',
    summary: tOpenApi('openapi.links.remove_a_switch_stack'),
    description: tOpenApi('openapi.links.takes_the_switches_out_of_the'),
    reply: noContent(),
  },
  'GET /api/clients/:id/power': {
    tag: 'Links and power',
    summary: tOpenApi('openapi.links.list_a_client_s_power_feeds'),
    description: tOpenApi('openapi.links.every_feed_with_both_devices_named'),
    reply: json('PowerList', powerListSchema),
  },
  'POST /api/clients/:id/power': {
    tag: 'Links and power',
    summary: tOpenApi('openapi.links.plug_a_device_into_an_outlet'),
    description: tOpenApi('openapi.links.the_source_is_a_ups_pdu'),
    body: createBody(powerFeedInputSchema),
    reply: created('PowerFeedEnvelope', powerFeedEnvelopeSchema),
  },
  'GET /api/items/:id/power': {
    tag: 'Links and power',
    summary: tOpenApi('openapi.links.what_feeds_a_device_and_what'),
    description: tOpenApi('openapi.links.the_feed_this_device_draws_from'),
    reply: json('ItemPower', itemPowerSchema),
  },
  'DELETE /api/power/:id': {
    tag: 'Links and power',
    summary: tOpenApi('openapi.links.unplug_a_power_feed'),
    description: tOpenApi('openapi.links.its_outlet_is_free_again'),
    reply: noContent(),
  },
};
