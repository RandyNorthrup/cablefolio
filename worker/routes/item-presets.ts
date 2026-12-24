// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import * as z from 'zod/mini';
import { HTTP_STATUS, PRESET_PICTURE_MAX_BYTES } from '../../shared/constants.ts';
import { detailsSchemaFor, type ItemType } from '../../shared/item-types.ts';
import { presetLibraryOf } from '../../shared/preset-library.ts';
import { presetLibraryFileName } from '../../shared/report.ts';
import { canChangePreset } from '../../shared/roles.ts';
import {
  itemPresetInputSchema,
  itemPresetPatchSchema,
  presetFromItemSchema,
  presetLibrarySchema,
} from '../../shared/schemas/item-preset.ts';
import { PHOTO_FORM_FIELDS } from '../../shared/schemas/photo.ts';
import {
  createPreset,
  deletePreset,
  getPreset,
  listPresets,
  presetIdTaken,
  presetNameTaken,
  presetPictureKey,
  presetShapeOf,
  setPresetPicture,
  updatePreset,
} from '../db/item-presets.ts';
import { getItem } from '../db/items.ts';
import { conflict, forbidden, invalid, notFound } from '../http/errors.ts';
import { assertFresh, ifMatch, orStale, replayedCreate } from '../http/preconditions.ts';
import { serveObject } from '../http/serve-object.ts';
import { parseCreateBody, parseFormBody, parseJsonBody } from '../http/validate.ts';
import { imageContentTypeOf, imageKey } from '../photos/image-keys.ts';
import { inspectImage } from '../photos/inspect.ts';
import { audit } from './audit.ts';
import type { ItemPreset } from '../../shared/schemas/item-preset.ts';
import type { AppEnv } from '../app-env.ts';
import type { Context } from 'hono';

// Device model presets:
//   GET    /api/presets              every preset, by name
//   POST   /api/presets              anyone: a technician saves what they keep typing
//   PATCH  /api/presets/:id          its maker, or a manager
//   DELETE /api/presets/:id          its maker, or a manager
//   POST   /api/items/:id/preset     { name } → a preset made from a device
//   PUT    /api/presets/:id/picture  the model's product picture (multipart `file`)
//   DELETE /api/presets/:id/picture  remove it
//   GET    /api/presets/:id/picture  the bytes, session required
//
// A preset is a template rather than a node of the map, so nothing here
// writes change history; the security audit log records who saved, changed,
// or removed which preset by name. `details` is checked against the schema
// of the preset's own type on every write, so a switch preset cannot carry
// an access point's fields. Names are unique without regard to case: a
// second "UniFi USW-24" is a 409, not a silent duplicate in the picker.

export const itemPresetRoutes = new Hono<AppEnv>();

/** The typed details of `type`, or a 400 naming the field that does not belong. */
function checkDetails(type: ItemType, details: Readonly<Record<string, unknown>>): void {
  if (Object.hasOwn(details, 'templateLayout'))
    throw invalid('A preset face belongs in layout, not in device details');
  const result = z.safeParse(detailsSchemaFor(type), details);
  if (!result.success) {
    const first = result.error.issues[0];
    throw invalid(
      `Preset details do not fit a ${type}: ${first === undefined ? 'unknown field' : `${first.path.map(String).join('.')} ${first.message}`}`,
    );
  }
}

async function refuseTakenName(
  c: Context<AppEnv>,
  name: string,
  exclude: string | null,
): Promise<void> {
  if (await presetNameTaken(c.env.DB, c.get('organizationId'), name, exclude)) {
    throw conflict(`A preset called "${name}" already exists`);
  }
}

async function presetOrThrow(c: Context<AppEnv>, id: string): Promise<ItemPreset> {
  const preset = await getPreset(c.env.DB, c.get('organizationId'), id);
  if (preset === null) {
    throw notFound('Preset');
  }
  return preset;
}

/** Only whoever saved a preset, or a manager, may change or remove it. */
function assertMayChange(c: Context<AppEnv>, preset: ItemPreset): void {
  if (!canChangePreset(c.get('user'), preset.createdBy)) {
    throw forbidden('Only whoever saved the preset or an admin can change it');
  }
}

