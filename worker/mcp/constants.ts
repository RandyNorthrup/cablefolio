// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

// The Model Context Protocol's fixed words: the revisions this server speaks,
// the JSON-RPC error codes it answers with, the `_meta` keys and HTTP headers
// the Streamable HTTP transport carries. Each is the specification's own
// spelling (modelcontextprotocol.io/specification); only the Worker needs them.

/**
 * The current revision (2026-07-28): stateless, every request carrying its
 * version and capabilities in `params._meta`, `server/discover` instead of
 * the `initialize` handshake.
 */
export const MODERN_PROTOCOL_VERSION = '2026-07-28';

/**
 * The handshake-era revisions this server also answers, newest first: most
 * desktop clients still speak 2025-11-25 (the specification's "legacy" era).
 * An `initialize` asking for a revision outside the list is answered with the
 * first, as the 2025 lifecycle says.
 */
export const LEGACY_PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26'] as const;
export type LegacyProtocolVersion = (typeof LEGACY_PROTOCOL_VERSIONS)[number];

/** Every revision this server answers, newest first, as `server/discover` and a -32022 list them. */
export const SUPPORTED_PROTOCOL_VERSIONS = [
  MODERN_PROTOCOL_VERSION,
  ...LEGACY_PROTOCOL_VERSIONS,
] as const;

/**
 * The revision a handshake-era request without an `MCP-Protocol-Version`
 * header is taken to speak (2025-11-25 Transports, "Protocol Version Header").
 */
export const HEADERLESS_PROTOCOL_VERSION: LegacyProtocolVersion = '2025-03-26';

/**
 * The first revision with tool titles, output schemas, and structured
 * content; a 2025-03-26 client gets the text block alone.
 */
export const STRUCTURED_OUTPUT_SINCE = '2025-06-18';

export const JSONRPC_VERSION = '2.0';

/** The JSON-RPC error codes this server sends: JSON-RPC 2.0's own, and MCP's reserved -32020 range. */
export const RPC_ERROR = {
  parse: -32_700,
  invalidRequest: -32_600,
  methodNotFound: -32_601,
  invalidParams: -32_602,
  internal: -32_603,
  /** HeaderMismatch: a mirrored header is missing or disagrees with the body (2026-07-28). */
  headerMismatch: -32_020,
  /** UnsupportedProtocolVersion: `data` lists `supported` and `requested` (2026-07-28). */
  unsupportedVersion: -32_022,
} as const;

/** The reserved `_meta` keys a modern request and result carry. */
export const META_KEY = {
  protocolVersion: 'io.modelcontextprotocol/protocolVersion',
  clientCapabilities: 'io.modelcontextprotocol/clientCapabilities',
  serverInfo: 'io.modelcontextprotocol/serverInfo',
} as const;

/** The request headers Streamable HTTP mirrors from the body. */
export const MCP_HEADER = {
  protocolVersion: 'MCP-Protocol-Version',
  method: 'Mcp-Method',
  name: 'Mcp-Name',
} as const;

/** How a header value that is not plain ASCII travels: `=?base64?<UTF-8 as base64>?=`. */
export const BASE64_HEADER = { prefix: '=?base64?', suffix: '?=' } as const;

/**
 * How long a client may keep the tool list and the discovery result
 * (2026-07-28 CacheableResult): the tools change only with a release. The
 * scope is private because the reply is behind a token.
 */
export const LIST_CACHE = { ttlMs: 60 * 60 * 1000, cacheScope: 'private' } as const;

/** Every result of the modern era says it is complete; this server asks the client for nothing. */
export const RESULT_TYPE_COMPLETE = 'complete';
