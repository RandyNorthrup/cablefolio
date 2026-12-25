# The hosted service's settings

What turns an installation into a paid service: plans, billing, and self
sign-up. [cablefolio.com](https://cablefolio.com) runs with these. A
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

## The public website

The website, its help center, and its forms are a second Worker, in `site/`.
[site/README.md](../site/README.md) covers it.
