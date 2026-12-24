// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { sha256BytesHex } from '../crypto/hex.ts';
import { amzDate, canonicalRequest, encodeRfc3986, signRequest } from './sigv4.ts';

// The signer against AWS's own published examples, so a mistake in any of its
// four steps — the canonical request, the string to sign, the derived key, the
// signature — shows as a wrong value here rather than as a 403 from a bucket.

const EMPTY_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

describe('signRequest', () => {
  // "Create a signed AWS API request", the IAM ListUsers example (AWS General Reference).
  const iam = {
    method: 'GET',
    host: 'iam.amazonaws.com',
    path: '/',
    query: [
      ['Action', 'ListUsers'],
      ['Version', '2010-05-08'],
    ] as const,
    headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8' },
    payloadHash: EMPTY_SHA256,
  };
  const iamKey = {
    accessKeyId: 'AKIDEXAMPLE',
    secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY',
    region: 'us-east-1',
    service: 'iam',
  };
  const iamAt = new Date('2015-08-30T12:36:00Z');

  it('builds the canonical request of the IAM example to its published digest', async () => {
    const canonical = canonicalRequest(iam, amzDate(iamAt));
    expect(canonical).toBe(
      [
        'GET',
        '/',
        'Action=ListUsers&Version=2010-05-08',
        'content-type:application/x-www-form-urlencoded; charset=utf-8',
        'host:iam.amazonaws.com',
        'x-amz-date:20150830T123600Z',
        '',
        'content-type;host;x-amz-date',
        EMPTY_SHA256,
      ].join('\n'),
    );
    expect(await sha256BytesHex(new TextEncoder().encode(canonical))).toBe(
      'f536975d06c0309214f805bb90ccff089219ecd68b2577efef23edd43b7e1a59',
    );
  });

  it('signs the IAM example to its published signature', async () => {
    const signed = await signRequest(iam, iamKey, iamAt);
    expect(signed['x-amz-date']).toBe('20150830T123600Z');
    expect(signed.authorization).toBe(
      'AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/iam/aws4_request, ' +
        'SignedHeaders=content-type;host;x-amz-date, ' +
        'Signature=5d672d79c15b13162d9279b0855cfba6789a8edb4c82c400e06b5924a6f2b5d7',
    );
  });

  // "Signature calculations for the Authorization header", the GET Object example (Amazon S3 API Reference).
  it('signs the S3 GET Object example to its published signature', async () => {
    const signed = await signRequest(
      {
        method: 'GET',
        host: 'examplebucket.s3.amazonaws.com',
        path: '/test.txt',
        query: [],
        headers: { Range: 'bytes=0-9', 'x-amz-content-sha256': EMPTY_SHA256 },
        payloadHash: EMPTY_SHA256,
      },
      {
        accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
        secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
        region: 'us-east-1',
        service: 's3',
      },
      new Date('2013-05-24T00:00:00Z'),
    );
    expect(signed.authorization).toBe(
      'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, ' +
        'SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, ' +
        'Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41',
    );
  });

  it('changes the signature when any signed part changes', async () => {
    const base = await signRequest(iam, iamKey, iamAt);
    const otherQuery = await signRequest(
      { ...iam, query: [['Action', 'ListGroups'], iam.query[1]] },
      iamKey,
      iamAt,
    );
    const otherSecret = await signRequest(
      iam,
      { ...iamKey, secretAccessKey: `${iamKey.secretAccessKey}x` },
      iamAt,
    );
    const otherDay = await signRequest(iam, iamKey, new Date('2015-08-31T12:36:00Z'));
    expect(
      new Set([base, otherQuery, otherSecret, otherDay].map((s) => s.authorization)).size,
    ).toBe(4);
  });
});

describe('canonicalRequest', () => {
  it('sorts the query by name then value, encodes it, and folds header whitespace', () => {
    const canonical = canonicalRequest(
      {
        method: 'POST',
        host: 'bucket.example.test',
        path: '/b/a%20key',
        query: [
          ['uploadId', 'x y'],
          ['partNumber', '2'],
          ['a', 'b'],
          ['a', 'a'],
        ],
        headers: { 'X-Amz-Meta-Note': '  two   spaces  ' },
        payloadHash: EMPTY_SHA256,
      },
      '20260101T000000Z',
    );
    const lines = canonical.split('\n');
    expect(lines[2]).toBe('a=a&a=b&partNumber=2&uploadId=x%20y');
    expect(lines).toContain('x-amz-meta-note:two spaces');
  });
});

describe('encodeRfc3986', () => {
  it('leaves unreserved characters and escapes the rest the way SigV4 expects', () => {
    expect(encodeRfc3986("A-z_0.9~!'()* /")).toBe('A-z_0.9~%21%27%28%29%2A%20%2F');
  });
});
