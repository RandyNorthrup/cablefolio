// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { HTTP_STATUS } from '../../shared/constants.ts';
import { base64UrlDecode } from '../crypto/base64url.ts';
import {
  BASE64_HEADER,
  HEADERLESS_PROTOCOL_VERSION,
  JSONRPC_VERSION,
  LEGACY_PROTOCOL_VERSIONS,
  type LegacyProtocolVersion,
  LIST_CACHE,
  MCP_HEADER,
  META_KEY,
  MODERN_PROTOCOL_VERSION,
  RESULT_TYPE_COMPLETE,
  RPC_ERROR,
  STRUCTURED_OUTPUT_SINCE,
  SUPPORTED_PROTOCOL_VERSIONS,
} from './constants.ts';
import { isJsonObject, type JsonObject } from './paging.ts';

// The MCP server's protocol layer: one JSON-RPC message in, one reply out, with
// no state between requests and no knowledge of HTTP beyond the headers it must
// check and the status each reply carries. The route (worker/routes/mcp.ts)
// handles the transport around it: the method, the Origin, the token, the
// body's size and syntax.
//
// It is dual-era, as the 2026-07-28 revision allows:
//   - modern: a request whose `params._meta` names its protocol version is
//     served statelessly by that revision — `server/discover`, `tools/list`,
//     `tools/call` — after its mirrored headers (MCP-Protocol-Version,
//     Mcp-Method, Mcp-Name) are held to the body;
//   - legacy: anything else is served by the handshake-era revisions
//     (2025-11-25, 2025-06-18, 2025-03-26) — `initialize`, `ping`,
//     `tools/list`, `tools/call` — without a session: no Mcp-Session-Id is
//     minted, since nothing is kept between requests to key one to.
// Every tool reads; the server asks the client for nothing (no sampling, no
// elicitation), so no capability of the client's is ever required.

type JsonRpcId = string | number;

interface JsonRpcError {
  readonly code: number;
  readonly message: string;
  readonly data?: unknown;
}

export type JsonRpcResponse =
  | {
      readonly jsonrpc: typeof JSONRPC_VERSION;
      readonly id: JsonRpcId;
      readonly result: JsonObject;
    }
  | {
      readonly jsonrpc: typeof JSONRPC_VERSION;
      readonly id: JsonRpcId | null;
      readonly error: JsonRpcError;
    };

/** The statuses a reply carries: the ones the specification names for each case. */
export type ReplyStatus =
  | typeof HTTP_STATUS.OK
  | typeof HTTP_STATUS.ACCEPTED
  | typeof HTTP_STATUS.BAD_REQUEST
  | typeof HTTP_STATUS.NOT_FOUND
  | typeof HTTP_STATUS.INTERNAL_SERVER_ERROR;

/** The HTTP status and JSON-RPC body of one reply; a null body is a notification's 202. */
export interface McpReply {
  readonly status: ReplyStatus;
  readonly body: JsonRpcResponse | null;
}

/** A tool as tools/list describes it. */
export interface ToolDescriptor {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly inputSchema: JsonObject;
  readonly outputSchema: JsonObject;
}

/** What a tools/call came to: structured content, or a message the model can act on. */
export type ToolOutcome =
  | { readonly ok: true; readonly structured: JsonObject }
  | { readonly ok: false; readonly message: string };

/** The server the protocol speaks for. */
export interface McpServer {
  /** Name and version, as `serverInfo` gives them. */
  readonly info: { readonly name: string; readonly version: string };
  /** Guidance for the AI on using the server, sent with `initialize` and `server/discover`. */
  readonly instructions: string;
  readonly tools: readonly ToolDescriptor[];
  /** Run a tool tools/list names with arguments that are a JSON object. */
  readonly callTool: (name: string, args: JsonObject) => Promise<ToolOutcome>;
}

/** The request headers, read case-insensitively (a `Headers` is one). */
export interface HeaderSource {
  get(name: string): string | null;
}

/**
 * Every tool only reads this server's own records: the annotations a client
 * may use to skip a confirmation (they are hints, and say so in the spec).
 */
const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

/** What the server offers: tools, whose list never changes while it runs. */
const CAPABILITIES = { tools: { listChanged: false } } as const;

