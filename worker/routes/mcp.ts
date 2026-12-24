// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import {
  BEARER_SCHEME,
  HTTP_STATUS,
  MCP_ENDPOINT,
  MCP_TOOL_CALLS_PER_HOUR,
  QUOTA_WINDOW_SECONDS,
  SECONDS_PER_MINUTE,
} from '../../shared/constants.ts';
import { plural } from '../../shared/plural.ts';
import { APP_VERSION } from '../../shared/version.ts';
import { bearerRefused, readBearer } from '../auth/api-token.ts';
import { nowIso } from '../db/time.ts';
import { AppError } from '../http/errors.ts';
import { admitQuota, type Quota } from '../http/quota.ts';
import { readRequestBytes } from '../http/validate.ts';
import { describeError, logEvent } from '../log.ts';
import { JSONRPC_VERSION, RPC_ERROR } from '../mcp/constants.ts';
import { isJsonObject, type JsonObject, ToolFailure } from '../mcp/paging.ts';
import { handleMcp, type McpServer, type ToolOutcome } from '../mcp/protocol.ts';
import {
  findTool,
  type ReadApi,
  runPrepared,
  serverInstructions,
  type ToolTarget,
  TOOLS,
} from '../mcp/tools.ts';
import { audit } from './audit.ts';
import type { AppEnv } from '../app-env.ts';
import type { Context, MiddlewareHandler } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';

// The MCP server: the Model Context Protocol over Streamable HTTP at POST
// /api/mcp, so a customer's own AI client reads their documentation with an API
// token. Read-only, stateless, no Durable Object: every POST carries one
// JSON-RPC message and gets one JSON reply (worker/mcp/protocol.ts), and every
// tool answers from GETs of the REST API sent through this Worker's own app
// with the caller's bearer (worker/mcp/tools.ts) — so a tool is scoped,
// refused, and logged exactly as the same token would be over REST.
//
// Around that, this module is the transport and the bookkeeping:
//   - `mcpTransport`, before the session middleware: POST only (405 with
//     Allow otherwise; there is no stream to GET and no session to DELETE),
//     a foreign Origin refused (403, against DNS rebinding, as the
//     specification requires), and a bearer token required (401 with a
//     Bearer challenge; the session cookie does not open this endpoint);
//   - the POST itself: JSON in (415 otherwise) and out (406 for a client that
//     will not take it), at most JSON_BODY_MAX_BYTES (413);
//   - every tool call spends one of MCP_TOOL_CALLS_PER_HOUR (the per-account
//     quota table every costly route uses) and leaves one audit row
//     (`mcp_tool_called`: the tool, what it was about, how it ended, the
//     token), as an API request does.

/** How this Worker answers a request in-process: the app's own fetch, injected to keep the import graph acyclic. */
export type Dispatch = (
  request: Request,
  env: Env,
  executionCtx: Context<AppEnv>['executionCtx'],
) => Response | Promise<Response>;

const MCP_QUOTA: Quota = {
  kind: 'mcp_tool',
  max: MCP_TOOL_CALLS_PER_HOUR,
  windowSeconds: QUOTA_WINDOW_SECONDS,
  what: 'AI client tool calls',
};

/** The challenge a request without a token is answered with (RFC 6750 §3). */
const BEARER_CHALLENGE = `${BEARER_SCHEME} realm="mcp"`;
const JSON_MEDIA_TYPE = 'application/json';
/** The media ranges that take a JSON reply. */
const ACCEPTS_JSON = new Set([JSON_MEDIA_TYPE, 'application/*', '*/*']);
/** What a tool sub-request forwards of the caller's request, so its log line and audit row name the same caller. */
const FORWARDED_HEADERS = ['Authorization', 'CF-Connecting-IP', 'CF-Ray', 'User-Agent'] as const;
const ISO_DAY_LENGTH = 'YYYY-MM-DD'.length;

/** A transport refusal: a JSON-RPC error with no id, under the HTTP status that says what was wrong. */
function refuse(
  c: Context<AppEnv>,
  status: ContentfulStatusCode,
  message: string,
  headers: Readonly<Record<string, string>> = {},
  code: number = RPC_ERROR.invalidRequest,
): Response {
  for (const [name, value] of Object.entries(headers)) {
    c.header(name, value);
  }
  return c.json({ jsonrpc: JSONRPC_VERSION, id: null, error: { code, message } }, status);
}

