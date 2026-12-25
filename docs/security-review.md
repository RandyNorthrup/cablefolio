# Multi-Tenant Security Review & Penetration-Test Checklist

- **Product:** Cablefolio
- **Who did it:** the project's maintainer, with AI tools. No outside firm has reviewed or tested Cablefolio, and the penetration-test checklist in section 3 has not been worked through.
- **Review date:** 2026-12-05, corrected against the code on 2026-12-23
- **Scope:** What lets several organizations share one installation (migrations `0106–0112` and `0124–0129`): tenant isolation, sign-in with Google and Microsoft, Stripe billing and its webhooks, envelope encryption, full-archive export and deletion, the operator's endpoints and support grants, limits on open sign-up, field seats, read-only MCP, translated errors and HTML, and the public site (`site/`).
- **Not in scope:** Migrations `0130–0140` and what came with them, among them **guest passes** (`0136`, a page that takes uploads from people with no account), **audit snapshots** (`0137`), the handover pack, and the newer importers. A separate read of that code on 2026-12-23 found defects, which were fixed with a test each (`test/guest-passes.test.ts`, `test/snapshots.test.ts`, `test/handover.test.ts`), but the threat model below does not cover it.

---

## 1. Threat Model

### 1.1 Assets to Protect

| Asset                                                                                                       | Sensitivity | Storage & Protection                                                                                                                                                                                                                                                    |
| ----------------------------------------------------------------------------------------------------------- | ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Device credentials, access codes, vault entries, webhook secrets, backup bucket keys, one-time secret links | Critical    | AES-256-GCM ciphertext only under per-organization DEK (`e1.<v>.v1.<iv>.<ct>`), DEK wrapped by platform `CREDENTIAL_KEY` in `organization_keys`. Plaintext leaves only through the explicit audited reveal/one-time routes.                                             |
| User passwords & TOTP MFA secrets                                                                           | Critical    | Salted slow password hashes (`PBKDF2`); TOTP secrets encrypted at rest (`CREDENTIAL_KEY`). Never returned in API responses, exports, logs, or search indices.                                                                                                           |
| Session cookies (`pm_session`, `pm_mfa`, `pm_oidc`) & API bearer tokens                                     | High        | Cookies `HttpOnly` and `Secure`. `pm_session` and `pm_mfa` are `SameSite=Strict`; `pm_oidc` is `Lax`, so that Google's or Microsoft's redirect can come back with it. API tokens hashed at rest; session-only routes reject bearer tokens (`worker/auth/api-token.ts`). |
| Tenant network topology, floor plans, photos, attachments, reports, audit logs                              | High        | Segregated by `organization_id` on every organization-scoped table; R2 binary keys reachable only through tenant-guarded Worker routes.                                                                                                                                 |
| Platform billing state & Stripe secrets                                                                     | High        | `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` stored exclusively as Worker secrets. Subscription state mutated only from verified Stripe webhooks or server-side Stripe API responses.                                                                                |

### 1.2 Threat Surface & Mitigations

#### A. Cross-Tenant Data Leakage (IDOR / BOLA)

- **Threat:** A member of Organization A guesses or enumerates a UUID belonging to Organization B (direct route, nested entity, recycle bin entry, change revert, account-wide import batch, backup destination, digest unsubscribe, share link, photo, or attachment).
- **Controls:**
  - Single centralized scope/ownership guard (`worker/http/client-scope.ts`, `worker/db/ownership.ts`) resolves every record ID to `(clientId, propertyId, organizationId)` and fails closed for unlisted route groups.
  - Database-level SQLite triggers enforce `organization_id` immutability and prevent cross-organization foreign references (migrations `0107`, `0124–0129`).
  - `scopedPrepare` (`worker/db/scope.ts`) wraps tenant-wide reads (`loadExport`, backup archives, reports) in estate CTEs.
  - API routes carry a 404/403 cross-tenant isolation case in `test/isolation.test.ts` (including session-only `SESSION_CASES` prefixes for organization preferences, billing, keys, deletion, and support grants) plus `test/feature-tenancy.test.ts` and `test/billing-isolation.test.ts`.
- **Residual risk / known limit:** A username is one account across the whole installation, so choosing one can show that somebody already has it.