/** A protocol revision written as a date, the way every revision is named. */
const REVISION_PATTERN = /^\d{4}-\d{2}-\d{2}$/u;

const LEGACY_VERSIONS: ReadonlySet<unknown> = new Set(LEGACY_PROTOCOL_VERSIONS);

function isLegacyVersion(value: unknown): value is LegacyProtocolVersion {
  return LEGACY_VERSIONS.has(value);
}

/** A revision of the modern era: the first stateless one or any after it. */
function isModernVersion(value: string): boolean {
  return REVISION_PATTERN.test(value) && value >= MODERN_PROTOCOL_VERSION;
}

/** An id JSON-RPC allows here: a string or an integer (never null, never a fraction). */
function readId(value: unknown): JsonRpcId | undefined {
  if (typeof value === 'string') {
    return value;
  }
  return typeof value === 'number' && Number.isSafeInteger(value) ? value : undefined;
}

function failure(
  status: ReplyStatus,
  id: JsonRpcId | null,
  code: number,
  message: string,
  data?: unknown,
): McpReply {
  return {
    status,
    body: {
      jsonrpc: JSONRPC_VERSION,
      id,
      error: data === undefined ? { code, message } : { code, message, data },
    },
  };
}

function success(id: JsonRpcId, result: JsonObject): McpReply {
  return { status: HTTP_STATUS.OK, body: { jsonrpc: JSONRPC_VERSION, id, result } };
}

/** A modern result: complete, and naming the server that gave it. */
function modernSuccess(id: JsonRpcId, server: McpServer, result: JsonObject): McpReply {
  return success(id, {
    ...result,
    resultType: RESULT_TYPE_COMPLETE,
    _meta: { [META_KEY.serverInfo]: server.info },
  });
}

/** The answer to a revision this server does not speak, listing the ones it does. */
function unsupportedVersion(id: JsonRpcId, requested: unknown): McpReply {
  return failure(
    HTTP_STATUS.BAD_REQUEST,
    id,
    RPC_ERROR.unsupportedVersion,
    'Unsupported protocol version',
    { supported: SUPPORTED_PROTOCOL_VERSIONS, requested },
  );
}

/** A mirrored header that is missing or says something other than the body. */
function headerMismatch(
  id: JsonRpcId,
  header: string,
  sent: string | null,
  body: unknown,
): McpReply {
  return failure(
    HTTP_STATUS.BAD_REQUEST,
    id,
    RPC_ERROR.headerMismatch,
    sent === null
      ? `Header mismatch: the ${header} header is required and was not sent`
      : `Header mismatch: ${header} header value '${sent}' does not match body value '${String(body)}'`,
  );
}

/**
 * A header value as sent, or as decoded from the `=?base64?…?=` form a value
 * outside plain ASCII travels in; null when absent or not valid base64 UTF-8.
 */
export function decodeHeaderValue(value: string | null): string | null {
  if (value === null) {
    return null;
  }
  const { prefix, suffix } = BASE64_HEADER;
  if (
    !value.startsWith(prefix) ||
    !value.endsWith(suffix) ||
    value.length < prefix.length + suffix.length
  ) {
    return value;
  }
  const base64 = value.slice(prefix.length, value.length - suffix.length);
  try {
    const base64url = base64.replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/u, '');
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(
      base64UrlDecode(base64url),
    );
  } catch {
    return null;
  }
}

/** A tool as this revision lists it: titles and output schemas from 2025-06-18 on. */
function toolEntry(tool: ToolDescriptor, version: string): JsonObject {
  const base = {
    name: tool.name,
    description: tool.description,
    inputSchema: tool.inputSchema,
    annotations: READ_ONLY_ANNOTATIONS,
  };
  return version >= STRUCTURED_OUTPUT_SINCE
    ? { ...base, title: tool.title, outputSchema: tool.outputSchema }
    : base;
}

/** A tool's outcome as this revision's CallToolResult. */
function toolResult(outcome: ToolOutcome, version: string): JsonObject {
  if (!outcome.ok) {
    return { content: [{ type: 'text', text: outcome.message }], isError: true };
  }
  // The structured result, and its JSON as text for a client that reads only text.
  const content = [{ type: 'text', text: JSON.stringify(outcome.structured) }];
  return version >= STRUCTURED_OUTPUT_SINCE
    ? { content, structuredContent: outcome.structured, isError: false }
    : { content, isError: false };
}

