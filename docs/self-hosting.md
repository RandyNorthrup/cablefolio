# Self-hosting Cablefolio

How to run your own Cablefolio on your own Cloudflare account. It is the same
code as the paid service at [cablefolio.com](https://cablefolio.com), with
billing off and every feature on, for as many people as you like. The license
is the [AGPL-3.0](../LICENSE).

## What it runs on

Cablefolio is one Cloudflare Worker with four Cloudflare services behind it. It
does not run on an ordinary web server, and there is no Docker image: the
database, file storage, PDF renderer, mail, and nightly jobs are all
Cloudflare's.

| Service           | What it holds or does                               | Needed?                            |
| ----------------- | --------------------------------------------------- | ---------------------------------- |
| Workers           | The app, the API, and a job every five minutes      | Yes, on the **Workers Paid** plan  |
| D1                | The database                                        | Yes                                |
| R2                | Photos, files, and signatures                       | Yes                                |
| Browser Rendering | PDF reports                                         | Without it, print from the browser |
| Email Service     | Password resets, backup failures, the expiry digest | Optional                           |

**Plan for the Workers Paid plan** (5 US dollars a month when this was written;
see [Cloudflare's pricing](https://developers.cloudflare.com/workers/platform/pricing/)).
The free plan allows 10 ms of processor time a request, and checking a password
takes longer than that, so signing in fails there. R2 is a separate
subscription with a free allowance, and Cloudflare asks for a payment method
before you can create a bucket.

You also need, on the computer you deploy from:

- [Node.js](https://nodejs.org) 24 or newer, with the npm that comes with it
- [Git](https://git-scm.com)

## Install

Every command runs from the folder the first one makes.

### 1. Get the code

```bash
git clone https://github.com/RandyNorthrup/cablefolio.git
cd cablefolio
npm ci
npx wrangler login
```

To run a release rather than the latest changes, check out its tag before
`npm ci`: `git checkout <tag>`. The
[releases page](https://github.com/RandyNorthrup/cablefolio/releases) lists
them.

### 2. Create the database and the bucket

```bash
npx wrangler d1 create cablefolio-db
npx wrangler r2 bucket create cablefolio-photos
```

If Wrangler offers to add either one to your configuration for you, say no. The
first command prints a `database_id`. Keep it for the next step.

### 3. Write your configuration

```bash
cp wrangler.jsonc wrangler.local.jsonc
```

Edit `wrangler.local.jsonc`. Git ignores this file, so an update never touches
it.

- **`database_id`**: the id from step 2.
- **`APP_NAME`**: the name your people see, if not "Cablefolio".
- **Your own domain** (optional): the domain must already be on Cloudflare. Add
  a route, and turn the workers.dev address off so that the app has one
  address:

  ```jsonc
  "routes": [{ "pattern": "cablefolio.example.com", "custom_domain": true }],
  "workers_dev": false,
  ```

Without a domain, the app answers at
`https://cablefolio.<your-subdomain>.workers.dev`.

### 4. Make the secrets

```bash
npm run secrets:generate
```

This writes three files that Git ignores:

- `.dev.vars`: the keys the app signs sessions and seals stored passwords with
- `LOGIN.local.md`: the username and password for your first sign-in
- `.env.e2e`: the same login, for the browser tests

**Keep a copy of `CREDENTIAL_KEY` from `.dev.vars` in your password manager.**
Every device password, access code, and vault entry is encrypted with it. If
you lose it, nobody can recover them, and neither can we.

### 5. Deploy

```bash
npm run types
npm run secrets:push
npm run db:migrate:remote
npm run deploy
```

On a new account `secrets:push` says there is no such Worker yet and offers to
create it. Say yes. `deploy` prints the address the app is at.

### 6. Sign in

Open the address and sign in with the login in `LOGIN.local.md`. That first
sign-in creates the owner's account. Then:

1. Change the password on **Profile**, and delete `LOGIN.local.md` and
   `.env.e2e`.
2. Turn on a second factor under **Settings › Security**.
3. Add your people under **Settings › Accounts**.
4. Set up a [nightly backup](#back-up).

To check the deployment from outside (on Windows, in Git Bash), give its
address and the version in `package.json`:

```bash
bash scripts/smoke.sh https://cablefolio.example.com <version>
```

## Optional features

Each is off until you set it. Put the value in `.dev.vars`, then run
`npm run secrets:push`, which uploads the whole file: push only from the
computer that holds the real one.

### Mail

Password resets, invitations by email, backup-failure notices, the expiry
digest, and [notices to other organizations](hosted-service.md#service-notices)
on your installation need a sending domain:

1. In the Cloudflare dashboard, onboard a domain to Email Service and wait
   until it shows as verified.
2. Set `MAIL_FROM`, for example `Cablefolio <no-reply@example.com>`.

Without mail, an owner or admin adds accounts and sets new passwords in the
app.

### Address lookup and maps

Set `MAPBOX_TOKEN` to a Mapbox public token. Addresses people type on a
property then go to Mapbox, through your Worker.

### Google and Microsoft sign-in

Register an application with the provider, with this redirect address:

```text
https://<your address>/api/auth/oidc/google/callback
https://<your address>/api/auth/oidc/microsoft/callback
```

Set both halves of the pair: `OIDC_GOOGLE_CLIENT_ID` and
`OIDC_GOOGLE_CLIENT_SECRET`, or `OIDC_MICROSOFT_CLIENT_ID` and
`OIDC_MICROSOFT_CLIENT_SECRET`. One half alone stops the app from starting.

### Billing and self sign-up

Leave these off. They exist for selling Cablefolio as a service, and are
described in
[The hosted service's settings](hosted-service.md).

## Update

Read the [changelog](../CHANGELOG.md) for the versions in between, then:

```bash
node scripts/wrangler.ts d1 export DB --remote --output ../before-update.sql
git pull
npm ci
npm run types
npm run db:migrate:remote
npm run deploy
```

If you run a release, replace `git pull` with `git fetch --tags` and
`git checkout <new tag>`.

Then compare `wrangler.jsonc` with your `wrangler.local.jsonc`. An update never
touches yours, so copy over any setting the new version added.

The app does not answer while the export runs, so pick a quiet hour. Keep the
exported file somewhere safe, outside the folder. It holds everything your
database does.

Migrations only go forward. If a new version misbehaves,
`npx wrangler rollback --name cablefolio` puts the previous code back but
leaves the database as it is, so go back only to a version whose changelog
shows no migration in between. Otherwise restore the export into a new
database.

To hear about security fixes, choose **Watch › Custom › Releases and Security
alerts** on the GitHub repository. Only the latest release gets fixes
([SECURITY.md](../SECURITY.md)).

## Back up

Set up all three. They cover different accidents.

- **Nightly, off the account.** Under **Settings › Backups**, an owner or admin
  adds an S3-compatible bucket, ideally with another provider. Each night the
  app writes one encrypted archive of the records, photos, and files there.
  Keep the passphrase outside the app.
- **Point in time.** D1 keeps 30 days of history on the paid plan:
  `node scripts/wrangler.ts d1 time-travel info DB`. It covers the database, not
  the photos and files.
- **Your secrets.** Backups never contain stored passwords or the keys. Keep
  `.dev.vars` in a password manager.

[Restore from a backup](runbooks/restore-from-backup.md) has the steps. Try it
once before you need it.

## Look after it

- The app sends nothing to us: no telemetry, no license check, no update check.
  The hosts it can contact are listed in the
  [security model](security-model.md).
- `npx wrangler tail cablefolio` shows its log as it happens. The last few days
  are in the Cloudflare dashboard under the Worker's **Logs**.
- The [wiki's runbooks](https://github.com/RandyNorthrup/cablefolio/wiki/Runbooks)
  cover a lost phone, someone leaving, a locked-out owner, and changing either
  key.

If you change the code and let other people use your version over a network,
the AGPL asks you to offer them your source. The **About** page links to this
repository, so point `SOURCE_URL` in `shared/constants.ts` at your own.

## When something goes wrong

| What you see                                | Why, and what to do                                                                                                     |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Every page answers "500"                    | A setting is missing or malformed. `npx wrangler tail cablefolio` names it, never its value.                            |
| Signing in fails with error 1102            | The Worker ran out of processor time. Move the account to the Workers Paid plan.                                        |
| "no such table" in the log                  | The migrations have not run. Run `npm run db:migrate:remote`.                                                           |
| The login in `LOGIN.local.md` does not work | It only creates the first account. Once someone has signed in, use that account's own password.                         |
| Stored passwords show as unavailable        | `CREDENTIAL_KEY` is missing or is not the key they were saved with. Put the original back.                              |
| A command says it cannot find the database  | `database_id` in `wrangler.local.jsonc` does not match `npx wrangler d1 list`, or you are signed in to another account. |

Still stuck: [SUPPORT.md](../SUPPORT.md).

## Remove it

This deletes everything, and Cloudflare cannot bring it back. Export first if
you might want any of it.

```bash
node scripts/wrangler.ts delete
node scripts/wrangler.ts d1 delete DB
npx wrangler r2 bucket delete cablefolio-photos
```

R2 refuses to delete a bucket that still has files in it. Empty it in the
dashboard first.
