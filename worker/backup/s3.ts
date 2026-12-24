// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  BACKUP_REPLY_MAX_BYTES,
  BACKUP_REQUEST_TIMEOUT_MS,
  HTTP_STATUS,
  MILLISECONDS_PER_SECOND,
} from '../../shared/constants.ts';
import { sha256BytesHex } from '../crypto/hex.ts';
import { encodeRfc3986, signRequest, type SigningKey } from './sigv4.ts';

// The few S3 calls a backup makes, each signed with SigV4
// (worker/backup/sigv4.ts) and sent with the platform's fetch: put and delete
// an object, and the four steps of a multipart upload. Requests are path-style
// — the bucket is the first segment of the path after the endpoint — which AWS
// S3, Cloudflare R2, and the other S3-compatible services all accept, and which
// needs no DNS name per bucket.
//
// Every payload is signed with its real SHA-256 (never UNSIGNED-PAYLOAD), so
// the service itself checks each part arrived intact. A refusal is an S3Error
// carrying the status, S3's error code, and its message, read from the XML
// body; CompleteMultipartUpload can answer 200 with an error in its body,
// which is treated the same way. Nothing here retries: the caller records the
// failure and the next night tries again. The endpoint is a manager's to type,
// so nothing it answers is trusted: a request has BACKUP_REQUEST_TIMEOUT_MS, a
// redirect is a refusal rather than a second address nobody checked, and at
// most BACKUP_REPLY_MAX_BYTES of a body are read.

export interface S3Target {
  /** 'https://<account>.r2.cloudflarestorage.com', 'https://s3.us-east-1.amazonaws.com': the origin only. */
  readonly endpoint: string;
  readonly region: string;
  readonly bucket: string;
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
}

/** How a request leaves: the platform's fetch, or a stand-in under test. */
export type Fetcher = (request: Request) => Promise<Response>;

export interface UploadedPart {
  readonly partNumber: number;
  readonly etag: string;
}