itemPresetRoutes.get('/presets', async (c) =>
  c.json({ presets: await listPresets(c.env.DB, c.get('organizationId')) }),
);

/**
 * The presets as a library file: the inputs they were saved from, so another
 * install imports them unchanged. Nothing that names an account travels.
 */
itemPresetRoutes.get('/presets/library.json', async (c) => {
  c.header(
    'Content-Disposition',
    `attachment; filename="${presetLibraryFileName(c.env.APP_NAME)}"`,
  );
  return c.json(presetLibraryOf(await listPresets(c.env.DB, c.get('organizationId'))));
});

/**
 * Bring a library file in. Each entry is checked against its own type exactly
 * as a single save is; one that does not fit, or whose name is already taken,
 * is left out and named in the answer with its reason, and the rest are saved —
 * nothing partial is reported as whole. Each preset made is its own audit row,
 * as a single save would be.
 */
itemPresetRoutes.post('/presets/import', async (c) => {
  const { presets } = await parseJsonBody(c, presetLibrarySchema);
  const user = c.get('user');
  const created: ItemPreset[] = [];
  const skipped: { readonly name: string; readonly reason: string }[] = [];
  for (const input of presets) {
    try {
      checkDetails(input.type, input.details);
    } catch (error) {
      skipped.push({ name: input.name, reason: error instanceof Error ? error.message : 'unfit' });
      continue;
    }
    if (
      (await presetNameTaken(c.env.DB, c.get('organizationId'), input.name, null)) ||
      created.some((preset) => preset.name.toLowerCase() === input.name.toLowerCase())
    ) {
      skipped.push({ name: input.name, reason: `A preset called "${input.name}" already exists` });
      continue;
    }
    const preset = await createPreset(c.env.DB, c.get('organizationId'), {
      ...presetShapeOf(input),
      name: input.name,
      saleEnds: input.saleEnds,
      supportEnds: input.supportEnds,
      createdBy: user.id,
      username: user.username,
    });
    await audit(c, 'preset_created', { detail: preset.name });
    created.push(preset);
  }
  return c.json({ created, skipped }, created.length > 0 ? HTTP_STATUS.CREATED : HTTP_STATUS.OK);
});

itemPresetRoutes.post('/presets', async (c) => {
  const { input, id: given } = await parseCreateBody(c, itemPresetInputSchema);
  checkDetails(input.type, input.details);
  // Presets belong to the organization's library, not a node container: a
  // replay is of one of its own, and an id another organization's preset holds
  // is taken, never answered with that preset.
  const replay = await replayedCreate(
    given,
    input,
    async (at) => await getPreset(c.env.DB, c.get('organizationId'), at),
    {},
  );
  if (replay !== null) {
    return c.json({ preset: replay });
  }
  if (given !== null && (await presetIdTaken(c.env.DB, given))) {
    throw conflict('That id already belongs to something else');
  }
  await refuseTakenName(c, input.name, null);
  const user = c.get('user');
  const preset = await createPreset(
    c.env.DB,
    c.get('organizationId'),
    {
      ...presetShapeOf(input),
      name: input.name,
      saleEnds: input.saleEnds,
      supportEnds: input.supportEnds,
      createdBy: user.id,
      username: user.username,
    },
    given ?? undefined,
  );
  await audit(c, 'preset_created', { detail: preset.name });
  return c.json({ preset }, HTTP_STATUS.CREATED);
});

itemPresetRoutes.patch('/presets/:id', async (c) => {
  const id = c.req.param('id');
  const patch = await parseJsonBody(c, itemPresetPatchSchema);
  const existing = await presetOrThrow(c, id);
  assertMayChange(c, existing);
  checkDetails(patch.type ?? existing.type, patch.details ?? existing.details);
  if (patch.name !== undefined) {
    await refuseTakenName(c, patch.name, id);
  }
  const preset = await orStale(
    await updatePreset(c.env.DB, c.get('organizationId'), id, patch, ifMatch(c)),
    async () => await getPreset(c.env.DB, c.get('organizationId'), id),
  );
  await audit(c, 'preset_edited', { detail: preset.name });
  return c.json({ preset });
});

