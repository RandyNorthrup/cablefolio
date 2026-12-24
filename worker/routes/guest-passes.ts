// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import * as z from 'zod/mini';
import { cableTypeSchema } from '../../shared/cable.ts';
import {
  ATTACHMENT_MAX_BYTES,
  ATTACHMENT_TITLE_MAX_LENGTH,
  ATTACHMENT_UPLOAD_OVERHEAD_BYTES,
  GUEST_AUDIT_ACTOR,
  GUEST_PASS_MAX_CONTRIBUTIONS,
  HTTP_STATUS,
  NAME_MAX_LENGTH,
  NOTE_MAX_LENGTH,
  PHOTO_CAPTION_MAX_LENGTH,
  PHOTO_MAX_BYTES,
  PHOTO_UPLOAD_OVERHEAD_BYTES,
  SHORT_TEXT_MAX_LENGTH,
} from '../../shared/constants.ts';
import { canManageUsers } from '../../shared/roles.ts';
import {
  describeGuestPass,
  guestAttachmentKindSchema,
  guestAttribution,
  type GuestPass,
  guestPassHref,
  guestPassInputSchema,
  guestPassState,
} from '../../shared/schemas/guest-pass.ts';
import { shareExpiryFrom } from '../../shared/schemas/share-link.ts';
import { walkRooms } from '../../shared/tree.ts';
import { assertKindMatchesBytes, inspectAttachment, safeFilename } from '../attachments/inspect.ts';
import { attachmentKey, createAttachment } from '../db/attachments.ts';
import { createDrop } from '../db/cable-drops.ts';
import { archivedAbove, organizationOfProperty } from '../db/clients.ts';
import {
  createGuestPass,
  findGuestPassBySecret,
  getGuestPass,
  listGuestPasses,
  recordGuestContribution,
  revokeGuestPass,
} from '../db/guest-passes.ts';
import { recordChange } from '../db/history.ts';
import { newId } from '../db/ids.ts';
import { checkShareAllowed, recordAttempt, type ShareAttemptKind } from '../db/login-attempts.ts';
import { createNote } from '../db/notes.ts';
import { getOrganization } from '../db/organizations.ts';
import { pathFor } from '../db/paths.ts';
import { createPhoto, photoKeys } from '../db/photos.ts';
import { getProperty } from '../db/properties.ts';
import { nowIso, nowSeconds } from '../db/time.ts';
import { clientTree } from '../db/tree.ts';
import {
  guestHtmlResponse,
  type GuestNodeOption,
  type GuestRoomOption,
  renderGuestPortalBody,
  renderGuestRefusedBody,
} from '../guests/page.ts';
import { AppError, forbidden, invalid, notFound, tooLarge } from '../http/errors.ts';
import { isSameOriginRequest } from '../http/middleware.ts';
import { requestOrigin } from '../http/origin.ts';
import { assertOrganizationAcceptsUpload } from '../http/plan.ts';
import { parseFormBody, parseJsonBody } from '../http/validate.ts';
import { inspectImage } from '../photos/inspect.ts';
import { withoutMetadata } from '../photos/metadata.ts';
import { sniffImageType } from '../photos/sniff.ts';
import { formatGeneratedAt } from '../report/html.ts';
import { audit, auditAs } from './audit.ts';
import { assertVerifiedForOutbound } from './signup.ts';
import type { PathEntry } from '../../shared/schemas/common.ts';
import type { Property } from '../../shared/schemas/property.ts';
import type { AppEnv } from '../app-env.ts';
import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';

// Time-limited guest contributor passes on one property (migration 0136, SaaS
// Business tier). Two halves kept together like `worker/routes/shares.ts` and
// `worker/routes/secret-links.ts`:
//
//   Managing half (under `/api`, behind session, CSRF, tenant guard,
//   Business plan check on POST, refused to API bearer tokens):
//     GET    /api/properties/:id/guests    list passes for a property (managers)
//     POST   /api/properties/:id/guests    mint a pass and return URL once (managers, Business)
//     DELETE /api/guest-passes/:id         revoke an active pass immediately (managers)
//
//   Anonymous contributor half (under `/share/guest/:secret`, never reads
//   session cookies or Authorization headers, zero JavaScript, SHA-256 CSP,
//   per-IP throttled, uniform 404 on unknown/expired/revoked passes,
//   same-origin verified on every POST):
//     GET  /share/guest/:secret            scoped submission page
//     POST /share/guest/:secret/note       add an attributed field note
//     POST /share/guest/:secret/photo      upload an attributed site photo
//     POST /share/guest/:secret/drop       record a cable run (`capture` only)
//     POST /share/guest/:secret/file       upload a test/plan/other file (`capture` only)

