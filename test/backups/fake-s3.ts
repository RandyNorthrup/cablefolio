// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { HTTP_STATUS } from '../../shared/constants.ts';

// A stand-in for an S3-compatible bucket service, wired as the test Worker's
// outbound service (test/fake-outbound.ts), so backups run end to end without
// the network. It runs in Node, outside workerd, and checks every request the
// way S3 does before it does anything:
//
//   - the SigV4 signature, recomputed here from the request as it arrived by
//     an implementation written apart from worker/backup/sigv4.ts (sharing
//     only WebCrypto's HMAC and SHA-256), so the two agreeing means the Worker
//     signs the way AWS specifies (the signer is also held to AWS's own
//     published examples);
//   - x-amz-content-sha256 against the body it was sent with;
//   - a multipart upload's parts: in order, ETags as handed out, and every
//     part but the last at least 5 MiB, as S3 refuses otherwise.
//
// Buckets are kept per name, so each test uses its own. A bucket's name picks
// a failure:
//   deny-…      every request answers 403 AccessDenied
//   failpart-…  part 1 of an upload answers 500 InternalError
//   nodelete-…  deleting an object answers 403 AccessDenied (retention's note)
//   nomanifest-…  storing a manifest answers 500 InternalError
//   stall-…     takes the request and answers nothing for STALL_MS
// A test reads the store back through control paths on the same host (its own
// fetch goes through the outbound service too):
//   GET /_s3/objects?bucket=…           the objects, as [{ key, bytes, contentType }]
//   GET /_s3/object?bucket=…&key=…      one object's bytes
//   GET /_s3/uploads?bucket=…           how many uploads are still open
//   GET /_s3/requests?bucket=…          every request, as [{ method, key, query }]

export const S3_HOST = 's3.backup.example.test';
export const S3_ORIGIN = `https://${S3_HOST}`;
export const S3_ACCESS_KEY = 'FAKEACCESSKEY0001';
export const S3_SECRET = 'fake/Secret+Key=for-tests-only';
const MIN_PART_BYTES = 5 * 1024 * 1024;
const CONTROL = '/_s3/';
/** Far past the patience a test gives the Worker, and short enough to end with the test. */
const STALL_MS = 3000;

interface StoredObject {
  readonly bytes: Uint8Array;
  readonly contentType: string;
}

interface OpenUpload {
  readonly bucket: string;
  readonly key: string;
  readonly contentType: string;
  readonly parts: Map<number, { bytes: Uint8Array; etag: string }>;
}

interface LoggedRequest {
  readonly method: string;
  readonly key: string;
  readonly query: string;
}

const buckets = new Map<string, Map<string, StoredObject>>();
const uploads = new Map<string, OpenUpload>();
const requests = new Map<string, LoggedRequest[]>();
let uploadSequence = 0;

function bucketStore(name: string): Map<string, StoredObject> {
  let store = buckets.get(name);
  if (store === undefined) {
    store = new Map();
    buckets.set(name, store);
  }
  return store;
}

function xmlError(status: number, code: string, message: string): Response {
  return new Response(
    `<?xml version="1.0" encoding="UTF-8"?><Error><Code>${code}</Code><Message>${message}</Message></Error>`,
    { status, headers: { 'Content-Type': 'application/xml' } },
  );
}

function rfc3986(text: string): string {
  return encodeURIComponent(text).replaceAll(
    /[!'()*]/gu,
    (character) => `%${character.codePointAt(0)?.toString(16).toUpperCase() ?? ''}`,
  );
}

const encoder = new TextEncoder();

async function hmac(key: Uint8Array | string, text: string): Promise<Uint8Array> {
  const raw = typeof key === 'string' ? encoder.encode(key) : key;
  const imported = await crypto.subtle.importKey(
    'raw',
    raw,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  return new Uint8Array(await crypto.subtle.sign('HMAC', imported, encoder.encode(text)));
}

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function sha256(bytes: Uint8Array): Promise<string> {
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));
}