/** The bare media type of a Content-Type or Accept entry, lower-cased. */
function mediaType(value: string): string {
  return (value.split(';', 1)[0] ?? '').trim().toLowerCase();
}

/** Whether an Accept header takes JSON; no header takes anything. */
function acceptsJson(header: string | undefined): boolean {
  return (
    header === undefined || header.split(',').some((range) => ACCEPTS_JSON.has(mediaType(range)))
  );
}

/** Why a request cannot reach the MCP server at all, as the reply; null when it may. */
function transportRefusal(c: Context<AppEnv>): Response | null {
  if (c.req.method !== 'POST') {
    return refuse(
      c,
      HTTP_STATUS.METHOD_NOT_ALLOWED,
      'The MCP endpoint takes POST only: this server keeps no session and opens no stream.',
      { Allow: 'POST' },
    );
  }
  const origin = c.req.header('Origin');
  if (origin !== undefined && origin !== new URL(c.req.url).origin) {
    return refuse(c, HTTP_STATUS.FORBIDDEN, 'Requests from another site are refused.');
  }
  if (readBearer(c.req.header('Authorization')) === null) {
    return refuse(
      c,
      HTTP_STATUS.UNAUTHORIZED,
      'The MCP endpoint takes an API token: send Authorization: Bearer <token>. Make a read token under Settings → API tokens.',
      { 'WWW-Authenticate': BEARER_CHALLENGE },
    );
  }
  return null;
}

export const mcpTransport: MiddlewareHandler<AppEnv> = async (c, next) => {
  const refusal = transportRefusal(c);
  if (refusal !== null) {
    c.res = refusal;
    return;
  }
  await next();
};

/**
 * The API as a tool reads it: a GET of a token-reachable route, sent through
 * this Worker's own app with the caller's bearer, so the read is checked,
 * scoped, and logged exactly as the same request from the caller would be.
 * A refusal the model can act on (the record is not there, is out of scope,
 * or the API is rate limited) becomes a ToolFailure; anything else is a fault.
 */
function readApi(c: Context<AppEnv>, dispatch: Dispatch): ReadApi {
  const origin = new URL(c.req.url).origin;
  const headers = new Headers({ Accept: JSON_MEDIA_TYPE });
  for (const name of FORWARDED_HEADERS) {
    const value = c.req.header(name);
    if (value !== undefined) {
      headers.set(name, value);
    }
  }
  return {
    async get(path) {
      const url = new URL(path, origin);
      if (
        url.origin !== origin ||
        !url.pathname.startsWith('/api/') ||
        bearerRefused('GET', url.pathname)
      ) {
        throw new Error(`A tool asked for ${url.pathname}, which no token may read`);
      }
      const response = await dispatch(
        new Request(url, { method: 'GET', headers }),
        c.env,
        c.executionCtx,
      );
      const body: unknown = await response.json();
      if (response.ok) {
        return body;
      }
      const message =
        isJsonObject(body) && typeof body['message'] === 'string'
          ? body['message']
          : `The API answered ${String(response.status)}`;
      if (response.status === HTTP_STATUS.TOO_MANY_REQUESTS) {
        throw new ToolFailure(
          `${message} (try again in ${response.headers.get('Retry-After') ?? 'a few'} seconds)`,
        );
      }
      if (response.status >= HTTP_STATUS.INTERNAL_SERVER_ERROR) {
        throw new Error(`GET ${url.pathname} failed with ${String(response.status)}: ${message}`);
      }
      throw new ToolFailure(message);
    },
  };
}

/** The audit row of one tool call: the tool, what it was about, how it ended, and the token. */
async function auditCall(
  c: Context<AppEnv>,
  name: string,
  target: ToolTarget | null,
  ending: string,
): Promise<void> {
  const token = c.get('apiToken');
  const what = target === null || target.label === '' ? name : `${name} ${target.label}`;
  const by = token === null ? '' : ` (token ${token.name}, ${token.prefix}…)`;
  await audit(c, 'mcp_tool_called', {
    detail: `${what}: ${ending}${by}`,
    ...(target?.id === null || target === null ? {} : { subjectId: target.id }),
  });
}