export const guestPassRoutes = new Hono<AppEnv>();
export const guestPublicRoutes = new Hono<AppEnv>();

const MANAGERS_ONLY = 'Only an admin or the owner manages guest contributor passes';
const REFUSED_TITLE = 'This guest pass is not available';
const REFUSED_MESSAGE =
  'This guest contributor link has expired, was revoked, or does not exist. Ask whoever sent it for a new pass.';
const BUSY_TITLE = 'Too many requests';
const BUSY_MESSAGE = 'Too many requests were sent from this address. Try again later.';
const CROSS_SITE_TITLE = 'Submission blocked';
const CROSS_SITE_MESSAGE =
  'Submit this form directly from the guest contributor page rather than from another site.';
const ARCHIVED_TITLE = 'This property is archived';
const ARCHIVED_MESSAGE =
  'This property is currently archived and read-only. Ask the site manager to unarchive it before submitting updates.';
const FULL_MESSAGE = `This pass has been used for ${String(GUEST_PASS_MAX_CONTRIBUTIONS)} contributions, which is all one pass takes. Ask whoever sent it for a new one.`;
const GUEST_NODE_TYPES = ['property', 'room', 'rack', 'item', 'drop'] as const;
type GuestNodeType = (typeof GUEST_NODE_TYPES)[number];
const guestNodeTypeSchema = z.enum(GUEST_NODE_TYPES);
const SEE_OTHER_STATUS = 303;
const RATE_LIMIT_STATUS = 429;
const DROP_NOTES_MAX = 400;

function requireGuestManager(c: Context<AppEnv>): void {
  if (!canManageUsers(c.get('user').role)) {
    throw forbidden(MANAGERS_ONLY);
  }
}

function formText(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === 'string' ? value.trim() : '';
}

async function throttled(c: Context<AppEnv>, kind: ShareAttemptKind): Promise<Response | null> {
  const ip = requestOrigin(c).ip;
  const decision = await checkShareAllowed(c.env.DB, kind, ip, nowSeconds());
  if (decision.allowed) {
    return null;
  }
  const response = await guestHtmlResponse(
    BUSY_TITLE,
    renderGuestRefusedBody(BUSY_TITLE, BUSY_MESSAGE),
    RATE_LIMIT_STATUS,
  );
  response.headers.set('Retry-After', String(decision.retryAfterSeconds));
  return response;
}

async function refusePass(
  c: Context<AppEnv>,
  reason: string,
  organizationId: string | null,
  subject: string,
): Promise<Response> {
  const ip = requestOrigin(c).ip;
  await recordAttempt(
    c.env.DB,
    {
      kind: 'share_reject',
      ip,
      subject,
      success: false,
    },
    nowSeconds(),
  );
  if (organizationId !== null) {
    await auditAs(
      c,
      { id: null, username: GUEST_AUDIT_ACTOR },
      'guest_pass_refused',
      { detail: reason },
      organizationId,
    );
  }
  return await guestHtmlResponse(
    REFUSED_TITLE,
    renderGuestRefusedBody(REFUSED_TITLE, REFUSED_MESSAGE),
    HTTP_STATUS.NOT_FOUND,
  );
}

interface ResolvedGuest {
  readonly secret: string;
  readonly pass: GuestPass;
  readonly property: Property;
  readonly organizationId: string;
  readonly brand: string;
  readonly nodes: readonly GuestNodeOption[];
  readonly rooms: readonly GuestRoomOption[];
  readonly validNodeKeys: ReadonlySet<string>;
  readonly validRoomIds: ReadonlySet<string>;
}

