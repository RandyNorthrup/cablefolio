# Privacy policy

This policy says what the Cablefolio website at cablefolio.com, and the hosted Cablefolio service, collect about you, why, how long it is kept, and who else handles it. The notice for people who use the app through somebody else's account — a client's portal sign-in, or someone opening a shared report — follows it, under "In the Cablefolio app".

## Who we are

The website and the hosted Cablefolio service are run by {{SITE_OWNER}}, an individual in the United States. For anything in this policy, write to {{SUPPORT_EMAIL}} or use the [support page](/support/). {{POSTAL_ADDRESS}}

Cablefolio is open source, and other people run copies of their own. We have no part in those copies and see nothing in them. Ask the people who run one about the data in it.

## What the website collects

Reading the website needs no account and sets no cookie. Visits are counted as totals (see Analytics below). The website stores personal information only when you send it.

- **Early access.** When you join early access, we keep the email address you give and, if you add them, your company and your role, with the time you asked. We use them to tell you when the service opens and about your early access, and for nothing else. They are deleted {{FORM_RETENTION_MONTHS}} months after you last asked, or sooner if you ask us to.
- **Support and contact messages.** When you write to us through the contact form, we keep your name, your email address, the topic you chose, and your message, with the time it arrived, so we can answer and follow up. They are deleted after {{FORM_RETENTION_MONTHS}} months, or sooner if you ask us to.
- **"Was this helpful?"** An answer on a help article stores the article and yes or no, with the time. Nothing about who answered is stored.
- **Stopping abuse.** To limit how often one network can send the forms, each form request records a one-way hash of the sender's IP address with the time. The address itself is never stored, and these records are deleted after {{RATE_ROW_RETENTION_HOURS}} hours.

A copy of each early-access request and contact message is emailed to our own inbox so we see it promptly. When you ask us to delete one, we delete that copy too.

## Spam protection

The early-access and contact forms are protected by Cloudflare Turnstile, which checks that a person, not a script, is sending them. To do that, Cloudflare processes information about your browser and device. It does this for us, and also for itself to get better at telling people from scripts, as its [Turnstile privacy addendum](https://www.cloudflare.com/turnstile-privacy-policy/) describes. Turnstile runs only on those two pages.

## Analytics

Every page of the website counts visits with Cloudflare Web Analytics, which does not use cookies or local storage and does not follow you across sites. It records which pages are visited, where visitors came from, and the browser, device type, and country, as totals. No analytics or advertising cookies are ever set.

We do not track you across other websites, and nobody else does so through ours. So the website does not change what it does when your browser sends a Do Not Track signal.

## Cookies and what your browser keeps

The website sets no cookies, and the hosted app sets only the ones that signing in needs (`pm_session`, `pm_mfa`, and `pm_oidc`). If you choose a light or dark theme with the theme button, your browser remembers that choice in its local storage, on your device only. The website stores nothing else there. The app keeps more, as its own notice below says. See the [cookie notice](/cookies/) for the full list.

## Server logs

The website's server writes one line for each form request: the time, the address asked for, the answer it gave, how long it took, and Cloudflare's request id. The line never includes your IP address, your name, your email address, or your message. Cloudflare, which hosts the website, also processes IP addresses to deliver pages and protect the site from attacks.

## If you have an account on the hosted service

{{HOSTED_STATUS}} This is what it keeps about the people on a customer's own team:

- **Your account:** your name, email address, username, role, and profile picture if you add one. Your password is kept only as a salted, slow hash, and the secret of a second factor is encrypted.
- **If you sign in with Google or Microsoft:** your name, your email address, and an identifier for your account, which that company sends us. We use them only to sign you in and to fill in your account.
- **Signing in and security:** each session, with its times, your IP address, and your browser's description of itself; and an audit log of what was done in your organization, by whom, and from which address.
- **Agreeing to the terms:** who accepted them for the organization, when, and which version.
- **Paying:** the plan, the seats, and the state of the subscription. Card details go to Stripe and never reach us.
- **Writing to us:** your messages to support.

We use these to provide the service and take payment (to carry out our agreement with your organization), to keep it secure and prevent abuse (our legitimate interest, and yours), to send the notices the agreement calls for, and to keep the records that tax law requires. We make no decision about you by automated means alone.

An account is kept until an owner or admin removes it, and what the audit log says it did stays until the organization is deleted. When an organization is deleted, its records and its audit log go, and so does the account of each person who belongs to no other organization. The [data processing agreement](/dpa/) says how, and what remains for a while. Billing records are kept for as long as tax and accounting law requires.

What your team writes into its workspace is your organization's. We handle it only for them, under the data processing agreement.

## Who else handles it

Nothing is sold, and nothing is shared for advertising. Cloudflare hosts the website, stores the form submissions in its database service, delivers the notification emails, and runs Turnstile and Web Analytics.

The hosted Cablefolio service works with these companies, as the [subprocessors list](/subprocessors/) describes:

- **Cloudflare** — hosting, database (D1), file storage (R2), PDF reports, sending email, and security.
- **Stripe** — checkout, billing, invoices, and tax on paid plans.
- **Google and Microsoft** — signing in, only for a person who chooses to sign in with one of them.
- **Mapbox** — finding a property's address on a map, and the map picture.

We also disclose information where the law requires it, and would pass it on to whoever takes over the service, after telling you.

All of this is run from the United States, and Cloudflare handles requests at data centers around the world. If you are somewhere else, your information is processed in the United States.

## Your rights

You can ask to see what we hold about you, to get a copy, to have it corrected or deleted, or to object to how we use it, and you can leave early access at any time. Write to {{SUPPORT_EMAIL}}. We answer within 30 days, and never treat you worse for asking. We may ask you to confirm the email address first. Depending on where you live, you may also have the right to complain to a data protection authority.

If your account belongs to an organization, ask its owner or admin first, since they decide what is in it.

## Children

The website and Cablefolio are for businesses and are not directed at children.

## Changes

When this policy changes, the new version is published here with its date. If a change matters to people with an account, we email the owners and admins of each organization before it applies. Earlier versions are in the [public history of the source code]({{SOURCE_URL}}/commits/main/site/content/legal/privacy.md).
