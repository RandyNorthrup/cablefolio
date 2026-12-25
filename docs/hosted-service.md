# The hosted service's settings

What turns an installation into a paid service: plans, terms, billing, and self
sign-up, and how to email its customers. [cablefolio.com](https://cablefolio.com)
runs with these. A self-hosted installation leaves them out and has every
feature ([Self-hosting](self-hosting.md)).

`wrangler.hosted.jsonc` holds the service's own configuration, plans included.
Deploy it by naming it:

```bash
CABLEFOLIO_CONFIG=wrangler.hosted.jsonc npm run deploy
```

Your own copy of these settings can go in `wrangler.local.jsonc` instead. The
Worker checks all of them when it starts, and a mistake stops it with a log
line that names the setting and never its value.

## Plans

Both are set, or neither.

| Setting       | What it holds                                                                                                                                                                                                |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `PLAN_TIERS`  | The plan matrix: for `free`, `starter`, `pro`, and `business`, the seats, features, storage, limits, and support target. A matrix whose tiers do not climb is refused.                                       |
| `PLAN_POLICY` | What the service publishes beside the prices: the price lock, the money-back days, how long an extended trial runs, the free migration help, and the support address. The Billing page and the guide say it. |

The installation's own organization, the one the first owner belongs to, has
no plan and no limits whatever these say.

## Terms of service

| Setting | What it holds                                                                                                                                                                                                                                                                                                                                       |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `TERMS` | What the service is offered under: `{"version":"2026-12-25","termsUrl":"https://…","dpaUrl":"https://…","privacyUrl":"https://…"}`. `version` is the day the terms in force are dated; the addresses are the terms of service, the data processing agreement, and the privacy policy, each `https://`. Unset, nobody is asked to agree to anything. |

With it set, each organization that has a plan agrees once, through an owner or
an admin who sees every client:

- Until then a page takes the place of the app, and the Worker refuses every
  change with `403 terms_required`. Reading, the client portal, a person's own
  account, and exporting and deleting the organization stay open, so that whoever
  does not agree can leave. The installation's own organization is never asked.
- When you publish new terms, set `version` to the day they apply from. The
  website's terms and data processing agreement show that day as their version,
  and every owner and admin sees a line above each page with the way to accept
  them. Nothing is refused meanwhile.
- The sign-up page says that the terms are asked for next, and the sign-in page
  links them.
- Checkout asks again, with a box to tick, and says that the plan renews until it
  is canceled. Stripe refuses that box until your account has a **Terms of
  service** address: set it in the Stripe Dashboard, in the public details of
  your business, before you set `TERMS` here.

Which version an organization accepted, and when, is on the organization. Who
accepted it, and from which address, is in its audit log as `terms_accepted`,
with every earlier version. The audit log is kept as long as the organization
is; deleting an organization deletes both.

## Self sign-up

| Setting       | What it does                                                                                                                                                                                     |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `SELF_SIGNUP` | `on` lets anyone create an account and an organization, on a 14-day Pro trial or the Free plan. It needs mail (`MAIL_FROM`). Without billing, a new organization has every feature and no limit. |

## Billing, through Stripe

Billing is off until the first three are set. One or two of the three alone
stop the Worker from starting.

| Setting                 | Where              | What it is                                                                                                                                                                                                                                                                                                                                                                                                  |
| ----------------------- | ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `STRIPE_SECRET_KEY`     | Secret             | A secret (`sk_`) or restricted (`rk_`) API key. A restricted key needs write access to Checkout Sessions, the Customer Portal, and Subscriptions, and read access to Invoices and Prices.                                                                                                                                                                                                                   |
| `STRIPE_WEBHOOK_SECRET` | Secret             | The signing secret (`whsec_`) of the webhook endpoint `https://<host>/api/billing/stripe`. Send it `checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.paid`, and `invoice.payment_failed`.                                                                                                                           |
| `STRIPE_PRICES`         | Configuration file | The Price id of each paid tier and interval, and of the field seat: `{"pro":{"month":"price_…","year":"price_…"},"field":{"month":"price_…"}}`. A tier with no Price is not offered. When a price changes, put the new id there and move the old one to `past` (`{"pro":{"month":"price_new","past":{"month":["price_old"]}}}`): subscribers stay on the Price they pay, which is known but no longer sold. |
| `STRIPE_AUTOMATIC_TAX`  | Configuration file | `on` has Stripe Tax work out and collect tax at Checkout.                                                                                                                                                                                                                                                                                                                                                   |

Set the Customer Portal up in Stripe to change the card, show invoices, and
cancel at the end of the period, and turn **switching plans** off there: the
portal cannot move a subscription that has field seats too, so **Billing** in the
app changes the plan itself, after showing what it costs. Canceling must stay on:
**Cancel subscription** in the app opens the portal at that page.

The Worker calls Stripe at a pinned API version. The tests never call Stripe:
they answer it with a stand-in (`test/billing/fake-stripe.ts`).

### The renewal reminder

US renewal laws ask for a reminder 25 to 40 days before a subscription goes on
for another year. The nightly run sends one 28 days before, when it reads the
subscription back from Stripe:

- It goes to each owner and organization-wide admin who has confirmed an email
  address, once for each renewal. It says the plan and how it is billed, the day,
  what it costs before tax for the seats paid for now, and how to cancel. The
  support address comes from `PLAN_POLICY`.
- For a yearly plan the day is the end of the period. For a monthly plan it is
  the anniversary of the day the subscription began.
- A subscription that is ending, on its trial, or not paid up gets none.
- It needs mail (`MAIL_FROM`). While no mail goes out nothing is recorded and
  each night tries again, up to the renewal itself. A mail that could not be sent
  is in the Worker's log as `renewal reminder mail not sent`; mend it within
  three days to stay ahead of the 25.
- One that went is in the organization's audit log as `renewal_reminder_sent`,
  with the day and how many people were told.

The link in it opens **Billing** at the address the organization's manager last
went to Stripe from.

## Service notices

Settings, Platform is for the owner and the admins of the installation's own
organization, except an admin limited to one client. Under Service notices they
email every other organization about the service: new terms or prices, a new
subprocessor, planned maintenance, a security matter, or something else. It
needs mail (`MAIL_FROM`).

1. Choose **Write a notice**, say what it is about, and write a subject and a
   message. The message is plain text. Line breaks are kept, and web addresses
   stay text.
2. **Send me a test** mails it to you alone, at your confirmed address.
3. **Continue** asks you to confirm how many people and organizations it goes
   to. After that it cannot be changed or called back.

A notice goes to the owners of every other organization, and to its admins
unless they are limited to one client. It goes only to a confirmed email
address. Someone who manages several organizations gets one mail that names each
of them. The form also says how many organizations have nobody with a confirmed
address: a notice does not reach those, so tell them another way.

The job that runs every five minutes sends up to 50 mails a run. A mail that is
refused is tried again after 15 minutes, 2 hours, and 25 hours, and then counts
as failed. If a run stops halfway, the mail it was sending counts as failed
rather than risk a second copy. The list shows how many are sent, waiting, and
failed, but not whose failed.

The notice and its counts are kept for good, as your record of what you told
customers and when. Which accounts it went to is kept only while those accounts
exist, and no email address is stored with it. Sending one is an entry in the
installation's own audit log.

## Keeping what the service promises

The [pricing page](https://cablefolio.com/pricing/), the
[terms](https://cablefolio.com/terms/), and the
[data processing agreement](https://cablefolio.com/dpa/) make promises that the
code does not keep by itself. These are the steps for each.

**Money back.** A customer asks within 60 days of the first yearly payment, once
for each organization.

1. In Stripe, find the customer by the billing email address, and check the date
   of the first yearly invoice.
2. Refund that payment in full, and every payment for a seat or a change of plan
   since. Choose **Requested by customer** as the reason.
3. Cancel the subscription immediately, without proration. The webhook makes the
   organization read-only at once, and its data is kept 30 days from then.
4. Write back with the amount and how to export, under **Settings**, then
   **Organization**.

**A price rise.** Nobody's price changes in the first 24 months, a founding
organization's never does, and nobody's changes twice in 12 months.

1. Make the new Price in Stripe, at most 5% above what the subscriber pays. Put
   its id in `STRIPE_PRICES`, and move the old id to `past`.
2. At least 90 days before, send a [service notice](#service-notices) with the
   old price, the new one, the date, whom it concerns, and how to cancel.
3. On the date, move the subscription to the new Price in Stripe, without
   proration. The email the app sends 28 days before a renewal then says the new
   amount.

**A new subprocessor, or changed terms.** Send a service notice at least 30 days
before it applies. For a subprocessor, change the page on the website in the same
week. For the terms or the data processing agreement, put the new text in the
notice, and on the day it applies deploy it with the website, and the app with
that day as `version` in `TERMS`. If somebody objects and cancels, refund the
unused part of what they paid in advance.

**Moving in.** A yearly plan of 5 or more staff seats gets up to 4 hours of help
with bringing records over. Agree on a time by email, have the customer make the
export from their old tool, and use the importers in their own workspace, on a
guest or staff account that they create and remove.

**A security incident.** The clock starts when you become aware of it, not when
it is confirmed.

1. Stop it: revoke the token, key, or session involved, or turn the service off.
2. Write down when you learned of it, what you know, and what you did, and keep
   adding to it. Save the logs before they expire.
3. Work out from the audit logs and the Worker's logs which organizations and
   what kinds of data it touched.
4. Within 72 hours, and sooner if you can, email the owners and admins of each
   one, or send a service notice if it touched everybody: what happened, what
   data, what has been done, what they can do, and whom to ask. Send what you
   know and follow up; do not wait for the full picture.
5. Look up which laws ask you to tell people or an authority about your own
   account and billing data.
6. When it is over, fix the cause in public, with a test, and publish a security
   advisory if the code was at fault.

**Closing the service.** Send a service notice 90 days before, stop new sign-ups
and renewals, refund the unused part of what was paid in advance, and leave
export working to the last day.

## The public website

The website, its help center, and its forms are a second Worker, in `site/`.
[site/README.md](../site/README.md) covers it.