async function resolveLiveGuest(c: Context<AppEnv>): Promise<ResolvedGuest | Response> {
  const rejectLimited = await throttled(c, 'share_reject');
  if (rejectLimited !== null) {
    return rejectLimited;
  }
  const viewLimited = await throttled(c, 'share_view');
  if (viewLimited !== null) {
    return viewLimited;
  }
  const secret = c.req.param('secret') ?? '';
  const pass = await findGuestPassBySecret(c.env.DB, secret);
  if (pass === null) {
    return await refusePass(c, 'unknown guest pass secret', null, 'guest');
  }
  const organizationId = await organizationOfProperty(c.env.DB, pass.propertyId);
  const property = await getProperty(c.env.DB, pass.propertyId);
  if (organizationId === null || property === null) {
    return await refusePass(
      c,
      `${describeGuestPass(pass)} · property gone`,
      organizationId,
      pass.prefix,
    );
  }
  const state = guestPassState(pass, Date.now());
  if (state !== 'live') {
    return await refusePass(
      c,
      `${describeGuestPass(pass)} · ${state}`,
      organizationId,
      pass.prefix,
    );
  }
  const archived = await archivedAbove(c.env.DB, {
    clientId: property.clientId,
    propertyId: property.id,
  });
  if (archived !== null) {
    return await guestHtmlResponse(
      ARCHIVED_TITLE,
      renderGuestRefusedBody(ARCHIVED_TITLE, ARCHIVED_MESSAGE),
      HTTP_STATUS.CONFLICT,
    );
  }
  const [org, tree] = await Promise.all([
    getOrganization(c.env.DB, organizationId),
    clientTree(c.env.DB, property.clientId),
  ]);
  const branch = tree?.properties.find((entry) => entry.property.id === property.id);
  const nodes: GuestNodeOption[] = [
    { value: `property:${property.id}`, label: `Property: ${property.name}` },
  ];
  const rooms: GuestRoomOption[] = [];
  const validNodeKeys = new Set<string>([`property:${property.id}`]);
  const validRoomIds = new Set<string>();
  if (branch !== undefined) {
    walkRooms(branch.rooms, property.id, (room, context) => {
      const roomLabel = context.path.join(' / ');
      rooms.push({ id: room.room.id, label: roomLabel });
      validRoomIds.add(room.room.id);
      const roomKey = `room:${room.room.id}`;
      nodes.push({ value: roomKey, label: `Room: ${roomLabel}` });
      validNodeKeys.add(roomKey);
      for (const rack of room.racks) {
        const rackKey = `rack:${rack.rack.id}`;
        nodes.push({ value: rackKey, label: `Rack: ${roomLabel} › ${rack.rack.name}` });
        validNodeKeys.add(rackKey);
        for (const item of rack.items) {
          const itemKey = `item:${item.id}`;
          nodes.push({ value: itemKey, label: `Device: ${rack.rack.name} › ${item.name}` });
          validNodeKeys.add(itemKey);
        }
      }
      for (const item of room.items) {
        const itemKey = `item:${item.id}`;
        nodes.push({ value: itemKey, label: `Device: ${roomLabel} › ${item.name}` });
        validNodeKeys.add(itemKey);
      }
      for (const drop of room.drops) {
        const dropKey = `drop:${drop.id}`;
        nodes.push({ value: dropKey, label: `Cable run: ${roomLabel} › ${drop.label}` });
        validNodeKeys.add(dropKey);
      }
    });
  }
  const brand = org?.name.trim() ? org.name : c.env.APP_NAME;
  return {
    secret,
    pass,
    property,
    organizationId,
    brand,
    nodes,
    rooms,
    validNodeKeys,
    validRoomIds,
  };
}