/** One tools/call: counted against the quota, run, and audited however it ends. */
async function callTool(
  c: Context<AppEnv>,
  dispatch: Dispatch,
  name: string,
  args: JsonObject,
): Promise<ToolOutcome> {
  const tool = findTool(name);
  if (tool === undefined) {
    throw new Error(`tools/call reached the route for a tool it does not have: ${name}`);
  }
  const admitted = await admitQuota(c, MCP_QUOTA);
  if (!admitted.allowed) {
    const minutes = Math.ceil(admitted.retryAfterSeconds / SECONDS_PER_MINUTE);
    const message = `Too many tool calls: at most ${String(MCP_TOOL_CALLS_PER_HOUR)} an hour. Try again in ${plural(minutes, 'minute', 'minutes')}.`;
    await auditCall(c, name, null, 'refused, over the hourly quota');
    return { ok: false, message };
  }
  const prepared = tool.prepare(args);
  if (!prepared.ok) {
    await auditCall(c, name, null, `refused: ${prepared.message}`);
    return prepared;
  }
  let outcome: ToolOutcome;
  try {
    outcome = await runPrepared(prepared.run, {
      api: readApi(c, dispatch),
      today: nowIso().slice(0, ISO_DAY_LENGTH),
    });
  } catch (error) {
    logEvent({
      level: 'error',
      event: 'mcp',
      requestId: c.get('requestId'),
      ...describeError(error),
    });
    await auditCall(c, name, prepared.target, 'failed with an internal error');
    throw error;
  }
  await auditCall(
    c,
    name,
    prepared.target,
    outcome.ok ? 'answered' : `refused: ${outcome.message}`,
  );
  return outcome;
}

/** The server as one request sees it: its name, its tools, and calls that run as the caller. */
function serverFor(c: Context<AppEnv>, dispatch: Dispatch): McpServer {
  const { appName } = c.get('config');
  return {
    info: { name: appName, version: APP_VERSION },
    instructions: serverInstructions(appName),
    tools: TOOLS,
    callTool: async (name, args) => await callTool(c, dispatch, name, args),
  };
}

/** The JSON-RPC message in a request's body; a refusal Response when there is none to read. */
async function readMessage(c: Context<AppEnv>): Promise<{ readonly message: unknown } | Response> {
  if (mediaType(c.req.header('Content-Type') ?? '') !== JSON_MEDIA_TYPE) {
    return refuse(
      c,
      HTTP_STATUS.UNSUPPORTED_MEDIA_TYPE,
      'Send the JSON-RPC message as application/json.',
    );
  }
  if (!acceptsJson(c.req.header('Accept'))) {
    return refuse(
      c,
      HTTP_STATUS.NOT_ACCEPTABLE,
      'This server answers every request with application/json; accept it.',
    );
  }
  let bytes: Uint8Array;
  try {
    bytes = await readRequestBytes(c, 'json');
  } catch (error) {
    if (error instanceof AppError) {
      return refuse(c, error.status, error.message);
    }
    throw error;
  }
  try {
    return { message: JSON.parse(new TextDecoder().decode(bytes)) };
  } catch {
    return refuse(
      c,
      HTTP_STATUS.BAD_REQUEST,
      'Parse error: the body is not JSON.',
      {},
      RPC_ERROR.parse,
    );
  }
}

/** POST /api/mcp, answering through `dispatch` (the app's own fetch) for every read a tool makes. */
export function mcpRoutes(dispatch: Dispatch): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  routes.post(MCP_ENDPOINT.path.replace(/^\/api/u, ''), async (c) => {
    const read = await readMessage(c);
    if (read instanceof Response) {
      return read;
    }
    const reply = await handleMcp(read.message, c.req.raw.headers, serverFor(c, dispatch));
    return reply.body === null
      ? c.body(null, HTTP_STATUS.ACCEPTED)
      : c.json(reply.body, reply.status);
  });
  return routes;
}
