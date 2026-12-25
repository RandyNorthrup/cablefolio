# Cookie notice

Cablefolio sets **only the cookies that signing in needs**. Neither the public website nor the hosted application sets advertising, analytics, social-media, or cross-site tracking cookies.

## On the public website

- **Cookies:** Reading `cablefolio.com` sets no cookies.
- **Local storage:** If you toggle the light or dark color theme, your browser stores that choice locally on your device so the next page matches.
- **Analytics:** Cloudflare Web Analytics runs on every page and counts page views as totals, without cookies, local storage, or cross-site identifiers.
- **Spam protection:** Only the early-access and contact support form pages load Cloudflare Turnstile to verify submissions are sent by a person rather than an automated script.

## In the Cablefolio app

All three cookies are marked `HttpOnly` and `Secure`, so page scripts cannot read them and they are sent only over HTTPS. `pm_session` and `pm_mfa` are `SameSite=Strict`. `pm_oidc` is `SameSite=Lax`, so that the provider can send you back:

- **`pm_session`** — Strictly necessary authentication cookie identifying your active signed-in session. Expires after {{SESSION_IDLE_TIMEOUT_DAYS}} days of inactivity or {{SESSION_MAX_AGE_DAYS}} days from sign-in, whichever comes first, and is cleared immediately when you sign out.
- **`pm_mfa`** — Strictly necessary short-lived cookie present only during the brief window between password or single sign-on sign-in and completing your second-factor verification code.
- **`pm_oidc`** — Strictly necessary short-lived cookie binding the cryptographic state and PKCE verifier during a Google or Microsoft OpenID Connect sign-in redirect; cleared immediately when the callback completes.

## Browser storage used by the app

The app also keeps some things on your own device. None of it is used for tracking:

- **Display and working choices (`localStorage`)** — the theme, the side panel, starred and recent places, saved views, and your last label and report choices.
- **A language choice for one tab (`sessionStorage`)** — kept until you close the tab.
- **Offline copies (Cache storage and IndexedDB)** — a copy of the app itself, the properties you keep offline with their contacts, photos, and files, and the changes waiting to be sent. Stored logins are never kept there. Signing out deletes the offline copies.

## On Stripe's pages

Paying for a plan, and managing the subscription, happens on Stripe's own pages. Stripe sets its own cookies there, as its [cookie policy](https://stripe.com/legal/cookies-policy) says.

## Managing cookies

Because every cookie Cablefolio sets is strictly necessary to keep you signed in securely, blocking them in your browser settings prevents signing in to the hosted app or client portal. Browsing the public website and documentation requires no cookies at all. For questions, see the [privacy policy](/privacy/) or write to {{SUPPORT_EMAIL}}.