/** Parse `<type>:<id>` and verify the target strictly belongs to this pass's ONE property. */
async function resolveTargetNode(
  db: D1Database,
  resolved: ResolvedGuest,
  raw: string,
): Promise<{
  readonly type: GuestNodeType;
  readonly id: string;
  readonly path: readonly PathEntry[];
}> {
  const fallback = `property:${resolved.property.id}`;
  const candidate = raw === '' ? fallback : raw;
  const separator = candidate.indexOf(':');
  if (separator === -1 || !resolved.validNodeKeys.has(candidate)) {
    throw invalid('Choose a location that belongs to this property.');
  }
  const type = z.parse(guestNodeTypeSchema, candidate.slice(0, separator));
  const id = candidate.slice(separator + 1);
  const path = await pathFor(db, type, id);
  if (!path?.some((entry) => entry.type === 'property' && entry.id === resolved.property.id)) {
    throw invalid('Choose a location that belongs to this property.');
  }
  return { type, id, path };
}

async function renderPortal(
  resolved: ResolvedGuest,
  options: {
    readonly saved?: string;
    readonly error?: string;
    readonly status?: ContentfulStatusCode;
  } = {},
): Promise<Response> {
  const body = renderGuestPortalBody({
    brand: resolved.brand,
    propertyName: resolved.property.name,
    pass: resolved.pass,
    actionBase: guestPassHref(resolved.secret),
    nodes: resolved.nodes,
    rooms: resolved.rooms,
    saved: options.saved ?? '',
    error: options.error ?? '',
  });
  return await guestHtmlResponse(
    `${resolved.property.name} — Guest contributor`,
    body,
    options.status ?? HTTP_STATUS.OK,
  );
}

function redirectSaved(secret: string, kind: string): Response {
  return new Response(null, {
    status: SEE_OTHER_STATUS,
    headers: {
      Location: `${guestPassHref(secret)}?saved=${encodeURIComponent(kind)}`,
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
    },
  });
}

/** The live pass a request names, with the request counted against its source's hourly allowance. */
async function countedGuest(c: Context<AppEnv>): Promise<ResolvedGuest | Response> {
  const resolved = await resolveLiveGuest(c);
  if (!(resolved instanceof Response)) {
    await recordAttempt(
      c.env.DB,
      {
        kind: 'share_view',
        ip: requestOrigin(c).ip,
        subject: resolved.pass.prefix,
        success: true,
      },
      nowSeconds(),
    );
  }
  return resolved;
}

async function guardPost(c: Context<AppEnv>): Promise<ResolvedGuest | Response> {
  if (!isSameOriginRequest(c)) {
    return await guestHtmlResponse(
      CROSS_SITE_TITLE,
      renderGuestRefusedBody(CROSS_SITE_TITLE, CROSS_SITE_MESSAGE),
      HTTP_STATUS.FORBIDDEN,
    );
  }
  // Every try counts, not only those that end in a record: a refused upload
  // has already sent its bytes.
  const resolved = await countedGuest(c);
  if (resolved instanceof Response) {
    return resolved;
  }
  if (resolved.pass.contributionCount >= GUEST_PASS_MAX_CONTRIBUTIONS) {
    return await renderPortal(resolved, { error: FULL_MESSAGE, status: HTTP_STATUS.CONFLICT });
  }
  return resolved;
}

async function finishContribution(
  c: Context<AppEnv>,
  resolved: ResolvedGuest,
  kind: 'note' | 'photo' | 'drop' | 'file',
  summary: string,
  action: 'note_added' | 'photo_added' | 'created' | 'attachment_added',
  path: readonly PathEntry[],
): Promise<Response> {
  const at = nowIso();
  await recordGuestContribution(c.env.DB, resolved.pass.id, at);
  await recordChange(c.env.DB, {
    organizationId: resolved.organizationId,
    userId: null,
    username: GUEST_AUDIT_ACTOR,
    displayName: resolved.pass.guestName,
    action,
    path,
    alsoUnder: [],
    summary: guestAttribution(resolved.pass, summary, NOTE_MAX_LENGTH),
    fields: [],
    before: {},
  });
  await auditAs(
    c,
    { id: null, username: GUEST_AUDIT_ACTOR },
    'guest_contribution',
    {
      detail: `${describeGuestPass(resolved.pass)} · ${resolved.property.name} · ${kind}: ${summary}`,
    },
    resolved.organizationId,
  );
  return redirectSaved(resolved.secret, kind);
}

