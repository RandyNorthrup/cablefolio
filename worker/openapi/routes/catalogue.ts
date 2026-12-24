// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  BYTES_PER_KIBIBYTE,
  PHOTO_CONTENT_TYPES,
  PRESET_IMPORT_MAX,
  PRESET_PICTURE_MAX_BYTES,
} from '../../../shared/constants.ts';
import {
  customTypeEnvelopeSchema,
  customTypeInputSchema,
  customTypeListSchema,
  customTypePatchSchema,
} from '../../../shared/schemas/custom-type.ts';
import {
  itemPresetEnvelopeSchema,
  itemPresetInputSchema,
  itemPresetListSchema,
  itemPresetPatchSchema,
  presetFromItemSchema,
  presetImportResultSchema,
  presetLibrarySchema,
} from '../../../shared/schemas/item-preset.ts';
import { PHOTO_FORM_FIELDS } from '../../../shared/schemas/photo.ts';
import { itemEnvelopeSchema } from '../../../shared/schemas/responses.ts';
import {
  stockListSchema,
  stockMoveSchema,
  stockPlaceEnvelopeSchema,
  stockPlaceInputSchema,
  stockPlacePatchSchema,
} from '../../../shared/schemas/stock-place.ts';
import { tOpenApi } from '../i18n.ts';
import {
  createBody,
  created,
  file,
  fileField,
  formBody,
  json,
  jsonBody,
  noContent,
  type RouteDocs,
} from '../route-doc.ts';

// worker/routes/stock.ts, custom-types.ts, and item-presets.ts, all mounted at /api.

/** The largest product picture a preset takes, as the README says it. */
const PICTURE_LIMIT = `${String(PRESET_PICTURE_MAX_BYTES / BYTES_PER_KIBIBYTE)} KB`;

