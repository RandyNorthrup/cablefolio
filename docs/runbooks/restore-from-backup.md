# Restore from a backup

How to bring an organization's documentation back from a nightly backup: the archive in its own S3 or R2 bucket, its manifest beside it, and the passphrase you kept outside the app. The archive format is [docs/backup-format.md](../backup-format.md).

An archive is **one organization's** (format `backup-archive/2`): the destination it came from belongs to one organization, and the archive holds that organization's export and the photos and files it names, nothing of any other organization. The manifest names it (`organization`).

A restore loads the backup into a **fresh** database and bucket — a new deployment, or the same one after its database was recreated. The archive's rows are filed under that database's own organization (the installation's, which every migrated database has), which takes the name of the archive's organization, and every account becomes its member again with the role, client scope, portal flag, field seat, and reveal grant it had. It is not a merge: every table the export carries is emptied and written again for that organization, so anything recorded after the backup was taken and before the restore is gone.

`restore.sql` therefore refuses, before it deletes anything, a database that holds a client or a member of any other organization: it cannot be loaded into a database several organizations share, where it would empty the others' tables. The script does not bring one organization back into a shared, running service. Restore into a scratch database instead, to read or hand back what the archive holds.

## What you need

- The archive (`backup-<time>-<run>.enc`) and its manifest (`backup-<time>-<run>.manifest.json`), downloaded from the bucket (the Cloudflare dashboard, `aws s3 cp`, or any S3 client).
- The passphrase the destination was set up with.
- A checkout of this repository at a release that reads the manifest's `format` (`backup-archive/2`) and export format (`contents.exportFormat`, 4), with `npm ci` run.
- The new deployment's `AUTH_PASSWORD_HASH` (in its `.dev.vars`): the restored owner account is given it, so the owner signs in with the new deployment's login.
- `npx wrangler login` done on the machine, for a remote restore.

## 1. Prepare the target

1. Create the D1 database and R2 bucket (or use a fresh pair), and put their names and the database's id in your `wrangler.local.jsonc` ([self-hosting](../self-hosting.md) says how).
2. Apply every migration, so the schema is the one the export expects. This uses the database your configuration names as `DB`:

   ```bash
   npm run db:migrate:remote
   ```

3. Do not sign in to the new deployment yet: the first sign-in makes an owner account the restore would then have to replace.

## 2. Open and check the archive

```bash
BACKUP_PASSPHRASE='<the passphrase>' node scripts/backup-restore.ts \
  --archive backup-20261114T030012Z-1a2b3c4d.enc \
  --manifest backup-20261114T030012Z-1a2b3c4d.manifest.json \
  --out restore-2026-11-14 \
  --owner-password-hash '<the new AUTH_PASSWORD_HASH>'
```

The script refuses an archive whose size or any part's SHA-256 differs from the manifest (a damaged download names its part), and a passphrase that does not open it. It writes, into the empty `--out` folder:

- `export.json` — the full export, readable as it is;
- `files.json` and `files/<key>` — every photo and file, with the content type it was stored with;
- `restore.sql` — the export as SQL for the fresh database.

To avoid the passphrase in the shell's history, put it in a file and pass `--passphrase-file <file>` instead of `BACKUP_PASSPHRASE`.

## 3. Load it

Add `--apply-database DB --upload-bucket <your bucket> --remote` to the same command (with a new, empty `--out`), or run the two steps yourself from the folder the script wrote:

```bash
node scripts/wrangler.ts d1 execute DB --remote --file restore-2026-11-14/restore.sql --yes
node scripts/wrangler.ts r2 object put <your bucket>/<key> --file restore-2026-11-14/files/<key> --content-type <type> --remote
```

The script uploads eight files at a time to a remote bucket, tries one that fails twice more, and, if any still did not go up, ends by naming them: put those back with the second command above. It went at about four files a second when it was measured (small photos, a home connection), which would make the most a backup can hold, 8,000 files, take around half an hour. A local restore writes one at a time, since the state folder is a single database file.

`restore.sql` defers foreign keys, checks that the database holds no other organization (its first statements fail with a CHECK constraint otherwise, and nothing is deleted), empties each exported table of the organization's rows, writes every row under the organization, gives every account its membership back, and names the organization as the archive does; a value too long for one D1 statement is built up in a scratch table first, so no statement nears D1's 100,000-byte limit. If it stops part-way, recreate the database, migrate it again, and load the file again: it is meant for a fresh database, not for resuming.

## 4. After the restore

1. Sign in as the owner with the new deployment's login (`LOGIN.local.md`).
2. Every other account was given a password nobody knows: set each a new one on **Accounts**, or let them use **Forgot your password?** if mail is set up. Field technicians come back as field seats, with the reveal grant they had.
3. Re-enter what never leaves in a backup, as the export documents: device credentials, access codes, and vault entries (sealed values); API tokens; webhooks; share links, one-time links, and guest passes; backup destinations; and each person's digest choice. Sealed audit snapshots are not in a backup either, so download any you need to keep.
4. Open a few properties, a photo, and a file to check the bytes came back, and compare the dashboard's counts with the manifest's `contents`.

## Rehearse it

Run a restore into a local database now and then, so the day it matters is not the first time:

```bash
npm run db:migrate:local -- --persist-to .wrangler/restore-rehearsal
BACKUP_PASSPHRASE='<the passphrase>' node scripts/backup-restore.ts \
  --archive <archive> --manifest <manifest> --out restore-rehearsal \
  --owner-password-hash '<hash>' \
  --apply-database DB --upload-bucket <your bucket> \
  --local --persist-to .wrangler/restore-rehearsal
```

Then check what arrived, and start the dev server against that state folder
(`PM_STATE_DIR=.wrangler/restore-rehearsal npm run dev`) to look around:

```bash
node scripts/wrangler.ts d1 execute DB --local --persist-to .wrangler/restore-rehearsal --command "SELECT (SELECT count(*) FROM clients) AS clients, (SELECT count(*) FROM items) AS items"
```

The script reads the archive from disk a part at a time, so its size is not limited by memory, but no
archive over 2 GiB has been restored yet.

What has been tested: `test/backups.test.ts` writes an archive back into a local database and checks
that it reads as the same export, that a field seat comes back as a field seat, and that a database
holding another organization is refused before anything is emptied. On 2026-12-25 the whole runbook was
run by hand with the current archive format and made-up data: an archive of 2,050 rows and 626 files
(47 MB, in six parts) was restored with `--remote` into a new D1 database and R2 bucket on Cloudflare in
three minutes, the app was deployed on them, and the owner signed in with the new login. The restored
export matched the original in all 50 tables, and all 616 photo files came back byte for byte. The local
commands were run the same day with a smaller archive. The archive was written on a workstation by the
app's own backup code to a stand-in for a bucket, so your own provider is still worth a rehearsal.
