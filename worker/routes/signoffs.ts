// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import * as z from 'zod/mini';
import {
  HTTP_STATUS,
  PHOTO_UPLOADS_PER_HOUR,
  QUOTA_WINDOW_SECONDS,
  SIGNATURE_MAX_BYTES,
  SIGNATURE_UPLOAD_OVERHEAD_BYTES,
} from '../../shared/constants.ts';
import { showValue } from '../../shared/history.ts';
import { canManageUsers } from '../../shared/roles.ts';
import {
  reopenInputSchema,
  type Signoff,
  SIGNOFF_FORM_FIELDS,
  signoffFieldsSchema,
  signerText,
} from '../../shared/schemas/signoff.ts';
import { getChecklist } from '../db/checklists.ts';
import { newId } from '../db/ids.ts';
import {
  createSignoff,
  getSignoff,
  reopenSignoff,
  type SignatureImage,
  signatureKey,
  type SignoffSubject,
  standingSignoffOf,
  subjectOf,
} from '../db/signoffs.ts';
import { getWorkOrder } from '../db/work-orders.ts';
import { conflict, forbidden, invalid, notFound, tooLarge } from '../http/errors.ts';
import { perAccountQuota } from '../http/quota.ts';
import { serveObject } from '../http/serve-object.ts';
import { parseFormBody, parseJsonBody } from '../http/validate.ts';
import { inspectImage } from '../photos/inspect.ts';
import { logChange } from './history.ts';
import type { AppEnv } from '../app-env.ts';
import type { Context } from 'hono';

// Customer sign-off:
//   POST /api/checklists/:id/signoff    multipart: signerName, signerRole, method, file (a drawn signature)
//   POST /api/work-orders/:id/signoff   the same, on a work order
//   POST /api/signoffs/:id/reopen       { reason } — a manager re-opens what was signed
//   GET  /api/signoffs/:id/image        the drawn signature's bytes, behind the session
//
// A drawn signature is an image the browser drew from the signing pad; the
// Worker checks it by its bytes the way it checks a photo, and keeps it in the
// photos bucket. A typed signature (the signer's name typed when drawing is not
// possible) has no image at all. While a sign-off stands, the checklist or work
// order it signs is locked: every edit route asks `assertUnsigned` first and is
// refused with the signer's name. Re-opening is a manager's, keeps the
// sign-off in the record with who re-opened it and why, and writes a history
// row on the property, as signing does.

export const signoffRoutes = new Hono<AppEnv>();

/** Signatures are drawn on a phone or typed, never photographed: a day's date reads fine. */
const DATE_LENGTH = 10;

/** Cache policy for a signature's bytes: a sign-off's image never changes. */
const SIGNATURE_CACHE_CONTROL = 'private, max-age=31536000, immutable';

const WHAT: Readonly<Record<SignoffSubject['kind'], string>> = {
  checklist: 'checklist',
  work_order: 'work order',
};

/**
 * Refuse an edit of a signed record, naming who signed it and when. Every
 * write route of a checklist (its steps included) and a work order (its lines
 * included) calls this before it writes anything.
 */
export async function assertUnsigned(c: Context<AppEnv>, subject: SignoffSubject): Promise<void> {
  const standing = await standingSignoffOf(c.env.DB, subject);
  if (standing !== null) {
    throw conflict(
      `This ${WHAT[subject.kind]} was signed off by ${signerText(standing)} on ${standing.signedAt.slice(0, DATE_LENGTH)}; a manager must re-open it before it can change`,
    );
  }
}

/** The record behind a sign-off route, with the property its history rows go on and its name. */
interface SignedRecord {
  readonly subject: SignoffSubject;
  readonly propertyId: string;
  readonly name: string;
}

async function recordOf(c: Context<AppEnv>, subject: SignoffSubject): Promise<SignedRecord> {
  if (subject.kind === 'checklist') {
    const checklist = await getChecklist(c.env.DB, subject.id);
    if (checklist === null) {
      throw notFound('Checklist');
    }
    return { subject, propertyId: checklist.propertyId, name: checklist.name };
  }
  const order = await getWorkOrder(c.env.DB, subject.id);
  if (order === null) {
    throw notFound('Work order');
  }
  return { subject, propertyId: order.propertyId, name: order.title };
}

/** Check a drawn signature by its bytes, as a photo is checked, and keep it in the photos bucket. */
async function storeSignature(
  c: Context<AppEnv>,
  subject: SignoffSubject,
  id: string,
  part: File,
): Promise<SignatureImage> {
  const inspected = await inspectImage(part, SIGNATURE_MAX_BYTES, 'signature');
  const key = signatureKey(c.get('organizationId'), subject, id, inspected.contentType);
  await c.env.PHOTOS.put(key, inspected.bytes, {
    httpMetadata: { contentType: inspected.contentType },
  });
  return {
    key,
    contentType: inspected.contentType,
    sizeBytes: inspected.bytes.byteLength,
    width: inspected.width,
    height: inspected.height,
  };
}