export const catalogueDocs: RouteDocs = {
  'GET /api/stock-places': {
    tag: 'Stock and catalog',
    summary: tOpenApi('openapi.catalogue.list_the_stock_places_and_the'),
    description: tOpenApi('openapi.catalogue.the_account_s_stock_places_warehouses'),
    reply: json('StockList', stockListSchema),
  },
  'POST /api/stock-places': {
    tag: 'Stock and catalog',
    summary: tOpenApi('openapi.catalogue.add_a_stock_place'),
    description: tOpenApi('openapi.catalogue.admin_or_owner_only_refused_to'),
    body: createBody(stockPlaceInputSchema),
    reply: created('StockPlaceEnvelope', stockPlaceEnvelopeSchema),
  },
  'PATCH /api/stock-places/:id': {
    tag: 'Stock and catalog',
    summary: tOpenApi('openapi.catalogue.edit_a_stock_place'),
    description: tOpenApi('openapi.catalogue.admin_or_owner_only_refused_to'),
    body: jsonBody(stockPlacePatchSchema),
    reply: json('StockPlaceEnvelope', stockPlaceEnvelopeSchema),
  },
  'DELETE /api/stock-places/:id': {
    tag: 'Stock and catalog',
    summary: tOpenApi('openapi.catalogue.remove_a_stock_place'),
    description: tOpenApi('openapi.catalogue.admin_or_owner_only_refused_to_2'),
    reply: noContent(),
  },
  'POST /api/items/:id/stock': {
    tag: 'Stock and catalog',
    summary: tOpenApi('openapi.catalogue.put_a_device_in_a_stock'),
    description: tOpenApi('openapi.catalogue.a_stockplaceid_of_null_takes_the'),
    body: jsonBody(stockMoveSchema),
    reply: json('ItemEnvelope', itemEnvelopeSchema),
  },
  'GET /api/custom-types': {
    tag: 'Stock and catalog',
    summary: tOpenApi('openapi.catalogue.list_the_custom_asset_types'),
    description: tOpenApi('openapi.catalogue.the_account_s_custom_asset_layouts'),
    reply: json('CustomTypeList', customTypeListSchema),
  },
  'POST /api/custom-types': {
    tag: 'Stock and catalog',
    summary: tOpenApi('openapi.catalogue.add_a_custom_asset_type'),
    description: tOpenApi('openapi.catalogue.admin_or_owner_only_a_name'),
    body: createBody(customTypeInputSchema),
    reply: created('CustomTypeEnvelope', customTypeEnvelopeSchema),
  },
  'PATCH /api/custom-types/:id': {
    tag: 'Stock and catalog',
    summary: tOpenApi('openapi.catalogue.edit_a_custom_asset_type'),
    description: tOpenApi('openapi.catalogue.admin_or_owner_only_rename_it'),
    body: jsonBody(customTypePatchSchema),
    reply: json('CustomTypeEnvelope', customTypeEnvelopeSchema),
  },
  'GET /api/presets': {
    tag: 'Stock and catalog',
    summary: tOpenApi('openapi.catalogue.list_the_device_presets'),
    description: tOpenApi('openapi.catalogue.every_device_model_preset_by_name'),
    reply: json('ItemPresetList', itemPresetListSchema),
  },
  'GET /api/presets/library.json': {
    tag: 'Stock and catalog',
    summary: tOpenApi('openapi.catalogue.download_the_presets_as_a_library'),
    description: `Every preset as the inputs it was saved from, so another install imports it unchanged; nothing that names an account travels. Answered as an attachment named \`<app>-presets.json\`, \`<app>\` being the deployment’s name in lower case with dashes.`,
    reply: json('PresetLibrary', presetLibrarySchema),
  },
  'POST /api/presets/import': {
    tag: 'Stock and catalog',
    summary: tOpenApi('openapi.catalogue.import_a_preset_library_file'),
    description: `At most ${String(PRESET_IMPORT_MAX)} presets a request; send a larger library (the download writes every preset) in parts of that size, in order — a name already taken is skipped, so a part sent twice makes nothing twice. Each is checked against its own device type exactly as a single save is; one that does not fit, or whose name is already taken, is left out and named in \`skipped\` with its reason, and the rest are saved. Each preset made is its own audit log row.`,
    body: jsonBody(presetLibrarySchema),
    reply: created('PresetImportResult', presetImportResultSchema, 'At least one preset was saved'),
    also: [
      json(
        'PresetImportResult',
        presetImportResultSchema,
        'Nothing was saved; every entry is named in `skipped`',
      ),
    ],
  },
  'POST /api/presets': {
    tag: 'Stock and catalog',
    summary: tOpenApi('openapi.catalogue.save_a_device_preset'),
    description: tOpenApi('openapi.catalogue.anyone_signed_in_may_save_one'),
    body: createBody(itemPresetInputSchema),
    reply: created('ItemPresetEnvelope', itemPresetEnvelopeSchema),
  },
  'PATCH /api/presets/:id': {
    tag: 'Stock and catalog',
    summary: tOpenApi('openapi.catalogue.edit_a_device_preset'),
    description: tOpenApi('openapi.catalogue.whoever_saved_it_or_an_admin'),
    body: jsonBody(itemPresetPatchSchema),
    reply: json('ItemPresetEnvelope', itemPresetEnvelopeSchema),
  },
  'DELETE /api/presets/:id': {
    tag: 'Stock and catalog',
    summary: tOpenApi('openapi.catalogue.remove_a_device_preset'),
    description: tOpenApi('openapi.catalogue.whoever_saved_it_or_an_admin_2'),
    reply: noContent(),
  },
  'PUT /api/presets/:id/picture': {
    tag: 'Stock and catalog',
    summary: tOpenApi('openapi.catalogue.upload_a_preset_s_product_picture'),
    description: `Whoever may change the preset. The file must really be a JPEG, PNG, or WebP image of at most ${PICTURE_LIMIT}; it replaces any picture the preset had.`,
    body: formBody({
      [PHOTO_FORM_FIELDS.file]: fileField(
        `The picture: a JPEG, PNG, or WebP image of at most ${PICTURE_LIMIT}`,
      ),
    }),
    reply: json('ItemPresetEnvelope', itemPresetEnvelopeSchema),
  },
  'DELETE /api/presets/:id/picture': {
    tag: 'Stock and catalog',
    summary: tOpenApi('openapi.catalogue.remove_a_preset_s_product_picture'),
    description: tOpenApi('openapi.catalogue.whoever_may_change_the_preset_404'),
    reply: json('ItemPresetEnvelope', itemPresetEnvelopeSchema),
  },
  'GET /api/presets/:id/picture': {
    tag: 'Stock and catalog',
    summary: tOpenApi('openapi.catalogue.get_a_preset_s_product_picture'),
    description: tOpenApi('openapi.catalogue.open_to_any_account_cached_for'),
    reply: file([...PHOTO_CONTENT_TYPES], 'The picture’s bytes'),
  },
  'POST /api/items/:id/preset': {
    tag: 'Stock and catalog',
    summary: tOpenApi('openapi.catalogue.save_a_device_as_a_preset'),
    description: tOpenApi('openapi.catalogue.takes_only_what_a_model_has'),
    body: jsonBody(presetFromItemSchema),
    reply: created('ItemPresetEnvelope', itemPresetEnvelopeSchema),
  },
};