/** Recompute the request's SigV4 signature from what arrived; a refusal, or null when it holds. */
async function checkSignature(
  request: Request,
  url: URL,
  bodyHash: string,
): Promise<Response | null> {
  const authorization = request.headers.get('authorization') ?? '';
  const match =
    /^AWS4-HMAC-SHA256 Credential=(?<key>[^/]+)\/(?<day>\d{8})\/(?<region>[^/]+)\/s3\/aws4_request, SignedHeaders=(?<signed>[a-z0-9;-]+), Signature=(?<signature>[0-9a-f]{64})$/u.exec(
      authorization,
    );
  if (match?.groups === undefined) {
    return xmlError(HTTP_STATUS.FORBIDDEN, 'AccessDenied', 'No SigV4 Authorization header');
  }
  const { key, day, region, signed, signature } = match.groups;
  if (key !== S3_ACCESS_KEY) {
    return xmlError(HTTP_STATUS.FORBIDDEN, 'InvalidAccessKeyId', 'The access key does not exist');
  }
  const date = request.headers.get('x-amz-date') ?? '';
  if (!date.startsWith(day ?? '')) {
    return xmlError(HTTP_STATUS.FORBIDDEN, 'AccessDenied', 'The date does not match the scope');
  }
  const signedNames = (signed ?? '').split(';');
  if (!signedNames.includes('host') || !signedNames.includes('x-amz-content-sha256')) {
    return xmlError(
      HTTP_STATUS.FORBIDDEN,
      'AccessDenied',
      'host and x-amz-content-sha256 must be signed',
    );
  }
  const headerLines = signedNames
    .map((name) => {
      const value = name === 'host' ? url.host : (request.headers.get(name) ?? '');
      return `${name}:${value.trim().replaceAll(/\s+/gu, ' ')}\n`;
    })
    .join('');
  const query = url.search
    .slice(1)
    .split('&')
    .filter((pair) => pair !== '')
    .map((pair) => {
      const [name = '', value = ''] = pair.split('=');
      return [rfc3986(decodeURIComponent(name)), rfc3986(decodeURIComponent(value))] as const;
    })
    .toSorted(([a, av], [b, bv]) => (a === b ? av.localeCompare(bv) : a < b ? -1 : 1))
    .map(([name, value]) => `${name}=${value}`)
    .join('&');
  const canonical = [request.method, url.pathname, query, headerLines, signed, bodyHash].join('\n');
  const scope = `${day ?? ''}/${region ?? ''}/s3/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', date, scope, await sha256(encoder.encode(canonical))].join(
    '\n',
  );
  const signingKey = await hmac(
    await hmac(await hmac(await hmac(`AWS4${S3_SECRET}`, day ?? ''), region ?? ''), 's3'),
    'aws4_request',
  );
  const expected = hex(await hmac(signingKey, toSign));
  if (expected !== signature) {
    return xmlError(
      HTTP_STATUS.FORBIDDEN,
      'SignatureDoesNotMatch',
      'The request signature we calculated does not match the signature you provided',
    );
  }
  return null;
}

function control(url: URL): Response {
  const bucket = url.searchParams.get('bucket') ?? '';
  const store = bucketStore(bucket);
  switch (url.pathname.slice(CONTROL.length)) {
    case 'objects': {
      return Response.json(
        [...store.entries()].map(([key, object]) => ({
          key,
          bytes: object.bytes.length,
          contentType: object.contentType,
        })),
      );
    }
    case 'object': {
      const object = store.get(url.searchParams.get('key') ?? '');
      return object === undefined
        ? new Response('none', { status: HTTP_STATUS.NOT_FOUND })
        : new Response(object.bytes);
    }
    case 'uploads': {
      return Response.json(
        [...uploads.values()].filter((upload) => upload.bucket === bucket).length,
      );
    }
    case 'requests': {
      return Response.json(requests.get(bucket) ?? []);
    }
    default: {
      return new Response('no such control', { status: HTTP_STATUS.NOT_FOUND });
    }
  }
}

/** An ETag: opaque to the client, which must hand it back as given. */
async function etagOf(bytes: Uint8Array): Promise<string> {
  const digest = await sha256(bytes);
  return `"${digest.slice(0, 32)}"`;
}

/** Join an upload's parts as CompleteMultipartUpload names them, or refuse as S3 would. */
function complete(upload: OpenUpload, xml: string): Response | StoredObject {
  const named = [
    ...xml.matchAll(/<Part><PartNumber>(\d+)<\/PartNumber><ETag>([^<]+)<\/ETag><\/Part>/gu),
  ];
  if (named.length === 0) {
    return xmlError(HTTP_STATUS.BAD_REQUEST, 'MalformedXML', 'No parts named');
  }
  const pieces: Uint8Array[] = [];
  for (const [index, entry] of named.entries()) {
    const number = Number(entry[1]);
    const part = upload.parts.get(number);
    const etag = (entry[2] ?? '').replaceAll('&quot;', '"');
    if (number !== index + 1 || part?.etag !== etag) {
      return xmlError(
        HTTP_STATUS.BAD_REQUEST,
        'InvalidPart',
        `Part ${String(number)} is not as uploaded`,
      );
    }
    if (index < named.length - 1 && part.bytes.length < MIN_PART_BYTES) {
      return xmlError(
        HTTP_STATUS.BAD_REQUEST,
        'EntityTooSmall',
        'A part but the last is under 5 MiB',
      );
    }
    pieces.push(part.bytes);
  }
  const total = pieces.reduce((sum, piece) => sum + piece.length, 0);
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const piece of pieces) {
    bytes.set(piece, offset);
    offset += piece.length;
  }
  return { bytes, contentType: upload.contentType };
}

export async function fakeS3(request: Request): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname.startsWith(CONTROL)) {
    return control(url);
  }
  const [, bucketSegment = '', ...keySegments] = url.pathname.split('/');
  const bucket = decodeURIComponent(bucketSegment);
  const key = keySegments.map((segment) => decodeURIComponent(segment)).join('/');
  const body = new Uint8Array(await request.arrayBuffer());
  const bodyHash = await sha256(body);
  const log = requests.get(bucket) ?? [];
  log.push({ method: request.method, key, query: url.search });
  requests.set(bucket, log);
  const refused = await checkSignature(
    request,
    url,
    request.headers.get('x-amz-content-sha256') ?? '',
  );
  if (refused !== null) {
    return refused;
  }
  if (request.headers.get('x-amz-content-sha256') !== bodyHash) {
    return xmlError(
      HTTP_STATUS.BAD_REQUEST,
      'XAmzContentSHA256Mismatch',
      'The body does not match its digest',
    );
  }
  if (bucket.startsWith('stall-')) {
    await new Promise((resolve) => {
      setTimeout(resolve, STALL_MS);
    });
  }
  if (bucket.startsWith('deny-')) {
    return xmlError(HTTP_STATUS.FORBIDDEN, 'AccessDenied', 'Access Denied');
  }
  if (
    bucket.startsWith('nomanifest-') &&
    request.method === 'PUT' &&
    key.endsWith('.manifest.json')
  ) {
    return xmlError(HTTP_STATUS.INTERNAL_SERVER_ERROR, 'InternalError', 'We hit an error');
  }
  const store = bucketStore(bucket);
  const params = url.searchParams;
  const uploadId = params.get('uploadId');
  const contentType = request.headers.get('content-type') ?? 'binary/octet-stream';
  if (request.method === 'POST' && params.has('uploads')) {
    uploadSequence += 1;
    const id = `upload-${String(uploadSequence)}`;
    uploads.set(id, { bucket, key, contentType, parts: new Map() });
    return new Response(
      `<?xml version="1.0" encoding="UTF-8"?><InitiateMultipartUploadResult><Bucket>${bucket}</Bucket><Key>${key}</Key><UploadId>${id}</UploadId></InitiateMultipartUploadResult>`,
      { status: HTTP_STATUS.OK },
    );
  }
  if (uploadId !== null) {
    const upload = uploads.get(uploadId);
    if (upload?.bucket !== bucket || upload.key !== key) {
      return xmlError(HTTP_STATUS.NOT_FOUND, 'NoSuchUpload', 'The upload does not exist');
    }
    if (request.method === 'PUT') {
      const number = Number(params.get('partNumber'));
      if (bucket.startsWith('failpart-')) {
        return xmlError(
          HTTP_STATUS.INTERNAL_SERVER_ERROR,
          'InternalError',
          'We encountered an internal error',
        );
      }
      const etag = await etagOf(body);
      upload.parts.set(number, { bytes: body, etag });
      return new Response(null, { status: HTTP_STATUS.OK, headers: { ETag: etag } });
    }
    if (request.method === 'POST') {
      const joined = complete(upload, new TextDecoder().decode(body));
      if (joined instanceof Response) {
        return joined;
      }
      store.set(key, joined);
      uploads.delete(uploadId);
      return new Response('<CompleteMultipartUploadResult></CompleteMultipartUploadResult>', {
        status: HTTP_STATUS.OK,
      });
    }
    uploads.delete(uploadId);
    return new Response(null, { status: HTTP_STATUS.NO_CONTENT });
  }
  if (request.method === 'PUT') {
    store.set(key, { bytes: body, contentType });
    return new Response(null, { status: HTTP_STATUS.OK, headers: { ETag: await etagOf(body) } });
  }
  if (request.method === 'DELETE') {
    if (bucket.startsWith('nodelete-')) {
      return xmlError(HTTP_STATUS.FORBIDDEN, 'AccessDenied', 'Delete is not allowed');
    }
    store.delete(key);
    return new Response(null, { status: HTTP_STATUS.NO_CONTENT });
  }
  return xmlError(HTTP_STATUS.BAD_REQUEST, 'MethodNotAllowed', 'Not supported here');
}
