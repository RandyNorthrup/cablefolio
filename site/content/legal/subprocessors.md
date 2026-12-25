# Subprocessors

This page lists the third-party service providers ("subprocessors") that process data for us to run the Cablefolio website and the hosted service. If you run Cablefolio yourself, none of this applies to your copy: you choose the providers. This list goes with our [privacy policy](/privacy/) and [data processing agreement](/dpa/).

## Core infrastructure

- **Cloudflare, Inc. (United States / global edge network)** — Hosts the public website and application Workers, stores relational data in Cloudflare D1 and binary files (photos, attachments, logos, signatures) in Cloudflare R2, renders PDF reports with Browser Rendering, sends the service's email with Cloudflare Email Service, provides DDoS mitigation and TLS termination, runs Turnstile spam checks on the website's forms, and counts visits to `cablefolio.com` with cookieless Web Analytics.

## Billing

- **Stripe, Inc. (United States / global)** — Processes subscription checkouts, recurring seat billing, proration previews, invoices, customer billing portal sessions, and optional tax calculation (Stripe Tax) for paid plans. Stripe receives billing contact details, payment methods, organization identifiers, and seat counts; it never receives network documentation, photos, files, or stored device credentials. Free plans without a subscription do not send customer payment records to Stripe.

## Optional single sign-on providers

The following identity providers process sign-in requests **only** when a user explicitly chooses to link or sign in with that provider using OpenID Connect (`openid email profile`):

- **Google LLC (United States / global)** — Sign in with Google.
- **Microsoft Corporation (United States / global)** — Sign in with Microsoft (personal and Entra ID work accounts).

## Mapping

- **Mapbox, Inc. (United States / global)** — Optional geocoding of recorded property addresses and rendering of static property map images with markers for photos that carry a location.

## Email

Cloudflare, above, delivers the service's email: sign-up verification, password resets, invitations, deletion notices, notices about the service, backup failures, and the expiry digest for people who turn it on. There is no separate mail provider, and no marketing mail.

## Customer-configured destinations (not subprocessors)

Destinations configured directly by your organization are controlled by you, not engaged by us as subprocessors:

- **Scheduled backup buckets** — Your own S3-compatible or Cloudflare R2 bucket when you enable nightly encrypted backups in Settings.
- **Outbound webhooks** — HTTPS endpoints your organization registers to be told of changes to your records and of audit log entries.
- **MCP AI clients** — Read-only external tools your team connects using your own scoped bearer API tokens.

## Changes to this list

Before authorizing a new subprocessor to handle hosted workspace data, we update this page and give organization owners at least 30 days' advance notice so you can review or object under the [data processing agreement](/dpa/). Questions go to {{SUPPORT_EMAIL}}.
