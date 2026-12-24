# Claude Code

Follow [AGENTS.md](AGENTS.md) in full. This file adds only what is specific to
Claude Code.

- Run `npm run quality` before proposing a commit, and report what it said. If
  something failed or was skipped, show the output.
- Do not print `.dev.vars` or `LOGIN.local.md` into the conversation.
- Do not change global Claude memory, `~/.claude`, or editor settings from this
  project without being asked to.
- Commit messages have an imperative subject, a body that explains why, a
  `Signed-off-by` line for the person who takes responsibility for the change,
  and a `Co-Authored-By` line that names the model that did the work.