/** A text part of the form; a missing part reads as empty for the schema to judge. */
function textField(form: FormData, field: string): string {
  const value = form.get(field);
  return typeof value === 'string' ? value : '';
}

const SIGNED_ACTION = {
  checklist: 'checklist_signed_off',
  work_order: 'work_order_signed_off',
} as const;
const REOPENED_ACTION = {
  checklist: 'checklist_reopened',
  work_order: 'work_order_reopened',
} as const;

/** "Handover — Ana Ruiz, Site manager": what a sign-off's history rows say. */
function summaryOf(record: SignedRecord, signoff: Signoff): string {
  return showValue(`${record.name} — ${signerText(signoff)}`);
}

async function signOff(c: Context<AppEnv>, kind: SignoffSubject['kind']): Promise<Response> {
  // Refuse a clearly oversized body before buffering any of it.
  const declared = Number(c.req.header('Content-Length') ?? '0');
  if (declared > SIGNATURE_MAX_BYTES + SIGNATURE_UPLOAD_OVERHEAD_BYTES) {
    throw tooLarge('The signature is larger than a signature can be');
  }
  const record = await recordOf(c, { kind, id: z.parse(z.string(), c.req.param('id')) });
  const form = await parseFormBody(c);
  const fields = z.parse(signoffFieldsSchema, {
    signerName: textField(form, SIGNOFF_FORM_FIELDS.signerName),
    signerRole: textField(form, SIGNOFF_FORM_FIELDS.signerRole),
    method: textField(form, SIGNOFF_FORM_FIELDS.method),
  });
  const part = form.get(SIGNOFF_FORM_FIELDS.file);
  if (fields.method === 'typed' && part !== null) {
    throw invalid('A typed signature carries no image');
  }
  if (fields.method === 'drawn' && !(part instanceof File)) {
    throw invalid('Draw the signature first');
  }
  await assertUnsigned(c, record.subject);
  const user = c.get('user');
  const id = newId();
  const image = part instanceof File ? await storeSignature(c, record.subject, id, part) : null;
  const signoff = await createSignoff(
    c.env.DB,
    {
      subject: record.subject,
      signerName: fields.signerName,
      signerRole: fields.signerRole,
      image,
      userId: user.id,
      username: user.username,
      displayName: user.displayName,
    },
    id,
  );
  if (signoff === null) {
    // Another device signed between the check and the write: its sign-off
    // stands, and these bytes belong to nothing.
    if (image !== null) {
      await c.env.PHOTOS.delete(image.key);
    }
    await assertUnsigned(c, record.subject);
    throw conflict(`This ${WHAT[kind]} is already signed off`);
  }
  await logChange(c, {
    action: SIGNED_ACTION[kind],
    type: 'property',
    id: record.propertyId,
    summary: summaryOf(record, signoff),
  });
  return c.json({ signoff }, HTTP_STATUS.CREATED);
}

const SIGNOFF_PATHS = ['/checklists/:id/signoff', '/work-orders/:id/signoff'] as const;
for (const path of SIGNOFF_PATHS) {
  signoffRoutes.post(
    path,
    // A drawn signature is an upload to the photos bucket, counted with the photos.
    perAccountQuota({
      kind: 'photo_upload',
      max: PHOTO_UPLOADS_PER_HOUR,
      windowSeconds: QUOTA_WINDOW_SECONDS,
      what: 'photo and signature uploads',
    }),
  );
}

signoffRoutes.post('/checklists/:id/signoff', async (c) => await signOff(c, 'checklist'));
signoffRoutes.post('/work-orders/:id/signoff', async (c) => await signOff(c, 'work_order'));

signoffRoutes.post('/signoffs/:id/reopen', async (c) => {
  if (!canManageUsers(c.get('user').role)) {
    throw forbidden('Only an admin or the owner can re-open a signed record');
  }
  const { reason } = await parseJsonBody(c, reopenInputSchema);
  const stored = await getSignoff(c.env.DB, z.parse(z.string(), c.req.param('id')));
  if (stored === null) {
    throw notFound('Sign-off');
  }
  const record = await recordOf(c, subjectOf(stored.signoff));
  const { kind } = record.subject;
  const user = c.get('user');
  const signoff = await reopenSignoff(c.env.DB, stored.signoff.id, {
    userId: user.id,
    username: user.username,
    reason,
  });
  if (signoff === null) {
    throw conflict(`This ${WHAT[kind]} was already re-opened`);
  }
  await logChange(c, {
    action: REOPENED_ACTION[kind],
    type: 'property',
    id: record.propertyId,
    summary: `${summaryOf(record, signoff)}: ${reason}`,
  });
  return c.json({ signoff });
});

signoffRoutes.get('/signoffs/:id/image', async (c) => {
  const stored = await getSignoff(c.env.DB, z.parse(z.string(), c.req.param('id')));
  if (stored?.imageKey == null || stored.signoff.contentType === null) {
    throw notFound('Signature');
  }
  return await serveObject(
    c,
    stored.imageKey,
    stored.signoff.contentType,
    SIGNATURE_CACHE_CONTROL,
    'The signature',
  );
});