function errorMessage(caught: unknown): {
  readonly message: string;
  readonly status: ContentfulStatusCode;
} {
  if (caught instanceof AppError) {
    return { message: caught.message, status: caught.status };
  }
  return { message: 'The submission could not be saved.', status: HTTP_STATUS.BAD_REQUEST };
}

// --- Managing API routes (session + CSRF + tenant + Business plan on POST) ---

guestPassRoutes.get('/properties/:id/guests', async (c) => {
  requireGuestManager(c);
  const id = c.req.param('id');
  if ((await getProperty(c.env.DB, id)) === null) {
    throw notFound('Property');
  }
  return c.json({ guests: await listGuestPasses(c.env.DB, id) });
});

guestPassRoutes.post('/properties/:id/guests', async (c) => {
  requireGuestManager(c);
  await assertVerifiedForOutbound(c, 'creating a guest contributor pass');
  const id = c.req.param('id');
  const input = await parseJsonBody(c, guestPassInputSchema);
  const property = await getProperty(c.env.DB, id);
  if (property === null) {
    throw notFound('Property');
  }
  const user = c.get('user');
  const createdAt = nowIso();
  const { guest, secret } = await createGuestPass(
    c.env.DB,
    {
      propertyId: id,
      guestName: input.guestName,
      guestEmail: input.guestEmail,
      scopeNote: input.scopeNote,
      permissions: input.permissions,
      expiresAt: shareExpiryFrom(createdAt, input.expiresInDays),
      createdBy: user.id,
      createdByUsername: user.username,
      createdByDisplayName: user.displayName,
    },
    createdAt,
  );
  await audit(c, 'guest_pass_created', {
    detail: `${describeGuestPass(guest)} · ${property.name} · ${guest.permissions} · expires ${formatGeneratedAt(guest.expiresAt)}`,
  });
  return c.json(
    { guest, url: `${new URL(c.req.url).origin}${guestPassHref(secret)}` },
    HTTP_STATUS.CREATED,
  );
});

guestPassRoutes.delete('/guest-passes/:id', async (c) => {
  requireGuestManager(c);
  const id = c.req.param('id');
  const existing = await getGuestPass(c.env.DB, id);
  if (existing === null) {
    throw notFound('Guest pass');
  }
  const user = c.get('user');
  const revoked = await revokeGuestPass(c.env.DB, id, user.id, user.username);
  if (!revoked) {
    throw notFound('Guest pass');
  }
  await audit(c, 'guest_pass_revoked', {
    detail: describeGuestPass(existing),
  });
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});

// --- Anonymous public contributor routes (`/share/guest/:secret`) ------------

guestPublicRoutes.get('/:secret', async (c) => {
  const resolved = await countedGuest(c);
  if (resolved instanceof Response) {
    return resolved;
  }
  return await renderPortal(resolved, { saved: c.req.query('saved') ?? '' });
});

guestPublicRoutes.post('/:secret/note', async (c) => {
  const resolved = await guardPost(c);
  if (resolved instanceof Response) {
    return resolved;
  }
  try {
    await assertOrganizationAcceptsUpload(
      c.env.DB,
      resolved.organizationId,
      c.get('config').tiers,
      0,
    );
    const form = await parseFormBody(c);
    const target = await resolveTargetNode(c.env.DB, resolved, formText(form, 'target'));
    const rawBody = formText(form, 'body');
    if (rawBody === '') {
      throw invalid('Write a note before submitting.');
    }
    const body = guestAttribution(resolved.pass, rawBody, NOTE_MAX_LENGTH);
    await createNote(c.env.DB, {
      nodeType: target.type,
      nodeId: target.id,
      userId: null,
      username: GUEST_AUDIT_ACTOR,
      displayName: resolved.pass.guestName,
      body,
      level: 'info',
      pinned: false,
    });
    return await finishContribution(
      c,
      resolved,
      'note',
      rawBody.slice(0, SHORT_TEXT_MAX_LENGTH),
      'note_added',
      target.path,
    );
  } catch (error: unknown) {
    const failure = errorMessage(error);
    return await renderPortal(resolved, { error: failure.message, status: failure.status });
  }
});