interface Call {
  readonly id: JsonRpcId;
  readonly method: string;
  readonly params: JsonObject;
  readonly headers: HeaderSource;
  readonly server: McpServer;
}

function listTools(call: Call, version: string): McpReply {
  if (call.params['cursor'] !== undefined) {
    return failure(
      HTTP_STATUS.OK,
      call.id,
      RPC_ERROR.invalidParams,
      'Invalid cursor: every tool is on the first page',
    );
  }
  const tools = call.server.tools.map((tool) => toolEntry(tool, version));
  return version === MODERN_PROTOCOL_VERSION
    ? modernSuccess(call.id, call.server, { tools, ...LIST_CACHE })
    : success(call.id, { tools });
}

/** tools/call, after the era's own checks; `nameHeader` is the modern Mcp-Name, or undefined for legacy. */
async function callTool(
  call: Call,
  version: string,
  nameHeader?: string | null,
): Promise<McpReply> {
  const { id, params, server } = call;
  const name = params['name'];
  if (typeof name !== 'string') {
    return failure(
      HTTP_STATUS.OK,
      id,
      RPC_ERROR.invalidParams,
      'tools/call needs params.name: the tool to call',
    );
  }
  if (nameHeader !== undefined && decodeHeaderValue(nameHeader) !== name) {
    return headerMismatch(id, MCP_HEADER.name, nameHeader, name);
  }
  if (!server.tools.some((tool) => tool.name === name)) {
    return failure(HTTP_STATUS.OK, id, RPC_ERROR.invalidParams, `Unknown tool: ${name}`);
  }
  const args = 'arguments' in params ? params['arguments'] : {};
  if (!isJsonObject(args)) {
    return failure(
      HTTP_STATUS.OK,
      id,
      RPC_ERROR.invalidParams,
      'params.arguments must be an object of named arguments',
    );
  }
  let outcome: ToolOutcome;
  try {
    outcome = await server.callTool(name, args);
  } catch {
    // A fault, not a refusal: the server has logged it; the client learns only that it failed.
    return failure(
      HTTP_STATUS.INTERNAL_SERVER_ERROR,
      id,
      RPC_ERROR.internal,
      `Internal error while running ${name}`,
    );
  }
  const result = toolResult(outcome, version);
  return version === MODERN_PROTOCOL_VERSION
    ? modernSuccess(id, server, result)
    : success(id, result);
}

/** A request of the stateless revision, whose `_meta` claims `claimed`. */
async function modern(call: Call, meta: JsonObject, claimed: unknown): Promise<McpReply> {
  const { id, method, headers, server } = call;
  if (claimed !== MODERN_PROTOCOL_VERSION) {
    return unsupportedVersion(id, claimed);
  }
  const versionHeader = headers.get(MCP_HEADER.protocolVersion);
  if (versionHeader !== claimed) {
    return headerMismatch(id, MCP_HEADER.protocolVersion, versionHeader, claimed);
  }
  const methodHeader = headers.get(MCP_HEADER.method);
  if (methodHeader !== method) {
    return headerMismatch(id, MCP_HEADER.method, methodHeader, method);
  }
  if (!isJsonObject(meta[META_KEY.clientCapabilities])) {
    return failure(
      HTTP_STATUS.BAD_REQUEST,
      id,
      RPC_ERROR.invalidParams,
      `params._meta must carry ${META_KEY.clientCapabilities}`,
    );
  }
  switch (method) {
    case 'server/discover': {
      return modernSuccess(id, server, {
        supportedVersions: SUPPORTED_PROTOCOL_VERSIONS,
        capabilities: CAPABILITIES,
        instructions: server.instructions,
        ...LIST_CACHE,
      });
    }
    case 'tools/list': {
      return listTools(call, MODERN_PROTOCOL_VERSION);
    }
    case 'tools/call': {
      return await callTool(call, MODERN_PROTOCOL_VERSION, headers.get(MCP_HEADER.name));
    }
    default: {
      return failure(
        HTTP_STATUS.NOT_FOUND,
        id,
        RPC_ERROR.methodNotFound,
        `Method not found: ${method}`,
      );
    }
  }
}

