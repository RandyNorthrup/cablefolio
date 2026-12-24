// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { HTTP_STATUS, MCP_TOOL_CALLS_PER_HOUR } from '../../../shared/constants.ts';
import {
  JSONRPC_VERSION,
  LEGACY_PROTOCOL_VERSIONS,
  MODERN_PROTOCOL_VERSION,
} from '../../mcp/constants.ts';
import { tOpenApi } from '../i18n.ts';
import { json, jsonBody, noContent, type RouteDocs } from '../route-doc.ts';

// worker/routes/mcp.ts (mounted at /api): the MCP server. Its body and reply
// are JSON-RPC 2.0 messages, whose methods and results the Model Context
// Protocol specification defines; they are described here as the envelope the
// Worker checks, not method by method.

const idSchema = z.union([z.string(), z.int()]);

const jsonRpcRequestSchema = z.object({
  jsonrpc: z.literal(JSONRPC_VERSION),
  id: z.optional(
    idSchema.check(z.describe('Absent on a notification, which gets 202 and no body.')),
  ),
  method: z
    .string()
    .check(
      z.describe(
        `${MODERN_PROTOCOL_VERSION}: server/discover, tools/list, tools/call. ${LEGACY_PROTOCOL_VERSIONS.join(', ')}: initialize, ping, tools/list, tools/call.`,
      ),
    ),
  params: z.optional(
    z
      .record(z.string(), z.unknown())
      .check(
        z.describe(
          `Named parameters. A ${MODERN_PROTOCOL_VERSION} request carries its protocol version and client capabilities in \`_meta\`.`,
        ),
      ),
  ),
});

const jsonRpcResponseSchema = z.object({
  jsonrpc: z.literal(JSONRPC_VERSION),
  id: z.nullable(idSchema),
  result: z.optional(
    z
      .record(z.string(), z.unknown())
      .check(z.describe("The method's result; a tool's answer is `structuredContent`.")),
  ),
  error: z.optional(
    z.object({
      code: z.int(),
      message: z.string(),
      data: z.optional(z.unknown()),
    }),
  ),
});

export const aiClientDocs: RouteDocs = {
  'POST /api/mcp': {
    tag: 'MCP server',
    summary: tOpenApi('openapi.ai_clients.talk_to_the_mcp_server_json'),
    description: `The Model Context Protocol endpoint an AI client (Claude, Claude Code, Cursor, …) connects to, with a token as \`Authorization: Bearer\`; a read token is enough, and the session cookie does not open it. One JSON-RPC message per POST, answered with \`application/json\`; stateless, so no \`Mcp-Session-Id\` is issued, and GET and DELETE answer 405. Speaks ${MODERN_PROTOCOL_VERSION} (\`_meta\` on every request, with matching \`MCP-Protocol-Version\`, \`Mcp-Method\`, and \`Mcp-Name\` headers) and the \`initialize\` handshake of ${LEGACY_PROTOCOL_VERSIONS.join(', ')}. Every tool reads; each answers from the routes in this document as the token would, so it sees what the token sees and never a credential, access code, or vault value. Each tool call is audited and counts against ${String(MCP_TOOL_CALLS_PER_HOUR)} an hour per account. A request from another site's Origin is refused (403).`,
    body: jsonBody(jsonRpcRequestSchema),
    reply: json(
      'JsonRpcResponse',
      jsonRpcResponseSchema,
      'A JSON-RPC response: `result`, or `error` with its code. A malformed message answers 400 (or 404 for an unknown modern method) with the error in this shape.',
    ),
    also: [
      {
        ...noContent('A notification (no `id`) was accepted; nothing is answered.'),
        status: HTTP_STATUS.ACCEPTED,
      },
    ],
  },
};