#### B. Authentication, Global Identity & OpenID Connect (SSO)

- **Threat:** Token forgery, cross-issuer confusion, CSRF/state replay on OIDC callback, automatic account takeover via unverified email, MFA bypass, or lockout by unlinking the last sign-in method.
- **Controls:**
  - Strict RS256 signature verification against provider JWKS, checking `iss`, `aud`/`azp`, `nonce`, and `exp` with bounded clock skew (`worker/auth/oidc.ts`).
  - One-time state + PKCE verifier bound to `HttpOnly` `pm_oidc` cookie (`worker/db/oidc-states.ts`, `worker/routes/oidc.ts`); replayed states rejected atomically via `changes > 0`.
  - Automatic linking to an existing password account requires **both** a provider-vouched email (`identity.vouched`) **and** a confirmed account email (`verified_at IS NOT NULL`).
  - Second factor (`mfaEnabled`) remains required after OIDC sign-in unless every organization the account belongs to holds the Business tier and explicitly enables `trust_provider_mfa`.
  - The first proof of an account's address, by its link or a password reset, removes the provider sign-ins and API tokens added before it, so an account someone else made for that address opens to them no more (`markEmailVerified`).
  - Unlinking the final provider is refused (`400`) if the account has no password.
  - Failed callbacks increment IP lockout counters (`login_attempts`); self-signup avoids account enumeration (identical `204` response for existing addresses).

#### C. Billing, Entitlements & Webhook Forgery

- **Threat:** Spoofed Stripe webhook granting Business tier, replayed or out-of-order stale events reverting cancellations, cross-tenant customer hijacking, bypassing seat caps or feature gates via bearer tokens/portal accounts/MCP.
- **Controls:**
  - `POST /api/billing/stripe` verifies HMAC-SHA256 `t.<raw body>` using `constantTimeEqual` (`worker/crypto/hmac.ts`) within `STRIPE_SIGNATURE_TOLERANCE_SECONDS` (5 minutes).
  - Event IDs recorded once in `stripe_events`; conditional updates (`WHERE billing_synced_at <= ?`) prevent out-of-order events from rolling back newer state.
  - Triggers prohibit billing the default installation organization. Customer/subscription IDs are uniquely indexed per organization and never reassigned across tenants.
  - `enforcePlan` (`worker/http/plan.ts`) guards all gated routes (including bearer tokens, portal users, and MCP endpoint `mcp_server`) with `402 tier_required`, `402 seat_purchase_required`, or `402 read_only`, and with `403 terms_required` for every write of an organization that has never accepted the service's terms (`TERMS`).
  - Nightly reconciliation cron repairs drift strictly _from_ Stripe.

#### D. Envelope Encryption, Export & Deletion

- **Threat:** Cross-tenant secret decryption, accidental plaintext leakage, silent fallback when `CREDENTIAL_KEY` is missing or rotated, or orphaned secrets/R2 files after organization deletion.
- **Controls:**
  - Each organization receives a dedicated AES-256-GCM DEK (`organization_keys`) wrapped by `CREDENTIAL_KEY`; ciphertexts carry versioned prefix `e1.<version>.v1.`.
  - Missing keys, malformed wrappers, or shredded organizations fail closed with `503 credentials_unavailable`.
  - Full-archive ZIP export (`GET /api/organization/export.zip`) streams `export.json`, `tables.json`, and `files/<key>`, explicitly **excluding** sealed credentials, password hashes, and session tokens.
  - Permanent deletion (14-day waiting period after typed name/slug confirmation; refused on default organization) destroys the organization DEK **first** (cryptographic shredding), deletes the organization's D1 rows in foreign-key order, purges its R2 objects, and leaves one `organization_purged` audit line with the organization's short name and id.
- The purge also deletes the sign-in account and profile picture of each member who belongs to no other organization. A member of another organization keeps the account.

#### E. Platform Operator Access & Support Grants

