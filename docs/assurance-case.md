# Assurance case

Why it is reasonable to trust Cablefolio with network records and passwords,
and where that trust stops. This page makes the argument. The controls
themselves are listed in the [security model](security-model.md), and the
threats to an installation shared by several organizations in the
[multi-tenant security review](security-review.md).

**The claim:** a person sees and changes only what their account, role,
client, and organization allow; and a stored secret is readable only by
somebody allowed to reveal it, through an action that is written down.

The argument was made by the maintainer, with AI tools. No outside firm has
tested it.

## Who might attack it

| Who                                                                 | What they want                           | What stands in the way                                                                           |
| ------------------------------------------------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------ |
| A stranger on the internet                                          | A way in, or a client's records          | Sign-in, lockouts, quotas, links that are 256-bit secrets and expire                             |
| A member of another organization on the same installation           | Somebody else's records                  | One guard places every record in its organization before a route runs; database triggers back it |
| An account that should see less: one client, a portal, a field seat | More than its share, or stored passwords | Role and scope checked on the Worker for every route, not in the browser                         |
| Another website open in the same browser                            | To act as the signed-in person           | A same-origin check on every change, and a cookie that is not sent across sites                  |
| Somebody who finds a phone, or a leaked API token                   | Whatever it can reach                    | No secrets in the offline copy; sessions and tokens can be ended from elsewhere                  |
| Somebody with a copy of the database or a backup                    | Stored passwords                         | Encrypted with a key that is in neither                                                          |
| Somebody who tampers with a dependency or a build                   | To run code in every installation        | Pinned versions, few install scripts, signed release records                                     |

## Where trust changes hands

```mermaid
flowchart LR
  B["Browser<br/>not trusted"] -->|"1 · every request"| W["Worker"]
  T["API token or AI client<br/>not trusted"] -->|"1 · every request"| W
  V["Visitor with a link<br/>not trusted"] -->|"2 · one record"| W
  F["Imported file<br/>not trusted"] -->|"3 · rows"| W
  W -->|"4 · bound parameters"| D[("D1 and R2")]
  W -->|"5 · https"| X["Stripe, Google, Microsoft,<br/>Mapbox, webhooks, backup bucket"]
  K["Worker secrets"] --> W
```

1. **Into the API.** Nothing the browser or a token says about who it is or
   what it may do is believed. The Worker looks up the session or token,
   finds the record's organization, client, and property, and refuses before
   the route's own code runs. A route that no list covers is refused.
2. **A share link or a one-time link.** The secret in the address opens one
   report or one login, for a limited time.
3. **Imported files.** They are read in the browser with limits on size and
   entries. The Worker checks every row again, and it waits for a person to
   accept it.
4. **Into storage.** Every query uses bound parameters. Secrets are encrypted
   before they are written, each tied to its own row.
5. **Out to other services.** Only to fixed hosts, or to an https address that
   a manager entered. Replies are checked: signatures on Google, Microsoft,
   and Stripe messages, and size limits on the rest.

## Which design principles it follows

| Principle                | How it shows                                                                                                                                          |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Keep it simple           | One Worker, one database, one bucket. One place each for sign-in, scope, input checks, and escaping                                                   |
| Refuse by default        | A route needs a session unless it is on a short list. A missing key, an unknown route, or a value that does not parse is an error, never a quiet pass |
| Check every time         | Rights are looked up on each request, so taking a role or a session away works at once                                                                |
| Do not rely on secrecy   | All of the code is public. What is secret is keys, and they can be changed                                                                            |
| Separate the powers      | A token cannot reveal a stored password, manage accounts, or make links. Revealing takes a manager or a granted seat, and is recorded                 |
| Least privilege          | Roles, a limit to one client, read-only tokens, field seats. Each CI job gets only the permissions it needs                                           |
| Share little             | Each organization has its own encryption key and its own rows. Each signed-in account has its own offline database                                    |
| Make the safe way easy   | Strong passwords are checked while they are typed, and secrets are hidden until asked for                                                             |
| Accept known values only | Shared schemas say what is allowed, and everything else is refused                                                                                    |

## How common weaknesses are countered

By the [OWASP Top 10](https://owasp.org/Top10/) (2021).

| Weakness                          | What counters it                                                                                             | What would notice if it broke                                        |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------- |
| Broken access control             | The guard in `worker/http/client-scope.ts` and `worker/db/ownership.ts`                                      | `test/isolation.test.ts` tries the API's routes across organizations |
| Cryptographic failures            | AES-256-GCM and HMAC-SHA-256 from the platform's Web Crypto; no cipher of its own                            | `test/platform-s4.test.ts`, `test/key-rotation.test.ts`              |
| Injection                         | Bound parameters, React's escaping, one escaper for HTML reports, a strict content security policy           | Lint rules, semgrep, CodeQL, and the report tests                    |
| Insecure design                   | This page, and the [review](security-review.md) behind it                                                    | Red drills: planted defects that must turn tests red                 |
| Security misconfiguration         | Settings are checked at start; headers are set in one place                                                  | `scripts/smoke.sh` checks a live installation                        |
| Vulnerable components             | Exact versions, an audit in every check and weekly, Dependabot                                               | The audit fails the check                                            |
| Identification and authentication | Slow salted hashes, lockouts, a second factor, sessions that can be ended                                    | The sign-in, session, and second-factor tests                        |
| Software and data integrity       | Actions pinned by commit, a lock file, checksums and signed provenance on releases                           | The release job builds twice and compares                            |
| Logging and monitoring            | An audit log that no route can edit, and a request id on every reply                                         | The audit tests                                                      |
| Server-side request forgery       | Fixed hosts, or https addresses with private and local ranges refused, and no redirect followed for webhooks | The webhook and backup tests                                         |

## Where the argument is weakest

- **One person wrote and reviewed all of it.** Automated checks do not replace
  a second reader.
- **Whoever controls the Cloudflare account controls everything**, the
  encryption key included.
- **Passwords are hashed with fewer rounds than OWASP advises**, because the
  platform sets a ceiling. The [security model](security-model.md) gives the
  number and what makes up for it.
- **A webhook or backup address is checked by its text.** A public name that
  resolves to a private address would pass. Workers cannot reach a private
  network that way, and that rests on Cloudflare.

If you find a hole in this, [tell us privately](../SECURITY.md).
