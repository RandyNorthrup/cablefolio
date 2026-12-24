// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import {
  aiClientSnippets,
  serverKey,
  TOKEN_PLACEHOLDER,
  tokenVariable,
} from './ai-client-snippets.ts';

// The text "Connect an AI client" offers to copy, in each client's documented
// form, for a made-up deployment.

const ORIGIN = 'https://docs.example.net';
const URL = 'https://docs.example.net/api/mcp';
const snippets = aiClientSnippets(ORIGIN, 'Acme Docs');

describe('serverKey', () => {
  it('turns the deployment’s name into a key a config file takes', () => {
    expect(serverKey('Acme Docs')).toBe('acme-docs');
    expect(serverKey('  Ünïcode & Co. ')).toBe('n-code-co');
    expect(serverKey('日本')).toBe('documentation');
  });

  it('names the environment variable a shared project reads the token from', () => {
    expect(tokenVariable('Acme Docs')).toBe('ACME_DOCS_TOKEN');
  });
});

describe('aiClientSnippets', () => {
  it('gives the endpoint and the header with the token’s place marked', () => {
    expect(snippets.url).toBe(URL);
    expect(snippets.header).toBe(`Authorization: Bearer ${TOKEN_PLACEHOLDER}`);
  });

  it('writes Claude Code’s command with the http transport and the header', () => {
    expect(snippets.claudeCode).toBe(
      `claude mcp add --transport http acme-docs ${URL} --header "Authorization: Bearer ${TOKEN_PLACEHOLDER}"`,
    );
  });

  it('writes a project’s .mcp.json reading the token from the environment, never holding it', () => {
    expect(JSON.parse(snippets.claudeCodeProject)).toEqual({
      mcpServers: {
        'acme-docs': {
          type: 'http',
          url: URL,
          headers: { Authorization: 'Bearer ${ACME_DOCS_TOKEN}' },
        },
      },
    });
  });

  it('writes Claude Desktop’s config through mcp-remote, the header without a space', () => {
    expect(JSON.parse(snippets.claudeDesktopConfig)).toEqual({
      mcpServers: {
        'acme-docs': {
          command: 'npx',
          args: ['-y', 'mcp-remote', URL, '--header', 'Authorization:${AUTH_HEADER}'],
          env: { AUTH_HEADER: `Bearer ${TOKEN_PLACEHOLDER}` },
        },
      },
    });
  });

  it('writes the common shape other clients read', () => {
    expect(JSON.parse(snippets.generic)).toEqual({
      mcpServers: {
        'acme-docs': { url: URL, headers: { Authorization: `Bearer ${TOKEN_PLACEHOLDER}` } },
      },
    });
  });
});
