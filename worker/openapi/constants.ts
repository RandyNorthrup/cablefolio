// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

// The API reference: the fixed words and media types the OpenAPI document is
// built from. Only the Worker needs them; the SPA reads the finished document
// and takes its title and version from there.

/** The OpenAPI release the document is written against. */
export const OPENAPI_VERSION = '3.1.0';

/** The JSON Schema dialect every schema in the document is written in. */
export const JSON_SCHEMA_DIALECT = 'https://json-schema.org/draft/2020-12/schema';

/** The document is titled "<the deployment's name> API". */
export const DOCUMENT_TITLE_SUFFIX = 'API';

/** The error body every refusal answers with (worker/http/errors.ts `ErrorBody`). */
export const ERROR_COMPONENT = 'Error';

/** The two ways to be signed in, as the document's security schemes name them. */
export const SECURITY_SCHEME = { bearer: 'bearerToken', session: 'sessionCookie' } as const;

/**
 * What a component name may contain (OpenAPI 3.1 §4.8.7.1). A name outside
 * it is a mistake in the route registry, refused when the document is built.
 */
export const COMPONENT_NAME_PATTERN = /^[A-Za-z0-9._-]+$/u;

/**
 * The prefix a schema that refers to itself is filed under when it was not
 * given a name of its own: Zod collects such schemas apart, and the
 * document gives each one a component so its `$ref` resolves.
 */
export const SHARED_DEFINITION_PREFIX = 'Shared_';

/** The key Zod files self-referring definitions under in a registry conversion. */
export const ZOD_SHARED_KEY = '__shared';

/** The media types a route answers or accepts besides JSON. */
export const MEDIA_TYPE = {
  json: 'application/json',
  form: 'multipart/form-data',
  csv: 'text/csv',
  html: 'text/html',
  pdf: 'application/pdf',
  zip: 'application/zip',
  image: 'image/*',
  binary: 'application/octet-stream',
} as const;