const XML_CODE = /<Code>(?<code>[^<]*)<\/Code>/u;
const XML_MESSAGE = /<Message>(?<message>[^<]*)<\/Message>/u;
const XML_UPLOAD_ID = /<UploadId>(?<id>[^<]+)<\/UploadId>/u;
const XML_ERROR = '<Error>';
const XML_SPECIAL = /[<>&'"]/gu;
const XML_ENTITIES: Readonly<Record<string, string>> = {
  '<': '&lt;',
  '>': '&gt;',
  '&': '&amp;',
  "'": '&apos;',
  '"': '&quot;',
};
/** How much of an unexpected body a message quotes. */
const QUOTED_BODY_LENGTH = 200;
const encoder = new TextEncoder();
const EMPTY = new Uint8Array();

/** A refusal from the bucket: the status, S3's code ('AccessDenied'), and its message. */
export class S3Error extends Error {
  override readonly name = 'S3Error';
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function xmlEscape(text: string): string {
  return text.replaceAll(XML_SPECIAL, (character) => XML_ENTITIES[character] ?? character);
}

/** An S3 error body as an S3Error, or the start of whatever came back when it is not one. */
function errorFrom(status: number, body: string): S3Error {
  const code = XML_CODE.exec(body)?.groups?.['code'] ?? '';
  const message = XML_MESSAGE.exec(body)?.groups?.['message'] ?? '';
  if (code === '') {
    if (status >= HTTP_STATUS.MULTIPLE_CHOICES && status < HTTP_STATUS.BAD_REQUEST) {
      return new S3Error(
        status,
        'Redirect',
        `The bucket answered ${String(status)}: redirects are not followed; check the endpoint`,
      );
    }
    const quoted = body.trim().slice(0, QUOTED_BODY_LENGTH);
    return new S3Error(
      status,
      'Unexpected',
      `The bucket answered ${String(status)}${quoted === '' ? '' : `: ${quoted}`}`,
    );
  }
  return new S3Error(
    status,
    code,
    `The bucket answered ${String(status)} ${code}${message === '' ? '' : `: ${message}`}`,
  );
}

/** The start of a body as text: up to BACKUP_REPLY_MAX_BYTES, and the rest is never read. */
async function replyText(response: Response): Promise<string> {
  if (response.body === null) {
    return '';
  }
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let text = '';
  while (text.length < BACKUP_REPLY_MAX_BYTES) {
    const { done, value } = await reader.read();
    if (done) {
      return text;
    }
    text += value;
  }
  await reader.cancel();
  return text.slice(0, BACKUP_REPLY_MAX_BYTES);
}

export class S3Client {
  private readonly target: S3Target;
  private readonly fetcher: Fetcher;
  private readonly clock: () => Date;
  private readonly key: SigningKey;
  private readonly host: string;

  constructor(target: S3Target, fetcher: Fetcher, clock: () => Date = () => new Date()) {
    this.target = target;
    this.fetcher = fetcher;
    this.clock = clock;
    this.key = {
      accessKeyId: target.accessKeyId,
      secretAccessKey: target.secretAccessKey,
      region: target.region,
      service: 's3',
    };
    this.host = new URL(target.endpoint).host;
  }

  /** The bucket and the key, each segment encoded once, as the path is both sent and signed. */
  private path(key: string): string {
    const segments = [this.target.bucket, ...key.split('/')];
    return `/${segments.map((segment) => encodeRfc3986(segment)).join('/')}`;
  }

  private async send(
    method: string,
    key: string,
    query: readonly (readonly [string, string])[],
    body: Uint8Array,
    extraHeaders: Readonly<Record<string, string>> = {},
  ): Promise<Response> {
    const payloadHash = await sha256BytesHex(body);
    const path = this.path(key);
    const headers = { ...extraHeaders, 'x-amz-content-sha256': payloadHash };
    const signed = await signRequest(
      { method, host: this.host, path, query, headers, payloadHash },
      this.key,
      this.clock(),
    );
    const search = query
      .map(([name, value]) =>
        value === '' ? encodeRfc3986(name) : `${encodeRfc3986(name)}=${encodeRfc3986(value)}`,
      )
      .join('&');
    const url = `${this.target.endpoint}${path}${search === '' ? '' : `?${search}`}`;
    const request = new Request(url, {
      method,
      headers: {
        ...headers,
        authorization: signed.authorization,
        'x-amz-date': signed['x-amz-date'],
      },
      ...(body.length === 0 && method !== 'PUT' && method !== 'POST' ? {} : { body }),
      redirect: 'manual',
      signal: AbortSignal.timeout(BACKUP_REQUEST_TIMEOUT_MS),
    });
    const response = await this.reached(async () => await this.fetcher(request));
    if (!response.ok) {
      throw errorFrom(response.status, await this.reached(async () => await replyText(response)));
    }
    return response;
  }

  /**
   * One step of an exchange, or an S3Error in words when nothing (more) came:
   * a name that does not resolve, a refused connection, an answer that took
   * too long. The platform's own message is an opaque reference.
   */
  private async reached<T>(step: () => Promise<T>): Promise<T> {
    try {
      return await step();
    } catch (error) {
      if (error instanceof Error && error.name === 'TimeoutError') {
        throw new S3Error(
          0,
          'TimedOut',
          `The bucket's endpoint ${this.host} did not answer within ${String(BACKUP_REQUEST_TIMEOUT_MS / MILLISECONDS_PER_SECOND)} s; check the endpoint`,
        );
      }
      throw new S3Error(
        0,
        'Unreachable',
        `The bucket's endpoint ${this.host} could not be reached (${error instanceof Error ? error.message : String(error)}); check the endpoint`,
      );
    }
  }

  /** Write one small object whole: the probe and the manifest. */
  async putObject(key: string, body: Uint8Array, contentType: string): Promise<void> {
    const response = await this.send('PUT', key, [], body, { 'content-type': contentType });
    await response.body?.cancel();
  }

  /** Delete one object; S3 answers 204 whether or not it was there. */
  async deleteObject(key: string): Promise<void> {
    const response = await this.send('DELETE', key, [], EMPTY);
    await response.body?.cancel();
  }

  /** Begin a multipart upload; its id names every part and the end. */
  async createMultipartUpload(key: string, contentType: string): Promise<string> {
    const response = await this.send('POST', key, [['uploads', '']], EMPTY, {
      'content-type': contentType,
    });
    const body = await this.reached(async () => await replyText(response));
    const id = XML_UPLOAD_ID.exec(body)?.groups?.['id'];
    if (id === undefined) {
      throw errorFrom(response.status, body);
    }
    return id;
  }

  /** Send part `partNumber` (from 1); answers the ETag the end must name it by. */
  async uploadPart(
    key: string,
    uploadId: string,
    partNumber: number,
    body: Uint8Array,
  ): Promise<UploadedPart> {
    const response = await this.send(
      'PUT',
      key,
      [
        ['partNumber', String(partNumber)],
        ['uploadId', uploadId],
      ],
      body,
    );
    await response.body?.cancel();
    const etag = response.headers.get('ETag');
    if (etag === null || etag === '') {
      throw new S3Error(
        response.status,
        'NoETag',
        `The bucket kept part ${String(partNumber)} but named no ETag for it`,
      );
    }
    return { partNumber, etag };
  }

  /** Join the parts, in order, into the object. */
  async completeMultipartUpload(
    key: string,
    uploadId: string,
    parts: readonly UploadedPart[],
  ): Promise<void> {
    const xml = [
      '<CompleteMultipartUpload xmlns="http://s3.amazonaws.com/doc/2006-03-01/">',
      ...parts.map(
        (part) =>
          `<Part><PartNumber>${String(part.partNumber)}</PartNumber><ETag>${xmlEscape(part.etag)}</ETag></Part>`,
      ),
      '</CompleteMultipartUpload>',
    ].join('');
    const response = await this.send('POST', key, [['uploadId', uploadId]], encoder.encode(xml), {
      'content-type': 'application/xml',
    });
    const body = await this.reached(async () => await replyText(response));
    if (body.includes(XML_ERROR)) {
      throw errorFrom(response.status, body);
    }
  }

  /** Throw away an upload that will not be finished, so its parts do not linger and cost. */
  async abortMultipartUpload(key: string, uploadId: string): Promise<void> {
    const response = await this.send('DELETE', key, [['uploadId', uploadId]], EMPTY);
    await response.body?.cancel();
  }
}
