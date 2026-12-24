// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useQuery } from '@tanstack/react-query';
import { IMAGE_CONTENT_TYPE_PREFIX } from '../../shared/constants.ts';
import { presetLibraryParts } from '../../shared/preset-library.ts';
import {
  itemPresetEnvelopeSchema,
  type ItemPresetInput,
  itemPresetListSchema,
  type ItemPreset,
  modelKey,
  type PresetImportResult,
  presetImportResultSchema,
  type PresetLibrary,
} from '../../shared/schemas/item-preset.ts';
import { PHOTO_FORM_FIELDS } from '../../shared/schemas/photo.ts';
import { useInvalidatingMutation } from './hooks.ts';
import { apiRequest, describeApiFailure, NO_CONTENT } from './http.ts';
import type { TemplateLayout } from '../../shared/schemas/template-layout.ts';

// Device model presets: one list everyone shares, so there is a single
// query key and every write refetches everything the way the node hooks
// do. The item form reads the list through `usePresetOptions`, which is
// the same query — asking for it on four pages costs one request.

const presetKeys = { list: ['presets'] as const };

export function usePresets() {
  return useQuery({
    queryKey: presetKeys.list,
    queryFn: async ({ signal }) =>
      await apiRequest('/api/presets', itemPresetListSchema, { signal }),
  });
}

/** The saved presets, or none while they load: what the item form's picker offers. */
export function usePresetOptions(): readonly ItemPreset[] {
  return usePresets().data?.presets ?? [];
}

export function useCreatePreset() {
  return useInvalidatingMutation(
    async (input: ItemPresetInput) =>
      await apiRequest('/api/presets', itemPresetEnvelopeSchema, { method: 'POST', body: input }),
    { done: 'Preset saved' },
  );
}

/** An edit sends the whole input as the patch; the Worker checks the details against the type. */
export function useUpdatePreset(id: string) {
  return useInvalidatingMutation(
    async (input: ItemPresetInput) =>
      await apiRequest(`/api/presets/${id}`, itemPresetEnvelopeSchema, {
        method: 'PATCH',
        body: input,
      }),
    { done: 'Preset saved' },
  );
}

/**
 * Save just a preset's face layout, leaving its other fields alone; `null`
 * clears the layout so the preset stops being a template.
 */
export function useUpdatePresetLayout(id: string) {
  return useInvalidatingMutation(
    async (layout: TemplateLayout | null) =>
      await apiRequest(`/api/presets/${id}`, itemPresetEnvelopeSchema, {
        method: 'PATCH',
        body: { layout },
      }),
    { done: 'Template layout saved' },
  );
}

export function useDeletePreset() {
  return useInvalidatingMutation(
    async (id: string) => {
      await apiRequest(`/api/presets/${id}`, NO_CONTENT, { method: 'DELETE' });
    },
    // The confirm shows the refusal itself.
    { done: 'Preset removed' },
  );
}

// The model's product picture. It is drawn inside the map's own SVG as well as
// in the page's lists, and that SVG is downloaded as a file and painted onto a
// canvas for the PNG — neither of which can fetch a URL — so the pictures are
// read once as data URIs and used everywhere. The reply is immutable at its
// address, so the read never goes stale while the address holds, and a preset
// whose picture is replaced gets a new address.

/** Where a preset's picture bytes are served from; `pictureUpdatedAt` makes the address unique. */
export function presetPicturePath(preset: Pick<ItemPreset, 'id' | 'pictureUpdatedAt'>): string {
  return `/api/presets/${preset.id}/picture?v=${encodeURIComponent(preset.pictureUpdatedAt ?? '')}`;
}

const NO_PICTURES: ReadonlyMap<string, string> = new Map<string, string>();

/**
 * One picture's bytes as a data URI; refused rather than guessed at when the
 * read fails or the reply is not an image, so nothing but a picture is ever
 * drawn into the map as one.
 */
async function pictureDataUri(path: string, signal: AbortSignal | undefined): Promise<string> {
  const response = await fetch(path, {
    credentials: 'same-origin',
    ...(signal === undefined ? {} : { signal }),
  });
  if (!response.ok) {
    throw new Error(`The product picture could not be read (${String(response.status)})`);
  }
  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.startsWith(IMAGE_CONTENT_TYPE_PREFIX)) {
    throw new Error(`The product picture came back as ${contentType || 'nothing'}`);
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCodePoint(byte);
  }
  return `data:${contentType};base64,${btoa(binary)}`;
}