- **Threat:** Unaudited or unilateral operator browsing of customer network records or stored credentials.
- **Controls:**
  - Operator routes (`/api/platform/organizations`, `/:id`) return the organization's name and short name, plan standing, seat usage, aggregate counts, and, while a support grant is live, its reason and who gave it. They return none of the organization's records or secrets.
  - Service notices (`/api/platform/notices`) mail the owners and organization-wide admins of every other organization. The operator reads how many people and organizations a notice reaches and how many mails were sent, are waiting, or failed, never who they are. The message is escaped in the mail, and each notice is an audit entry in the operator's own log.
  - Diagnostic inspection (`/:id/support`) requires an active, unrevoked, unexpired support grant created by the tenant's own owner/admin (`support_grants`), is strictly read-only, never reveals credentials, and writes an append-only `support_access_viewed` event into the tenant's own audit log.

#### F. Open Sign-Up Abuse & Injection

- **Threat:** Automated spam sign-ups, disposable-mail trial farming, email bombing, XSS in server-rendered HTML or translated messages, SQL injection, CSRF.
- **Controls:**
  - Disposable email domain blocklist (exact and subdomain match) evaluated before sending verification mail (`worker/routes/signup.ts`).
  - Layered hourly rate limits on sign-up per IP (10), address (3), domain (15), and common webmail domain (60).
  - Unverified tenant managers cannot invite members, create share links or guest passes, or send one-time secret links while `SELF_SIGNUP=on`.
  - All inputs validated via shared Zod schemas (`shared/schemas/`); all SQL queries parameterized; all Worker HTML documents escape interpolated values (`escapeHtml`), send a `Content-Security-Policy`, say `noindex` (a meta tag, and also an `X-Robots-Tag` header on shared reports, one-time links, guest pages, and tag pages), and never construct raw HTML from translated user text.
  - State-changing session routes require a same-origin request, by `Sec-Fetch-Site` or `Origin` (`csrfProtection` in `worker/http/middleware.ts`), beside the `SameSite=Strict` session cookie; Worker locale resolution is strictly per-request (`c.get('locale')`) with zero shared mutable state.

#### G. Field Seats & API Tokens / MCP

- **Threat:** Capture-only field technician escalating to delete records, modify billing, export estate, or reveal secrets; reusing a pre-existing API token after being moved to a field seat.
- **Controls:**
  - Shared canonical allowlist (`shared/field-seat.ts`, `fieldSeatMay`) enforced both server-side on every request (session **and** bearer API token / MCP) and mirrored in UI affordances (`useMayWrite`).
  - An API token of any scope may read accounts and invitations and never change them (`bearerRefused`), so a leaked token cannot make an account, set a password, or take the ownership.
  - Secret reveals require explicit per-membership `reveal_granted` from a manager and write audited events.

---

## 2. Automated Security Controls & Evidence

| Control                                    | Mechanism                                                                                            | Scope                                                                                             |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Cross-tenant isolation suite               | `test/isolation.test.ts`, `test/feature-tenancy.test.ts`, `test/billing-isolation.test.ts`           | API routes, session-only prefixes, and the Stripe webhook                                         |
| OIDC & auth invariants                     | `worker/auth/oidc.test.ts`, `test/oidc.test.ts`, `test/signup.test.ts`, `test/organizations.test.ts` | Signature/claims/skew, state replay, cookie binding, linking, MFA, unlink guard, throttling       |
| Envelope encryption & purge                | `test/key-rotation.test.ts`, `test/platform-s4.test.ts`                                              | DEK wrapping, rotation, fail-closed `503`, crypto-shredding, R2 purge, support grant expiry/audit |
| Field seat boundaries                      | `test/field-seats.test.ts`                                                                           | Session + bearer token capture allowlist, reveal grant                                            |
| Mutation / red-drill guardrails            | `scripts/red-drill.json`                                                                             | Breaks a check on purpose and confirms that its test fails                                        |
| Static application security testing (SAST) | Semgrep (`p/ci`, `p/javascript`, `p/typescript`, `p/react`, `p/secrets`, `p/security-audit`)         | Every pull request and every push to the main branch, beside CodeQL                               |
| Secret scanning                            | `gitleaks git --redact --exit-code 1`                                                                | The full Git history, in the local quality gate and in CI                                         |
| Dependency vulnerabilities                 | `npm audit`, Dependabot, dependency review, weekly `audit.yml`                                       | An advisory of moderate severity or above fails the gate; versions are pinned exactly             |
| Secrets hygiene                            | `.dev.vars` / `LOGIN.local.md` gitignored; prod secrets only via `wrangler secret`                   | Never logged, exported, or committed                                                              |

