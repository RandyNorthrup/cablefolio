// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { afterEach, describe, expect, it, vi } from 'vitest';
import { BACKUP_REPLY_MAX_BYTES, BACKUP_REQUEST_TIMEOUT_MS } from '../../shared/constants.ts';
import { S3Client, S3Error } from './s3.ts';

// The S3 client against a stand-in fetch: the requests it builds (path-style,
// each key segment encoded once, the payload's digest signed and sent) and how
// it reads S3's answers, including the refusals it must not mistake for
// success. The signature itself is held to AWS's examples in sigv4.test.ts and
// to an independent check in the Worker tests' fake S3.

const TARGET = {
  endpoint: 'https://s3.example.test',
  region: 'auto',
  bucket: 'my-bucket',
  accessKeyId: 'AKID',
  secretAccessKey: 'secret',
};
const AT = new Date('2026-11-14T03:00:00Z');

interface Sent {
  readonly method: string;
  readonly url: string;
  readonly headers: Headers;
  readonly body: string;
}

function client(answer: (request: Request) => Response) {
  const sent: Sent[] = [];
  const s3 = new S3Client(
    TARGET,
    async (request) => {
      sent.push({
        method: request.method,
        url: request.url,
        headers: request.headers,
        body: await request.text(),
      });
      return answer(request);
    },
    () => AT,
  );
  return { s3, sent };
}

const ok = () => new Response(null, { status: 200, headers: { ETag: '"e1"' } });
const xml = (status: number, body: string) =>
  new Response(body, { status, headers: { 'Content-Type': 'application/xml' } });

afterEach(() => {
  vi.restoreAllMocks();
});

describe('S3Client requests', () => {
  it('puts an object path-style, encoding each key segment once and signing its digest', async () => {
    const { s3, sent } = client(ok);
    await s3.putObject('nightly/a b+c.txt', new TextEncoder().encode('hi'), 'text/plain');
    const [request] = sent;
    expect(request?.method).toBe('PUT');
    expect(request?.url).toBe('https://s3.example.test/my-bucket/nightly/a%20b%2Bc.txt');
    expect(request?.headers.get('x-amz-content-sha256')).toBe(
      '8f434346648f6b96df89dda901c5176b10a6d83961dd3c1ac88b59b2dc327aa4',
    );
    expect(request?.headers.get('x-amz-date')).toBe('20261114T030000Z');
    expect(request?.headers.get('content-type')).toBe('text/plain');
    expect(request?.headers.get('authorization')).toMatch(
      /^AWS4-HMAC-SHA256 Credential=AKID\/20261114\/auto\/s3\/aws4_request, SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/u,
    );
    expect(request?.body).toBe('hi');
  });

  it('runs a multipart upload: begin, a part, the end naming each ETag, and an abandon', async () => {
    const { s3, sent } = client((request) => {
      const url = new URL(request.url);
      if (url.searchParams.has('uploads')) {
        return xml(
          200,
          '<InitiateMultipartUploadResult><UploadId>u-1</UploadId></InitiateMultipartUploadResult>',
        );
      }
      return url.searchParams.has('partNumber')
        ? ok()
        : xml(200, '<CompleteMultipartUploadResult/>');
    });
    expect(await s3.createMultipartUpload('k.enc', 'application/octet-stream')).toBe('u-1');
    expect(await s3.uploadPart('k.enc', 'u-1', 1, new Uint8Array([1, 2]))).toEqual({
      partNumber: 1,
      etag: '"e1"',
    });
    await s3.completeMultipartUpload('k.enc', 'u-1', [{ partNumber: 1, etag: '"e1"' }]);
    await s3.abortMultipartUpload('k.enc', 'u-1');
    await s3.deleteObject('k.enc');
    expect(sent.map((request) => `${request.method} ${new URL(request.url).search}`)).toEqual([
      'POST ?uploads',
      'PUT ?partNumber=1&uploadId=u-1',
      'POST ?uploadId=u-1',
      'DELETE ?uploadId=u-1',
      'DELETE ',
    ]);
    expect(sent[2]?.body).toBe(
      '<CompleteMultipartUpload xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Part><PartNumber>1</PartNumber><ETag>&quot;e1&quot;</ETag></Part></CompleteMultipartUpload>',
    );
  });
});

