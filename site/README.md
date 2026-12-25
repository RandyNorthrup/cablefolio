# cablefolio.com — the public website

The public website of Cablefolio: what it is, the help center, and two forms. You do not need it to
run Cablefolio yourself. Every page is pre-rendered HTML. One small Cloudflare Worker serves them,
sets the security headers, fills in the per-deployment values (Turnstile site key, Web Analytics
beacon), redirects `www` to the apex, and answers the three form routes.

```
site/
  config.ts         the one launch switch (signupOpen), origins, support address, source links, claim flags
  constants.ts      every tunable of the site's layer
  content/          the copy: features, solutions, comparisons, pricing (plans.ts), pages, keywords,
                    help-only articles (content/help/*.md), legal (content/legal/*.md), screenshots
  src/              the build: React rendered to HTML at build time, SEO, twins, sitemap, llms.txt,
                    feeds, the site checks (checks.ts)
  client/           the one script: theme button, menu, forms, "Was this helpful?", search
  styles/site.css   the stylesheet, on the app's own tokens (src/styles/tokens.css)
  worker/           the Worker (index.ts) and its modules
  migrations/       the site's D1 migrations (waitlist, contact, feedback, rate limit)
  scripts/          build.ts (npm run site:build) and check.ts (npm run site:check)
  e2e/              the Playwright suite (npm run site:e2e): every page with axe, the interactions
  test/             the Worker's workerd suite (vitest project site-worker)
  public/screens/   the app screenshots the pages show (npm run site:shots)
  wrangler.jsonc    Worker cablefolio-site: assets, D1 SITE_DB, send_email EMAIL, vars
```

## Build, check, and preview

```bash
npm run types           # also writes site/worker-configuration.d.ts (SiteEnv)
npm run site:build      # site/dist: pages, twins, sitemap, llms, feeds, OG cards (needs Playwright's Chromium)
npm run site:check      # the site's own gate over site/dist
npm run site:preview    # local D1 migration, then wrangler dev on http://localhost:5198
npm run site:e2e        # Playwright: every page with axe in both themes, desktop and phone; layout from 393 to 3440 px; the forms
```

The help center's articles are the in-app guide's own files (`docs/guide/*.md`) plus the help-only
articles in `site/content/help/`; edit those, never a copy. Placeholders such as `{{APP_NAME}}`
are filled with "Cablefolio" and the shared constants; `npm run site:check` fails on any that is
left unfilled, and on the app's former name.

### Facts about other products

`site/content/comparisons.ts` and the cost example in `site/content/plans.ts` say things about other
products. Each one must be on a public page that the same page links to. When you read those pages
again, change the text and the date together.

### Screenshots

```bash
npm run docs:seed       # the demo estate, on its own local database
npm run site:shots      # site/public/screens/*.webp, light and dark, from the app's dev server
```

Then rebuild. `PM_DEV_PORT` and `PM_STATE_DIR` give the run its own port and database (defaults 5174 and `.wrangler/docs-state`).

### Opening sign-up

Set `signupOpen: true` in `site/config.ts` and redeploy. Every "Join early access" becomes "Start
free trial" (linking to `trialUrl`), "Sign in" appears in the header, the sentences that say the
hosted service is not open yet go away, and the waitlist page is no longer built
(`site/src/site.test.tsx` holds both states). The legal pages then stop saying that they are not in
force yet. Set `legal.state` and `legal.postalAddress` first: the terms name the law that applies and
an address, and `npm run site:check` refuses to open sign-up without them.

## Deploy the website

These are the steps for a first deploy. Run them in order from the repository root, logged in with
`npx wrangler login`. `site/wrangler.jsonc` holds the values of cablefolio.com; for a site of your
own, put in your own domain, database, and keys.

1. **Workers Paid and the zone.** The domain must be on the Cloudflare account, and the account on
   Workers Paid (Email Service needs it).
2. **D1.** `npx wrangler d1 create <your database>`, then put its name and the printed id into
   `site/wrangler.jsonc` (`database_name`, `database_id`), and apply the migrations:
   `npm run site:db:migrate:remote` (it names `cablefolio-site-db`; for another name, run
   `npx wrangler d1 migrations apply SITE_DB --remote -c site/wrangler.jsonc`).
3. **Turnstile.** In the dashboard, add a Turnstile widget (Managed) for the hostnames
   `cablefolio.com` and `www.cablefolio.com`. Put its **site key** in `site/wrangler.jsonc` `vars`
   (`TURNSTILE_SITE_KEY`; it is public) and set its **secret key** as a secret:
   `npx wrangler secret put TURNSTILE_SECRET -c site/wrangler.jsonc`.
4. **Email Routing for support@.** Enable Email Routing on the zone and route
   `support@cablefolio.com` to an inbox somebody reads, so the published address receives mail.
5. **Email Service sender.** Onboard `cablefolio.com` as a sending domain in Email Service, then
   set the two mail secrets:
   `npx wrangler secret put MAIL_FROM -c site/wrangler.jsonc` (for example
   `Cablefolio <no-reply@cablefolio.com>`) and
   `npx wrangler secret put NOTIFY_TO -c site/wrangler.jsonc` (the inbox that reads the forms). Without them
   submissions are still stored, and each one logs a config warning.
6. **Build, check, deploy.** `npm run site:deploy` (build, check, `wrangler deploy -c
site/wrangler.jsonc`). The first deploy creates the custom domains for the apex and `www`
   (`routes` in `site/wrangler.jsonc`) with their DNS records and certificates.
7. **Smoke.** `https://www.cablefolio.com/pricing` answers one 301, to
   `https://cablefolio.com/pricing/`; `/` answers 200 with a `Content-Security-Policy` naming a
   `sha256-` source; `/llms.txt`, `/sitemap.xml`, `/robots.txt`, `/.well-known/security.txt`, and
   `/features/racks-and-elevations.md` answer 200; `/no-such-page/` answers 404; a waitlist
   submission from `/early-access/` lands in D1
   (`npx wrangler d1 execute SITE_DB --remote -c site/wrangler.jsonc --command "SELECT
COUNT(*) FROM waitlist"`) and in the `NOTIFY_TO` inbox.
8. **Web Analytics.** In the dashboard, add `cablefolio.com` to Web Analytics (manual, JavaScript
   snippet) and copy its token into `site/wrangler.jsonc` `vars` (`CF_ANALYTICS_TOKEN`), then
   deploy again. It is cookieless, so there is no banner. Empty means off.
9. **Search engines.** Verify the domain in Google Search Console (a DNS TXT record) and submit
   `https://cablefolio.com/sitemap.xml`; do the same in Bing Webmaster Tools (import from Search
   Console works). For IndexNow, generate a key in Bing Webmaster Tools, add the key file to
   `site/public/` as `<key>.txt` (copied into `site/dist` by the build) and redeploy, then submit
   changed URLs after each deploy.

Rollback: `npx wrangler rollback -c site/wrangler.jsonc` to the previous version; the database is
only ever added to.

## What the Worker stores and logs

- `waitlist`, `contact_messages`, `article_feedback` rows; `rate_events` rows hold a SHA-256 of the
  sender's IP address, never the address, and are deleted after a day.
- Log lines name the route, the status, the time taken, and Cloudflare's request id; never an
  email address, a name, an IP address, or a message.
