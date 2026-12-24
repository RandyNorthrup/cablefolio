// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { MCP_ENDPOINT } from '../../../shared/constants.ts';

// What "Connect an AI client" offers to copy: the MCP server's address and each
// client's own way of being told about it, in the formats those clients
// document as of November 2026:
//   - Claude (claude.ai, Claude Desktop, the mobile apps): Customize →
//     Connectors → Add custom connector, with the token as a request header
//     (support.claude.com, "custom connectors using remote MCP");
//   - Claude Code: `claude mcp add --transport http <name> <url> --header …`,
//     or a project's `.mcp.json` with `"type": "http"` and `${VAR}`
//     expansion in headers (code.claude.com/docs/en/mcp);
//   - Claude Desktop's own config file, which runs local servers only, so it
//     reaches a remote one through the `mcp-remote` bridge, with the header
//     written without a space so Windows passes it intact (mcp-remote README);
//   - any other client that speaks Streamable HTTP with a header (Cursor, VS
//     Code, …): the URL and the header, in the common `mcpServers` shape.
// Pure, so the page and its tests build the same text.

/**
 * What a snippet carries where the person pastes their token. A token is
 * shown once, when it is made, and never filled in here: the snippets are
 * on the page for as long as it is open.
 */
export const TOKEN_PLACEHOLDER = 'YOUR_READ_TOKEN';

/** The environment variable a shared project config reads the token from. */
const TOKEN_VARIABLE_SUFFIX = '_TOKEN';

/** Two spaces, the indentation every snippet's JSON is written with. */
const JSON_INDENT = 2;

export interface AiClientSnippets {
  /** The MCP endpoint's full address. */
  readonly url: string;
  /** The request header every client sends: `Authorization: Bearer <token>`. */
  readonly header: string;
  /** Claude Code's one-line command. */
  readonly claudeCode: string;
  /** A Claude Code project's `.mcp.json`, the token read from the environment. */
  readonly claudeCodeProject: string;
  /** Claude Desktop's `claude_desktop_config.json`, through mcp-remote. */
  readonly claudeDesktopConfig: string;
  /** The common shape most other clients read. */
  readonly generic: string;
}

/** The key a name written in no ASCII letters or digits at all is listed under. */
const PLAIN_SERVER_KEY = 'documentation';

/** The deployment's name as a server key: "Project Map" → "project-map". */
export function serverKey(appName: string): string {
  const key = appName
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/gu, '-')
    .replaceAll(/^-+|-+$/gu, '');
  return key === '' ? PLAIN_SERVER_KEY : key;
}

function json(value: unknown): string {
  return JSON.stringify(value, null, JSON_INDENT);
}

/** Every snippet for a deployment at `origin` named `appName`, with the token's place marked. */
export function aiClientSnippets(origin: string, appName: string): AiClientSnippets {
  const url = `${origin}${MCP_ENDPOINT.path}`;
  const key = serverKey(appName);
  const secret = TOKEN_PLACEHOLDER;
  const variable = tokenVariable(appName);
  return {
    url,
    header: `Authorization: Bearer ${secret}`,
    claudeCode: `claude mcp add --transport http ${key} ${url} --header "Authorization: Bearer ${secret}"`,
    claudeCodeProject: json({
      mcpServers: {
        [key]: { type: 'http', url, headers: { Authorization: `Bearer \${${variable}}` } },
      },
    }),
    claudeDesktopConfig: json({
      mcpServers: {
        [key]: {
          command: 'npx',
          args: ['-y', 'mcp-remote', url, '--header', 'Authorization:${AUTH_HEADER}'],
          env: { AUTH_HEADER: `Bearer ${secret}` },
        },
      },
    }),
    generic: json({
      mcpServers: { [key]: { url, headers: { Authorization: `Bearer ${secret}` } } },
    }),
  };
}

/** The environment variable a Claude Code project's `.mcp.json` reads the token from. */
export function tokenVariable(appName: string): string {
  return `${serverKey(appName).toUpperCase().replaceAll('-', '_')}${TOKEN_VARIABLE_SUFFIX}`;
}