describe('S3Client refusals', () => {
  it('reads S3’s code and message from an error body', async () => {
    const { s3 } = client(() =>
      xml(403, '<Error><Code>AccessDenied</Code><Message>Access Denied</Message></Error>'),
    );
    const error = await s3.deleteObject('k').catch((error_: unknown) => error_);
    expect(error).toBeInstanceOf(S3Error);
    expect(error).toMatchObject({
      status: 403,
      code: 'AccessDenied',
      message: 'The bucket answered 403 AccessDenied: Access Denied',
    });
  });

  it('quotes the start of a body that is not an S3 error, and says so when there is none', async () => {
    const html = client(() => new Response('<html>gateway</html>', { status: 502 }));
    await expect(html.s3.deleteObject('k')).rejects.toThrow(
      'The bucket answered 502: <html>gateway</html>',
    );
    const empty = client(() => new Response('', { status: 500 }));
    await expect(empty.s3.deleteObject('k')).rejects.toThrow(/^The bucket answered 500$/u);
    const bare = client(() => xml(400, '<Error><Code>Bad</Code></Error>'));
    await expect(bare.s3.deleteObject('k')).rejects.toThrow(/^The bucket answered 400 Bad$/u);
  });

  it('says in words that the endpoint could not be reached when nothing answers', async () => {
    const s3 = new S3Client(TARGET, async () => await Promise.reject(new Error('internal error')));
    await expect(s3.deleteObject('k')).rejects.toThrow('s3.example.test could not be reached');
    await expect(s3.deleteObject('k')).rejects.toMatchObject({ code: 'Unreachable' });
    const refused = new S3Client(
      TARGET,
      async () => await Promise.reject(new TypeError('connection refused')),
    );
    await expect(refused.deleteObject('k')).rejects.toThrow('(connection refused)');
  });

  it('treats a 200 that carries an error, a missing upload id, and a missing ETag as failures', async () => {
    const completeError = client(() =>
      xml(200, '<Error><Code>InternalError</Code><Message>Try again</Message></Error>'),
    );
    await expect(completeError.s3.completeMultipartUpload('k', 'u', [])).rejects.toThrow(
      'InternalError',
    );
    const noId = client(() => xml(200, '<InitiateMultipartUploadResult/>'));
    await expect(noId.s3.createMultipartUpload('k', 'x')).rejects.toThrow(S3Error);
    const noEtag = client(() => new Response(null, { status: 200 }));
    await expect(noEtag.s3.uploadPart('k', 'u', 3, new Uint8Array(1))).rejects.toThrow(
      'named no ETag for it',
    );
  });

  it('follows no redirect, and says so', async () => {
    let asked: string | undefined;
    const { s3 } = client((request) => {
      asked = request.redirect;
      return new Response('', {
        status: 302,
        headers: { Location: 'https://inside.example.test/' },
      });
    });
    await expect(s3.putObject('k', new Uint8Array(1), 'text/plain')).rejects.toMatchObject({
      status: 302,
      code: 'Redirect',
      message: 'The bucket answered 302: redirects are not followed; check the endpoint',
    });
    expect(asked).toBe('manual');
  });

  it('reads the start of an endless answer and drops the rest', async () => {
    const chunk = new TextEncoder().encode('x'.repeat(1000));
    let given = 0;
    let dropped = false;
    const endless = () =>
      new ReadableStream<Uint8Array>({
        pull(controller) {
          given += chunk.length;
          controller.enqueue(chunk);
        },
        cancel() {
          dropped = true;
        },
      });
    const refusing = client(() => new Response(endless(), { status: 500 }));
    await expect(refusing.s3.deleteObject('k')).rejects.toThrow('The bucket answered 500: xxx');
    expect(given).toBeLessThan(BACKUP_REPLY_MAX_BYTES * 2);
    expect(dropped).toBe(true);
    given = 0;
    const accepting = client(() => new Response(endless(), { status: 200 }));
    await expect(accepting.s3.createMultipartUpload('k', 'x')).rejects.toThrow(S3Error);
    expect(given).toBeLessThan(BACKUP_REPLY_MAX_BYTES * 2);
  });

  it('gives up on an endpoint that takes the request and never answers, or never finishes', async () => {
    const waits: number[] = [];
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((milliseconds) => {
      waits.push(milliseconds);
      return AbortSignal.abort(new DOMException('The operation timed out', 'TimeoutError'));
    });
    const silent = new S3Client(TARGET, async (request) => {
      request.signal.throwIfAborted();
      return await Promise.resolve(ok());
    });
    await expect(silent.deleteObject('k')).rejects.toMatchObject({
      code: 'TimedOut',
      message:
        "The bucket's endpoint s3.example.test did not answer within 60 s; check the endpoint",
    });
    const slow = client(
      (request) =>
        new Response(
          new ReadableStream({
            pull(controller) {
              controller.error(request.signal.reason);
            },
          }),
          { status: 500 },
        ),
    );
    await expect(slow.s3.deleteObject('k')).rejects.toMatchObject({ code: 'TimedOut' });
    expect(waits).toEqual([BACKUP_REQUEST_TIMEOUT_MS, BACKUP_REQUEST_TIMEOUT_MS]);
  });
});
