# Contributing

Thank you for helping. This page is what you need to get a change merged.
Everyone here follows the [code of conduct](CODE_OF_CONDUCT.md).

**A security problem does not go in an issue or a pull request.** Report it as
[SECURITY.md](SECURITY.md) says.

## Before you write code

- For a bug or a small fix, open a pull request, or an
  [issue](https://github.com/RandyNorthrup/cablefolio/issues/new/choose) if you
  would rather not fix it yourself.
- For anything bigger, open an issue first and wait for an answer, so you do
  not spend a weekend on something that will be declined. Cablefolio documents
  networks: monitoring, discovery, quoting, and dispatch are
  [out of scope](GOVERNANCE.md#what-it-will-not-become).
- For somewhere to start, look for the
  [good first issue](https://github.com/RandyNorthrup/cablefolio/labels/good%20first%20issue)
  label.

## Set up

You need Node.js 24 or newer and Git. A Cloudflare account is not needed:
everything runs on your computer.

```bash
git clone https://github.com/<you>/cablefolio.git
cd cablefolio
npm ci
npm run types              # types for the Worker's settings
npx playwright install chromium   # the browser the website is built with
npm run secrets:generate   # a login and keys for this computer only
npm run db:migrate:local   # a local database
npm run dev                # http://localhost:5173
```

Sign in with the username and password in `LOGIN.local.md`. For a full set of
example clients, run `npm run docs:seed`, which starts its own database.

On Windows, run the tests from a folder whose drive letter is in upper case
(`C:\…`). From `c:\` Vitest loads itself twice and every suite fails with
"Vitest failed to find the current suite".

## Make the change

[AGENTS.md](AGENTS.md) has the full rules, for people and AI agents alike.
The ones that matter most:

1. **Extend what is there.** Look for the code that already does the job in
   `shared/`, `worker/`, and `src/`. A second implementation of the same thing
   will not be merged.
2. **Test it where it runs.** `src/` in the `client` project, scripts and pure
   logic in `node`, the API in `worker` (a real Workers runtime with a local
   database), and whole journeys in `e2e/`. A new feature needs tests, and a
   bug fix needs a test that fails without it.
3. **Prove the test works.** For new behavior, add an entry to
   `scripts/red-drill.json`: a small defect that must turn the test red.
   `npm run drill -- --changed main` checks it. It edits files while it runs,
   so use a separate worktree.
4. **Fail out loud.** Code that cannot do its job says so. It does not return
   an empty result that looks like success.
5. **Say what changed** in the "Unreleased" part of
   [CHANGELOG.md](CHANGELOG.md), and correct any document the change makes
   wrong.

Write in US English. Every source file starts with the license line the others
have.

## Check it

```bash
npm run quality     # format, lint, types, dead code, tests, build, audit, duplication
npm run test:e2e    # the browser tests, which take over an hour
```

`npm run quality` also runs [gitleaks](https://github.com/gitleaks/gitleaks),
which has to be installed separately. If you cannot run something, say which
in the pull request. The same checks run there.

## Sign your commits off

Each commit needs a `Signed-off-by` line with your name and email:

```bash
git commit -s
```

It says that you wrote the change or have the right to submit it, in the words
of the [Developer Certificate of Origin 1.1](https://developercertificate.org).
A check on the pull request looks for it. Your work stays your copyright and
is licensed under the [AGPL-3.0](LICENSE), like the rest. There is nothing
else to sign.

If an AI tool wrote part of the change, say so in the pull request. You still
answer for all of it: read it, run it, and be ready to explain it.

## What a review checks

The maintainer reads the whole change and looks for these:

- It does what it says, and only that.
- The tests would fail if it were wrong.
- Every API route checks who is asking and which organization and client they
  may see. Every change of data has the cross-site check. All input goes
  through a shared Zod schema.
- Nothing secret reaches a log, an export, a report, an error message, or the
  offline copy.
- Text people see goes through the message catalog in `shared/i18n/`.
- It works by keyboard and with a screen reader, in both themes, on a phone
  and on a wide screen.
- No check was loosened to let it through. An exception to a lint rule has its
  reason beside it and a row in [docs/exceptions.md](docs/exceptions.md).
- A new dependency is needed, is maintained, has a license that fits, and is
  pinned to an exact version.

It is merged when the required checks pass and the review has nothing open.
Expect a first answer within two weeks. If you have heard nothing by then,
leave a comment.
