# The hosted service's settings

What turns an installation into a paid service: plans, billing, and self
sign-up, and how to email its customers. [cablefolio.com](https://cablefolio.com) runs with these. A
self-hosted installation leaves them out and has every feature
([Self-hosting](self-hosting.md)).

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
app changes the plan itself, after showing what it costs.

The Worker calls Stripe at a pinned API version. The tests never call Stripe:
they answer it with a stand-in (`test/billing/fake-stripe.ts`).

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

## The public website

The website, its help center, and its forms are a second Worker, in `site/`.
[site/README.md](../site/README.md) covers it.