---

## 3. Penetration-Test Checklist

Not yet worked through. It is here for whoever does it first.

Run against the **staging** Worker environment (with test-mode Stripe keys and staging OAuth apps — never against production customer data without written authorization):

- [ ] **Tenant isolation (horizontal escalation):** Create two tenant orgs (A and B). Replay every captured request from Org A (GET/POST/PATCH/PUT/DELETE across clients, properties, rooms, racks, items, drops, photos, attachments, R2 keys, notes, credentials, vault, share links, one-time links, import batches, backup destinations, recycle bin, change revert, audit CSV, exposure reports, support grants, key rotation, ZIP export, deletion) using Org B's session cookie and Org B's bearer API token. Confirm every call returns `403` or `404` with zero data leakage in body or timing differences.
- [ ] **Role escalation (vertical):** Repeat admin/owner routes (`PUT /api/organization/preferences`, billing checkout/portal, invitations, key rotation, support grants, export ZIP, deletion, role changes, credential reveal) as a regular `user`, a `field` seat (both session and pre-demotion API token), and a `client` portal account.
- [ ] **Session & token boundaries:** Send a valid bearer API token to every session-only route (`/api/organization/billing/*`, `/api/organization/preferences`, `/api/organization/terms`, `/api/organization/keys*`, `/api/organization/export*`, `/api/organization/deletion`, `/api/organization/support-grants*`, `/api/platform/*`, OIDC link/unlink). Confirm refusal (`401`/`403`).
- [ ] **CSRF protection:** Attempt state-changing cookie-authenticated requests from a cross-origin page, and with no `Sec-Fetch-Site` and a missing or foreign `Origin`. Confirm refusal.
- [ ] **OIDC callback attacks:** Test missing `pm_oidc` cookie, mismatched `state`, replayed authorization `code`/`state`, unsigned/`none`-alg ID token, wrong `iss`/`aud`/`nonce`, expired `exp`, and unverified provider email matching an existing account.
- [ ] **Stripe webhook attacks:** Send unsigned payload, wrong signing secret, timestamp > 5 minutes old/future, tampered raw body, duplicate `event.id`, out-of-order older `created` timestamp, and a customer ID targeting the default organization or another tenant.
- [ ] **Plan entitlement bypass:** On a Free or canceled/overdue read-only org, attempt to add a 4th property, 2nd share link, 2nd staff seat, upload past 2 GB, run IT Glue/Hudu/Passportal imports (including renamed CSV columns), create a backup destination, connect MCP, or mint an API token.
- [ ] **Support grant abuse:** Call `/api/platform/organizations/:id/support` without a grant, with a revoked grant, with an expired grant, and from a non-operator account. Verify valid grant access writes `support_access_viewed` into the tenant's audit log and reveals no stored secrets.
- [ ] **Credential encryption & shredding:** Confirm plaintext credentials never appear in SQLite rows, R2 exports (`export.zip`), search hits, HTML reports, webhooks, audit logs, or Worker stdout logs. After org deletion executes, verify DEK row is destroyed and ciphertext cannot be recovered.
- [ ] **Sign-up abuse & Turnstile:** Verify disposable domain rejection, per-IP/address/domain `429` limits, non-enumerating `204` responses, unverified-email invite/share blocking, and site form Turnstile token cross-action / cross-host rejection.
- [ ] **XSS / HTML / header injection:** Inject `<script>`, SVG event handlers, and formula payloads (`=CMD|...`) in device names, notes, floor-plan labels, article bodies, filenames, and `Accept-Language` headers; verify escaping in SPA, HTML reports, PDFs, photo galleries, emails, and CSV exports.
- [ ] **Security headers & indexing:** Confirm `CSP`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, and `Strict-Transport-Security` on app responses, `noindex` in the app's and the reports' HTML, and `X-Robots-Tag: noindex` on share, one-time link, guest, and tag pages, while public marketing pages on `site/` emit `index, follow`.
