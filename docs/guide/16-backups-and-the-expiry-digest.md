# Backups and the expiry digest

A nightly encrypted copy of your records, photos, and files in a bucket you own, and an email of what is coming due. Both read what is recorded here. Neither watches a network.

## Back up to your own storage

An owner or admin with every client can send the organization's data to a bucket of its own every night: Cloudflare R2, Amazon S3, or another service that speaks the S3 API. The backup is the organization's full export, the list of every table's columns, and every photo and file, encrypted with a passphrase only you keep. It holds your organization's records and nothing of anyone else's, and only your organization's owners and admins see its destinations.

**What a backup leaves out.** Stored logins, access codes, and vault entries are never in a backup, and neither are API tokens, webhooks, share links, sealed audit snapshots, or the audit log. Keep another copy of any login you could not do without. One backup holds up to {{BACKUP_MAX_OBJECTS}} photos and files; past that the run fails and says so.

<!--plans-->Backups come with every paid plan — Starter, Pro, and Business — and with the trial. On the Free plan, **Backups** says which plan has them. An organization that moves down to the Free plan keeps its destinations, and can still read their history and remove them, but nothing more is written to its bucket, and no destination can be added, changed, tested, or backed up until it is on a paid plan again.<!--/plans-->

1. Make a bucket and an access key that may write and delete in it (and nowhere else).
2. Open **Settings**, then **Backups**, and press **Add destination**.
3. Pick the **Storage**, then fill in the **Name**, **Bucket**, **Endpoint**, **Region**, **Folder**, **Access key ID**, and **Secret access key**.
4. Type a **Passphrase** of at least {{BACKUP_PASSPHRASE_MIN_LENGTH}} characters twice. Keep it somewhere outside {{APP_NAME}}, such as a password manager: without it no backup can be opened.
5. Pick the hour it runs at (**Nightly at**, shown in UTC and in your own time) and how many to **Keep** (at most {{BACKUP_KEEP_MAX}}).
6. Press **Add destination**, then **Test** on its row. Test writes a small object into the folder and deletes it again.
7. Press **Back up now** to make the first one.

When several backups are due at once they run one after another, so one can start up to {{BACKUP_CATCH_UP_HOURS}} hours after its hour.

The secret and the passphrase are stored sealed and never shown again; to change one, press **More**, then **Edit**, and type a new one. Removing a destination, or pointing it at another bucket, leaves the backups already made where they are.

## Read a backup's history

On a destination's row, the newest run shows how it went. Press **More**, then **History**, for the last {{BACKUP_RUNS_LISTED}} runs, each with when it ran, whether it was nightly or started by hand, its size, and what happened. After each successful backup, the ones past **Keep** are deleted from the bucket and marked **Deleted by retention**.

A failed backup shows on **Needs attention** for the organization's owners and admins who are not limited to one client. When mail is set up, a failed nightly backup is also emailed to each of them who has an email address.

## Restore from a backup

A backup is opened and restored with the restore script, on a computer, into a fresh deployment. The steps are in the [restore runbook](https://github.com/RandyNorthrup/cablefolio/blob/main/docs/runbooks/restore-from-backup.md): download the archive and its manifest from the bucket, run the script with the passphrase, and load what it writes into the new database and storage.

## Get the expiry digest

Each person<!--plans-->, on every plan,<!--/plans--> can have an email of what is coming due across the sites they can see: warranties and end of support, expiring records and circuit contracts, articles past their review date, runs never tested, and checklists past their due date.

1. Make sure your profile has an **Email** address.
2. Open **Profile** and, under **Expiry digest**, choose **Weekly** (sent on Mondays) or **Monthly** (sent on the 1st). It goes at 07:00 UTC when something is due.
3. Every digest has a link back to each item, and an **Unsubscribe** link to a page with one button that stops it.

The digest lists what is due in the organization you set it in. If you belong to more than one organization, set it in each one you want a digest from: each sends its own, and its **Unsubscribe** link stops that organization's digest alone. Leaving an organization stops its digest.

The digest reads the dates recorded in {{APP_NAME}} and checks nothing on the network: it is as current as what has been recorded. An account limited to one client gets that client's items alone. If mail is not set up on this deployment, the setting says so and stays off.

## Give a checklist a due date

When you add or edit a checklist, set **Due by**. A list past its day and still open shows on **Needs attention** and in the digest; finishing it, or moving the date, clears it.
