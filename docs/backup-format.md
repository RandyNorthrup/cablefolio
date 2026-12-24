# Backup archive format

Version `backup-archive/2`. Written by the nightly backup (`worker/backup/run.ts`), read by the restore script (`scripts/backup-restore.ts`). This page is the specification: an archive can be opened from it alone, with any AES-GCM and PBKDF2 implementation, without the app.

An archive is one organization's: a destination belongs to one organization, and its archives hold that organization's export and the photos and files that export names, and nothing of any other organization. The manifest names the organization. Version 1 was an earlier format that held a whole installation. The version is bound into every segment (below), so software for one format cannot open the other's archives by mistake.

## What a backup writes

Each run writes two objects under the destination's folder (its key prefix):

| Object                                          | What it is                                                                                     |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `backup-<YYYYMMDDTHHMMSSZ>-<run>.enc`           | The encrypted archive, uploaded as an S3 multipart upload, one part per segment.               |
| `backup-<YYYYMMDDTHHMMSSZ>-<run>.manifest.json` | The manifest: how the archive was sealed and the SHA-256 of every part. Plain JSON, no secret. |

The time is the run's start in UTC; `<run>` is the first eight characters of the run's id, so two runs never collide.

## The manifest

```json
{
  "format": "backup-archive/2",
  "archiveId": "c1b8…",
  "createdAt": "2026-11-14T03:00:12.000Z",
  "app": "Cablefolio",
  "organization": { "id": "5f0e…", "name": "Harbor IT" },
  "archive": { "key": "nightly/backup-20261114T030012Z-1a2b3c4d.enc", "bytes": 52428912 },
  "kdf": {
    "name": "PBKDF2",
    "hash": "SHA-256",
    "iterations": 100000,
    "salt": "<base64url, 16 bytes>"
  },
  "cipher": {
    "name": "AES-256-GCM",
    "noncePrefix": "<base64url, 8 bytes>",
    "segmentBytes": 8388608,
    "tagBytes": 16
  },
  "parts": [
    { "number": 1, "bytes": 8388624, "sha256": "<hex>" },
    { "number": 2, "bytes": 1203350, "sha256": "<hex>" }
  ],
  "plain": { "bytes": 9591942 },
  "contents": {
    "exportFormat": 4,
    "tables": 49,
    "rows": 12873,
    "files": 412,
    "fileBytes": 9412211,
    "missing": []
  }
}
```

`organization` is the organization whose data the archive holds, by its id and its name when the archive was written. `contents.missing` lists object keys the export names whose bytes were not in storage when the backup ran; they are not in the archive.

## Encryption

The plain archive (below) is cut into segments of `cipher.segmentBytes` plain bytes (8 MiB; the last may be shorter, or empty when the archive is empty). Each segment is sealed on its own:

- **Key.** PBKDF2-HMAC-SHA-256 of the passphrase (UTF-8) with `kdf.salt` and `kdf.iterations` rounds, giving a 256-bit AES key. The Workers runtime caps PBKDF2 at 100,000 rounds, so the passphrase's length (at least 16 characters) carries the rest of the strength.
- **Nonce.** 12 bytes: the 8-byte `cipher.noncePrefix`, then the segment's number (from 1) as a 4-byte big-endian integer.
- **Associated data.** The UTF-8 text `backup-archive/2|<archiveId>|<number>|<last>`, where `<last>` is `1` for the final segment and `0` for every other.
- **Output.** AES-256-GCM ciphertext followed by its 16-byte tag. Each sealed segment is exactly one part of the multipart upload, and the archive object is the parts in order.

Binding the number and the last flag means segments cannot be reordered, swapped between archives, dropped from the middle, or cut off after a full segment without a decryption failing.

To open: check that the archive's size equals `archive.bytes` and that each part (the next `parts[i].bytes` bytes) hashes to `parts[i].sha256`; then open each part with its number and last flag, and concatenate the plain bytes. Their total must equal `plain.bytes`.

## The plain archive

A ZIP file with every entry stored (not compressed), written with data descriptors (general purpose bit 3) and UTF-8 names (bit 11). It holds no more than 4 GiB (no ZIP64), and a run stops with an error when the export names more than 8,000 stored objects. Its entries:

| Entry         | What it is                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `export.json` | The organization's full export, exactly as `GET /api/export` serves it to its owner (format `exportFormat`): every table of its map, with camel-cased columns and JSON columns decoded, its members with each membership's role, scope, portal flag, field seat, and reveal grant, and no `organization_id` (the restore files every row under the organization it loads into). Sealed values, sessions, tokens, webhooks, share links, guest passes, sealed audit snapshots, and the audit log are never in it; `EXCLUDED_TABLES` in `worker/db/export.ts` lists every table left out, with the reason. |
| `tables.json` | `[{ "table": "clients", "columns": ["id", "identifier", …], "json": [] }, …]`: each exported table's stored column names and which of them hold JSON, in the order a restore writes them.                                                                                                                                                                                                                                                                                                                                                                                                                |
| `files/<key>` | One entry per stored object the export names — photos and their thumbnails, files, drawn signatures, preset pictures, the report logo, and avatars — at its object key in the bucket.                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `files.json`  | `[{ "key": "…", "contentType": "image/jpeg", "bytes": 182344 }, …]`: every object in the archive, with the content type it was stored with.                                                                                                                                                                                                                                                                                                                                                                                                                                                              |

## Retention

After a successful run, the destination's successful runs past the newest **Keep** have their two objects deleted. Only objects a recorded run wrote are ever deleted; nothing else in the bucket is listed or touched.