/** A request of the handshake era, speaking the header's revision (2025-03-26 without one). */
async function legacy(call: Call): Promise<McpReply> {
  const { id, method, params, headers, server } = call;
  const header = headers.get(MCP_HEADER.protocolVersion);
  if (header !== null && !isLegacyVersion(header)) {
    return unsupportedVersion(id, header);
  }
  const version = header ?? HEADERLESS_PROTOCOL_VERSION;
  switch (method) {
    case 'initialize': {
      const requested = params['protocolVersion'];
      if (typeof requested !== 'string') {
        return failure(
          HTTP_STATUS.OK,
          id,
          RPC_ERROR.invalidParams,
          'initialize needs params.protocolVersion',
        );
      }
      // The revision asked for when this server speaks it; else its newest of the era.
      return success(id, {
        protocolVersion: isLegacyVersion(requested) ? requested : LEGACY_PROTOCOL_VERSIONS[0],
        capabilities: CAPABILITIES,
        serverInfo: server.info,
        instructions: server.instructions,
      });
    }
    case 'ping': {
      return success(id, {});
    }
    case 'tools/list': {
      return listTools(call, version);
    }
    case 'tools/call': {
      return await callTool(call, version);
    }
    default: {
      return failure(HTTP_STATUS.OK, id, RPC_ERROR.methodNotFound, `Method not found: ${method}`);
    }
  }
}

const NOT_JSON_RPC = 'Not a JSON-RPC 2.0 message: it needs "jsonrpc": "2.0" and a method';

/** The id of a message that is otherwise malformed, when it has a usable one. */
function idOf(message: unknown): JsonRpcId | null {
  return isJsonObject(message) ? (readId(message['id']) ?? null) : null;
}

/**
 * Answer one JSON-RPC message (already parsed from the body). A request gets
 * a reply; a notification gets 202 and no body; anything else is refused
 * with the JSON-RPC error and HTTP status the specification names.
 */
export async function handleMcp(
  message: unknown,
  headers: HeaderSource,
  server: McpServer,
): Promise<McpReply> {
  if (Array.isArray(message)) {
    return failure(
      HTTP_STATUS.BAD_REQUEST,
      null,
      RPC_ERROR.invalidRequest,
      'Send one JSON-RPC message per request: batches are not accepted',
    );
  }
  if (!isJsonObject(message) || message['jsonrpc'] !== JSONRPC_VERSION) {
    return failure(HTTP_STATUS.BAD_REQUEST, idOf(message), RPC_ERROR.invalidRequest, NOT_JSON_RPC);
  }
  const method = message['method'];
  if (typeof method !== 'string') {
    const isResponse = 'result' in message || 'error' in message;
    return failure(
      HTTP_STATUS.BAD_REQUEST,
      idOf(message),
      RPC_ERROR.invalidRequest,
      isResponse ? 'This server sends no requests, so it takes no responses' : NOT_JSON_RPC,
    );
  }
  if (!('id' in message)) {
    // A notification (initialized, canceled, …): accepted, and nothing to answer.
    return { status: HTTP_STATUS.ACCEPTED, body: null };
  }
  const id = readId(message['id']);
  if (id === undefined) {
    return failure(
      HTTP_STATUS.BAD_REQUEST,
      null,
      RPC_ERROR.invalidRequest,
      'A request id is a string or an integer, never null',
    );
  }
  const params = 'params' in message ? message['params'] : {};
  if (!isJsonObject(params)) {
    return failure(
      HTTP_STATUS.BAD_REQUEST,
      id,
      RPC_ERROR.invalidParams,
      'params must be an object of named parameters',
    );
  }
  const call: Call = { id, method, params, headers, server };
  const meta = params['_meta'];
  const claimed = isJsonObject(meta) ? meta[META_KEY.protocolVersion] : undefined;
  if (isJsonObject(meta) && claimed !== undefined && !isLegacyVersion(claimed)) {
    return await modern(call, meta, claimed);
  }
  const header = headers.get(MCP_HEADER.protocolVersion);
  if (claimed === undefined && header !== null && isModernVersion(header)) {
    return failure(
      HTTP_STATUS.BAD_REQUEST,
      id,
      RPC_ERROR.invalidParams,
      `A ${header} request carries its protocol version and client capabilities in params._meta`,
    );
  }
  return await legacy(call);
}