guestPublicRoutes.post('/:secret/photo', async (c) => {
  const resolved = await guardPost(c);
  if (resolved instanceof Response) {
    return resolved;
  }
  try {
    const declared = Number(c.req.header('Content-Length') ?? '0');
    if (declared > PHOTO_MAX_BYTES + PHOTO_UPLOAD_OVERHEAD_BYTES) {
      throw tooLarge('The photo exceeds the maximum allowed upload size.');
    }
    const form = await parseFormBody(c);
    const target = await resolveTargetNode(c.env.DB, resolved, formText(form, 'target'));
    const part = form.get('file');
    if (!(part instanceof File) || part.size === 0) {
      throw invalid('Choose a JPEG, PNG, or WebP photo to upload.');
    }
    const inspected = await inspectImage(part, PHOTO_MAX_BYTES, 'photo');
    const bytes = withoutMetadata(inspected.contentType, inspected.bytes);
    await assertOrganizationAcceptsUpload(
      c.env.DB,
      resolved.organizationId,
      c.get('config').tiers,
      bytes.byteLength,
    );
    const photoId = newId();
    const keys = photoKeys(
      resolved.organizationId,
      target.type,
      target.id,
      photoId,
      inspected.contentType,
      inspected.contentType,
    );
    await Promise.all([
      c.env.PHOTOS.put(keys.r2Key, bytes, {
        httpMetadata: { contentType: inspected.contentType },
      }),
      c.env.PHOTOS.put(keys.thumbKey, bytes, {
        httpMetadata: { contentType: inspected.contentType },
      }),
    ]);
    const caption = guestAttribution(
      resolved.pass,
      formText(form, 'caption'),
      PHOTO_CAPTION_MAX_LENGTH,
    );
    await createPhoto(c.env.DB, photoId, {
      nodeType: target.type,
      nodeId: target.id,
      clientId: resolved.property.clientId,
      r2Key: keys.r2Key,
      thumbKey: keys.thumbKey,
      contentType: inspected.contentType,
      sizeBytes: bytes.byteLength,
      width: inspected.width,
      height: inspected.height,
      caption,
      takenAt: null,
      tags: ['guest'],
      point: null,
    });
    return await finishContribution(
      c,
      resolved,
      'photo',
      formText(form, 'caption') || part.name || 'site photo',
      'photo_added',
      target.path,
    );
  } catch (error: unknown) {
    const failure = errorMessage(error);
    return await renderPortal(resolved, { error: failure.message, status: failure.status });
  }
});

async function guardCapturePost(c: Context<AppEnv>): Promise<ResolvedGuest | Response> {
  const resolved = await guardPost(c);
  if (resolved instanceof Response) {
    return resolved;
  }
  if (resolved.pass.permissions !== 'capture') {
    return await renderPortal(resolved, {
      error: 'This guest pass only allows adding photos and notes.',
      status: HTTP_STATUS.FORBIDDEN,
    });
  }
  return resolved;
}

