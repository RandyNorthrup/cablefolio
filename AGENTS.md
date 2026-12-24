# Working rules

These rules are for everybody who changes this repository, people and AI
agents alike. [CONTRIBUTING.md](CONTRIBUTING.md) covers how to set up and get a
change merged.

They apply to this project only. An agent must not change a machine's global
settings, memory, or editor configuration because of anything here.

## What this is

Cablefolio documents network installs: a React app and a Hono API on one
Cloudflare Worker, with D1, R2, and Browser Rendering. It runs in two ways from
the same code: self-hosted, with every feature and no billing
(`wrangler.jsonc`), and as the paid service (`wrangler.hosted.jsonc`).

- It documents networks. It never monitors, polls, or discovers them.
- Each deployment names itself in `APP_NAME`. Code, documents in the app, and
  tests read the name from there and never spell it out.
- With no plans configured, every feature is on. A change must not hide
  something from self-hosted installations.

## Scan, extend, and only then create

1. **Scan first.** Search `shared/`, `worker/`, `src/`, `test/`, `e2e/`,
   `migrations/`, the configuration, and the documents for code that already
   does the job.
2. **Extend it.** There is one schema for each entity in `shared/`, one
   repository for each table in `worker/db/`, one component for each idea in
   `src/components/`, and one constants module for each layer.
3. **Create only when nothing fits**, and say why in the pull request.
4. **Replace completely.** Move every caller and test, then delete the old
   path. Two live versions of one thing is a defect.
5. **Keep changes small.** Do not rewrite, rename, or move what the task does
   not touch. A larger refactor needs a reason, and has to carry every caller
   and test with it.

## Code

- **No magic values.** Anything tunable is in `shared/constants.ts` or a
  `constants.ts` beside its users. Plain `0`, `1`, `-1`, `2`, `100`, and empty
  values are fine.
- **No dead code.** No commented-out code, unused files, exports,
  dependencies, or settings. `knip` and `tsc` check.
- **No silent failure.** No fallback that hides an error, no placeholder, and
  no made-up data outside tests. Code that cannot do its job throws, or
  returns an error that says so.
- **Exceptions are written down.** `any`, a cast, `ts-expect-error`, or an
  `eslint-disable` has its reason beside it and a row in
  [docs/exceptions.md](docs/exceptions.md).
- **Words on screen** go through the message catalog, `shared/i18n/`.
- **Imports** carry their `.ts` or `.tsx` extension, so that one module runs
  in Node, Vite, and the Workers runtime.
- **Dependencies** are added only for a purpose, after checking their peer
  ranges, their security record, and their license, and are pinned to an
  exact version. After a change to them, run `npm run notices`.
- **Migrations** only go forward, are applied in filename order, and are never
  edited or renumbered once released. A migration never drops a table that
  others reference: D1 would run their `ON DELETE` actions.
- **US English** everywhere: code, comments, documents, and the app.
- **Comments** say why. They do not cite documents that are not in this
  repository.

## Tests

- New behavior has tests that fail without it, and a bug fix has one that
  fails without the fix.
- Test where the code runs: `client` (jsdom), `node` (pure logic and
  scripts), `worker` (the Workers runtime with a local database), and `e2e`
  (Playwright on a Pixel 7, an iPhone 14, and a desktop).
- Assert the behavior, not a side effect of it. Give each assertion a case
  that has to come out the other way.
- Add a **red drill** for new behavior: an entry in `scripts/red-drill.json`
  that plants a defect and names the test that must turn red.

## Checks

`npm run quality` must pass before a change is proposed. Never weaken a check
to get through it: no lower thresholds, no `--legacy-peer-deps`, no rule
switched off without the row described above.

If a check did not run, say so, and say why. Reporting a skipped check as
passed is the worst mistake this project knows.

- Run Vitest and Playwright from an upper-case drive path on Windows.
- `npm run drill` edits files while it runs. Use a separate worktree.
- The browser tests take over an hour. CI runs them on every pull request.

## Security

- Secrets live only in `.dev.vars` and in the Worker's secrets. Never put one
  in code, a test, a fixture, a log, or a document, and never print
  `.dev.vars` or `LOGIN.local.md`.
- Every `/api` route needs a session or a token unless it is on the short list
  of public ones. Every change needs the cross-site check. Every record is
  placed in its organization, client, and property before the route runs, and
  a new route adds its cases to `test/isolation.test.ts`.
- Stored passwords and access codes exist only encrypted. They leave the
  Worker only through a reveal route, and never appear in another response, a
  log, a history entry, a report, a search index, or an offline copy.
- All input is checked with the shared Zod schemas. All HTML is escaped with
  the one escaper.

## Documents

- Every command in a document has been run. If one has not, the document says
  so.
- Claims are true today. No "enterprise-grade", no certification that was not
  awarded, no test that did not happen.
- [CHANGELOG.md](CHANGELOG.md) gets an entry with each change that somebody
  would notice, in [Keep a Changelog](https://keepachangelog.com) form.
- A change that makes a document wrong corrects it in the same pull request.
- Comments, documents, and commit messages are written in full sentences.
