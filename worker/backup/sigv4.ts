// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { bytesToHex, sha256BytesHex } from '../crypto/hex.ts';

// AWS Signature Version 4 over WebCrypto: how every request to a backup
// destination is signed, for AWS S3, Cloudflare R2, and any service that speaks
// the S3 API. No SDK: the algorithm is four HMAC-SHA-256 steps over a canonical
// form of the request, written here from AWS's specification ("Create a signed
// AWS API request") and held to AWS's published examples by
// worker/backup/sigv4.test.ts, and to an independent implementation by the fake
// S3 the Worker tests sign against (test/backups/fake-s3.ts).
//
// The caller hands over the request as it will be sent: the method, the path
// already percent-encoded once (S3 keys are encoded segment by segment and
// never twice), the query as pairs, the headers to sign, and the SHA-256 of
// the payload. `host` and `x-amz-date` are always signed; S3 also wants
// `x-amz-content-sha256`, which the S3 client adds.

const ALGORITHM = 'AWS4-HMAC-SHA256';
const TERMINATOR = 'aws4_request';
const HMAC = { name: 'HMAC', hash: 'SHA-256' } as const;
const encoder = new TextEncoder();
/** '20150830T123600Z' is the first sixteen characters of an ISO timestamp, less its punctuation. */
const AMZ_DATE_PUNCTUATION = /[:-]|\.\d{3}/gu;
const DATE_STAMP_LENGTH = 'YYYYMMDD'.length;
const SEQUENTIAL_SPACES = /\s+/gu;
const HEX_RADIX = 16;

export interface SigningKey {
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
  readonly region: string;
  readonly service: string;
}

export interface SignableRequest {
  readonly method: string;
  /** The URL's host, with its port when it is not the scheme's default. */
  readonly host: string;
  /** The path, percent-encoded once, starting with '/'. */
  readonly path: string;
  /** Query parameters as decoded pairs; a bare flag such as `uploads` is ['uploads', '']. */
  readonly query: readonly (readonly [string, string])[];
  /** Further headers to sign, by name in any case. */
  readonly headers: Readonly<Record<string, string>>;
  /** The SHA-256 of the body as hex (the empty body's digest for none). */
  readonly payloadHash: string;
}

/** RFC 3986 encoding as SigV4 wants it: everything but unreserved characters, upper-case hex. */
export function encodeRfc3986(text: string): string {
  return encodeURIComponent(text).replaceAll(
    /[!'()*]/gu,
    (character) => `%${character.codePointAt(0)?.toString(HEX_RADIX).toUpperCase() ?? ''}`,
  );
}

/** The ISO moment as SigV4's basic format: '20150830T123600Z'. */
export function amzDate(at: Date): string {
  return at.toISOString().replaceAll(AMZ_DATE_PUNCTUATION, '');
}

async function hmac(key: Uint8Array, text: string): Promise<Uint8Array> {
  const imported = await crypto.subtle.importKey('raw', key, HMAC, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign(HMAC, imported, encoder.encode(text)));
}

function canonicalQuery(query: SignableRequest['query']): string {
  return query
    .map(([name, value]) => [encodeRfc3986(name), encodeRfc3986(value)] as const)
    .toSorted(([a, aValue], [b, bValue]) => (a === b ? (aValue < bValue ? -1 : 1) : a < b ? -1 : 1))
    .map(([name, value]) => `${name}=${value}`)
    .join('&');
}

/** The headers as SigV4 reads them: lower-case names, trimmed values with inner runs of space folded, sorted. */
function canonicalHeaders(headers: Readonly<Record<string, string>>): [string, string][] {
  return Object.entries(headers)
    .map(([name, value]): [string, string] => [
      name.toLowerCase(),
      value.trim().replaceAll(SEQUENTIAL_SPACES, ' '),
    ])
    .toSorted(([a], [b]) => (a < b ? -1 : 1));
}

/** The canonical request, exported for the tests that hold it to AWS's examples. */
export function canonicalRequest(request: SignableRequest, date: string): string {
  const headers = canonicalHeaders({
    ...request.headers,
    host: request.host,
    'x-amz-date': date,
  });
  return [
    request.method,
    request.path,
    canonicalQuery(request.query),
    headers.map(([name, value]) => `${name}:${value}\n`).join(''),
    headers.map(([name]) => name).join(';'),
    request.payloadHash,
  ].join('\n');
}

/** The key that signs one day's requests to one service in one region. */
async function signingKey(key: SigningKey, dateStamp: string): Promise<Uint8Array> {
  const day = await hmac(encoder.encode(`AWS4${key.secretAccessKey}`), dateStamp);
  const region = await hmac(day, key.region);
  const service = await hmac(region, key.service);
  return await hmac(service, TERMINATOR);
}

export interface SignedHeaders {
  readonly authorization: string;
  readonly 'x-amz-date': string;
}

/**
 * Sign `request` at `at`: the Authorization and X-Amz-Date headers to send
 * beside the ones it lists (whose values must be sent exactly as signed).
 */
export async function signRequest(
  request: SignableRequest,
  key: SigningKey,
  at: Date,
): Promise<SignedHeaders> {
  const date = amzDate(at);
  const dateStamp = date.slice(0, DATE_STAMP_LENGTH);
  const scope = `${dateStamp}/${key.region}/${key.service}/${TERMINATOR}`;
  const canonical = canonicalRequest(request, date);
  const stringToSign = [
    ALGORITHM,
    date,
    scope,
    await sha256BytesHex(encoder.encode(canonical)),
  ].join('\n');
  const signature = bytesToHex(await hmac(await signingKey(key, dateStamp), stringToSign));
  const signed = canonicalHeaders({ ...request.headers, host: request.host, 'x-amz-date': date })
    .map(([name]) => name)
    .join(';');
  return {
    authorization: `${ALGORITHM} Credential=${key.accessKeyId}/${scope}, SignedHeaders=${signed}, Signature=${signature}`,
    'x-amz-date': date,
  };
}