guestPublicRoutes.post('/:secret/drop', async (c) => {
  const resolved = await guardCapturePost(c);
  if (resolved instanceof Response) {
    return resolved;
  }
  try {
    await assertOrganizationAcceptsUpload(
      c.env.DB,
      resolved.organizationId,
      c.get('config').tiers,
      0,
    );
    const form = await parseFormBody(c);
    const roomId = formText(form, 'roomId');
    if (!resolved.validRoomIds.has(roomId)) {
      throw invalid('Choose a room belonging to this property.');
    }
    const label = formText(form, 'label').slice(0, NAME_MAX_LENGTH);
    if (label === '') {
      throw invalid('Enter a run label.');
    }
    const parsedType = z.safeParse(cableTypeSchema, formText(form, 'cableType'));
    const cableType = parsedType.success ? parsedType.data : 'cat6';
    const drop = await createDrop(c.env.DB, roomId, {
      cableId: '',
      label,
      lengthValue: null,
      lengthUnit: 'ft',
      cableType,
      terminationType: 'rj45_keystone',
      fromLocationText: '',
      fromNode: null,
      toNode: null,
      color: null,
      status: 'active',
      testedOn: null,
      testResult: '',
      measuredLength: null,
    });
    // The form asks where the run goes. A run's far end is a record on the map
    // and has no free text of its own (only the end it comes from does), so
    // the guest's words are kept as the run's note, named as that end.
    const goesTo = formText(form, 'toLabel').slice(0, SHORT_TEXT_MAX_LENGTH);
    const notesText = [
      goesTo === '' ? '' : `Goes to: ${goesTo}`,
      formText(form, 'notes').slice(0, DROP_NOTES_MAX),
    ]
      .filter((line) => line !== '')
      .join('\n');
    if (notesText !== '') {
      await createNote(c.env.DB, {
        nodeType: 'drop',
        nodeId: drop.id,
        userId: null,
        username: GUEST_AUDIT_ACTOR,
        displayName: resolved.pass.guestName,
        body: guestAttribution(resolved.pass, notesText, NOTE_MAX_LENGTH),
        level: 'info',
        pinned: false,
      });
    }
    const path = (await pathFor(c.env.DB, 'drop', drop.id)) ?? [
      { type: 'client', id: resolved.property.clientId, name: '' },
      { type: 'property', id: resolved.property.id, name: resolved.property.name },
    ];
    return await finishContribution(c, resolved, 'drop', label, 'created', path);
  } catch (error: unknown) {
    const failure = errorMessage(error);
    return await renderPortal(resolved, { error: failure.message, status: failure.status });
  }
});

guestPublicRoutes.post('/:secret/file', async (c) => {
  const resolved = await guardCapturePost(c);
  if (resolved instanceof Response) {
    return resolved;
  }
  try {
    const declared = Number(c.req.header('Content-Length') ?? '0');
    if (declared > ATTACHMENT_MAX_BYTES + ATTACHMENT_UPLOAD_OVERHEAD_BYTES) {
      throw tooLarge('The file exceeds the maximum allowed upload size.');
    }
    const form = await parseFormBody(c);
    const target = await resolveTargetNode(c.env.DB, resolved, formText(form, 'target'));
    const kindParsed = z.safeParse(guestAttachmentKindSchema, formText(form, 'kind'));
    if (!kindParsed.success) {
      throw invalid('Choose a test result, floor plan, or other document kind.');
    }
    const part = form.get('file');
    if (!(part instanceof File) || part.size === 0) {
      throw invalid('Choose a file to upload.');
    }
    const filename = safeFilename(part.name);
    const inspected = await inspectAttachment(part, filename, ATTACHMENT_MAX_BYTES);
    assertKindMatchesBytes(kindParsed.data, inspected.contentType);
    // A picture sent as a file is a guest's photo all the same.
    const image = sniffImageType(inspected.bytes);
    const bytes = image === null ? inspected.bytes : withoutMetadata(image, inspected.bytes);
    await assertOrganizationAcceptsUpload(
      c.env.DB,
      resolved.organizationId,
      c.get('config').tiers,
      bytes.byteLength,
    );
    const attachmentId = newId();
    const r2Key = attachmentKey(
      resolved.organizationId,
      target.type,
      target.id,
      attachmentId,
      inspected.extension,
    );
    await c.env.PHOTOS.put(r2Key, bytes, {
      httpMetadata: { contentType: inspected.contentType },
    });
    const rawTitle = formText(form, 'title') || filename;
    const title = guestAttribution(resolved.pass, rawTitle, ATTACHMENT_TITLE_MAX_LENGTH);
    await createAttachment(c.env.DB, attachmentId, {
      nodeType: target.type,
      nodeId: target.id,
      kind: kindParsed.data,
      title,
      filename,
      r2Key,
      contentType: inspected.contentType,
      sizeBytes: bytes.byteLength,
      durationSeconds: null,
      userId: null,
      username: GUEST_AUDIT_ACTOR,
      displayName: resolved.pass.guestName,
    });
    return await finishContribution(c, resolved, 'file', filename, 'attachment_added', target.path);
  } catch (error: unknown) {
    const failure = errorMessage(error);
    return await renderPortal(resolved, { error: failure.message, status: failure.status });
  }
});