/**
 * Every model's product picture, by the make-and-model key a device is matched
 * on. Empty while they load, and empty when no preset carries one — which is
 * what a device with no preset picture is drawn from: its line icon.
 */
export function usePresetPictures(): ReadonlyMap<string, string> {
  const withPicture = usePresetOptions().filter(
    (preset) => preset.pictureUpdatedAt !== null && modelKey(preset) !== '',
  );
  const addresses = withPicture.map((preset) => ({
    key: modelKey(preset),
    path: presetPicturePath(preset),
  }));
  const query = useQuery({
    // Keyed by every address drawn: a replaced picture is a new address, so
    // the read is repeated exactly when the bytes have changed.
    queryKey: ['preset-pictures', addresses.map((entry) => entry.path).toSorted()],
    enabled: addresses.length > 0,
    staleTime: Number.POSITIVE_INFINITY,
    queryFn: async ({ signal }) =>
      new Map(
        await Promise.all(
          addresses.map(
            async (entry) => [entry.key, await pictureDataUri(entry.path, signal)] as const,
          ),
        ),
      ),
  });
  return query.data ?? NO_PICTURES;
}

/** Upload the model's product picture; the Worker checks it really is an image. */
export function useSavePresetPicture(id: string) {
  return useInvalidatingMutation(
    async (file: File) => {
      const form = new FormData();
      form.append(PHOTO_FORM_FIELDS.file, file);
      return await apiRequest(`/api/presets/${id}/picture`, itemPresetEnvelopeSchema, {
        method: 'PUT',
        form,
      });
    },
    { done: 'Picture saved' },
  );
}

export function useRemovePresetPicture(id: string) {
  return useInvalidatingMutation(
    async () =>
      await apiRequest(`/api/presets/${id}/picture`, itemPresetEnvelopeSchema, {
        method: 'DELETE',
      }),
    { done: 'Picture removed' },
  );
}

/** The library file's download address; a plain link, so the browser saves it. */
export const PRESET_LIBRARY_PATH = '/api/presets/library.json';

/**
 * Bring a library file in. The sheet reports what was made and what was left
 * out from the answer, so no fixed toast is right here.
 */
/**
 * What importing a library came to: every part's presets made and left out,
 * and — when a part after the first was refused or never answered — how many
 * presets were never sent and why. The presets already made stay made.
 */
export interface LibraryImport extends PresetImportResult {
  readonly stopped: { readonly unsent: number; readonly reason: string } | null;
}

/**
 * Import a library a part at a time: the Worker takes at most PRESET_IMPORT_MAX
 * presets a request, and a downloaded library may hold more. The parts go in
 * order, one after another. A refused first part is the import refused, as a
 * single request was; a later one stops there and says what was not sent, since
 * sending the file again is safe — a preset whose name is already taken is
 * skipped by name.
 */
export function useImportPresets() {
  return useInvalidatingMutation(
    async (library: PresetLibrary): Promise<LibraryImport> => {
      const created: PresetImportResult['created'] = [];
      const skipped: PresetImportResult['skipped'] = [];
      const parts = presetLibraryParts(library);
      for (const [index, part] of parts.entries()) {
        try {
          const result = await apiRequest('/api/presets/import', presetImportResultSchema, {
            method: 'POST',
            body: part,
          });
          created.push(...result.created);
          skipped.push(...result.skipped);
        } catch (error) {
          if (index === 0) {
            throw error;
          }
          const unsent = parts.slice(index).reduce((sum, rest) => sum + rest.presets.length, 0);
          return { created, skipped, stopped: { unsent, reason: describeApiFailure(error) } };
        }
      }
      return { created, skipped, stopped: null };
    },
    { done: null },
  );
}

/**
 * Save the device on screen as a preset. Only its model facts travel; the
 * Worker reads them off the item, so nothing that names this one device
 * can be sent by mistake.
 */
export function useSavePresetFromItem(itemId: string) {
  return useInvalidatingMutation(
    async (input: { readonly name: string }) =>
      await apiRequest(`/api/items/${itemId}/preset`, itemPresetEnvelopeSchema, {
        method: 'POST',
        body: input,
      }),
    { done: 'Preset saved' },
  );
}
