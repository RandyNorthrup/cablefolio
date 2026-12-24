# Copilot instructions

Follow [AGENTS.md](../AGENTS.md) in full. The rules that matter most:

- Look for the code that already does the job, and extend it.
- No magic values, no dead code, no silent fallbacks. An exception to a lint or
  type rule has its reason beside it and a row in `docs/exceptions.md`.
- New behavior has a test in the project where the code runs, and a red drill.
- Never weaken a check. `npm run quality` must pass.
- Every API route checks the session, the organization, and the client. Every
  change has the cross-site check. Stored passwords leave only through a reveal
  route.
- Words on screen go through `shared/i18n/`. Relative imports carry their `.ts`
  or `.tsx` extension.
- Correct any document the change makes wrong, and add to `CHANGELOG.md`.