itemPresetRoutes.delete('/presets/:id', async (c) => {
  const preset = await presetOrThrow(c, c.req.param('id'));
  assertFresh(ifMatch(c), preset);
  assertMayChange(c, preset);
  if (!(await deletePreset(c.env.DB, c.get('organizationId'), preset.id))) {
    throw notFound('Preset');
  }
  await audit(c, 'preset_removed', { detail: preset.name });
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});

// The model's product picture. Its bytes live in the photos bucket like the
// report logo's, keyed afresh on every upload so the address the app builds
// (with `pictureUpdatedAt`) can be cached for good, and the key itself never
// leaves the Worker. Whoever may change a preset may change its picture; anyone
// signed in may read it, since it says nothing about a client — it is a picture
// of a product.

/** How long a picture may be cached: for good, since a new upload gets a new address. */
const PICTURE_CACHE_CONTROL = 'private, max-age=31536000, immutable';
/** What the picture is called in a refusal. */
const PICTURE = 'The picture';

itemPresetRoutes.put('/presets/:id/picture', async (c) => {
  const preset = await presetOrThrow(c, c.req.param('id'));
  assertMayChange(c, preset);
  const form = await parseFormBody(c);
  const part = form.get(PHOTO_FORM_FIELDS.file);
  if (!(part instanceof File)) {
    throw invalid('The picture is missing');
  }
  const image = await inspectImage(part, PRESET_PICTURE_MAX_BYTES, 'picture');
  const key = imageKey(c.get('organizationId'), 'presets/picture', image.contentType);
  await c.env.PHOTOS.put(key, image.bytes, { httpMetadata: { contentType: image.contentType } });
  const before = await presetPictureKey(c.env.DB, c.get('organizationId'), preset.id);
  const saved = await setPresetPicture(c.env.DB, c.get('organizationId'), preset.id, key);
  if (saved === null) {
    // The preset went between the check and the write; the bytes just put
    // would be orphaned, so they are taken away rather than left behind.
    await c.env.PHOTOS.delete(key);
    throw notFound('Preset');
  }
  if (before !== null) {
    await c.env.PHOTOS.delete(before);
  }
  await audit(c, 'preset_edited', { detail: `${preset.name} picture` });
  return c.json({ preset: saved });
});

itemPresetRoutes.delete('/presets/:id/picture', async (c) => {
  const preset = await presetOrThrow(c, c.req.param('id'));
  assertMayChange(c, preset);
  const before = await presetPictureKey(c.env.DB, c.get('organizationId'), preset.id);
  if (before === null) {
    throw notFound(PICTURE);
  }
  const saved = await setPresetPicture(c.env.DB, c.get('organizationId'), preset.id, null);
  if (saved === null) {
    throw notFound('Preset');
  }
  await c.env.PHOTOS.delete(before);
  await audit(c, 'preset_edited', { detail: `${preset.name} picture removed` });
  return c.json({ preset: saved });
});

itemPresetRoutes.get('/presets/:id/picture', async (c) => {
  const key = await presetPictureKey(c.env.DB, c.get('organizationId'), c.req.param('id'));
  if (key === null) {
    throw notFound(PICTURE);
  }
  return await serveObject(
    c,
    key,
    imageContentTypeOf(key, PICTURE),
    PICTURE_CACHE_CONTROL,
    PICTURE,
  );
});

/**
 * Save the device in front of you as a preset. Only what a model has is taken —
 * type, make, model, height, details, extras — so the serial, addresses, name,
 * and credentials of this one device stay with it. Its support end stays too:
 * that is this unit's contract, not the vendor's date for the model, which is
 * typed on the preset itself.
 */
itemPresetRoutes.post('/items/:id/preset', async (c) => {
  const { name } = await parseJsonBody(c, presetFromItemSchema);
  const item = await getItem(c.env.DB, c.req.param('id'));
  if (item === null) {
    throw notFound('Device');
  }
  const shape = presetShapeOf(item);
  checkDetails(shape.type, shape.details);
  await refuseTakenName(c, name, null);
  const user = c.get('user');
  const preset = await createPreset(c.env.DB, c.get('organizationId'), {
    ...shape,
    name,
    saleEnds: null,
    supportEnds: null,
    createdBy: user.id,
    username: user.username,
  });
  await audit(c, 'preset_created', { detail: preset.name });
  return c.json({ preset }, HTTP_STATUS.CREATED);
});
