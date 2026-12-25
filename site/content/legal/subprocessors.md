# Subprocessors

This page lists the companies that handle data for the hosted Cablefolio service and this website. If you run Cablefolio yourself, none of this applies to your copy: you choose the providers. It goes with our [privacy policy](/privacy/) and [data processing agreement](/dpa/).

## Subprocessors of your workspace data

These companies handle the documentation your organization records, for us:

- **Cloudflare, Inc. (United States, with a worldwide network)** — Runs the app, stores its database (D1) and its photos and files (R2), makes PDF reports (Browser Run), sends the service's email (Email Service), and protects it from attacks.
- **Mapbox, Inc. (United States)** — Finds a recorded property's address on a map, and draws map pictures with markers for photos that carry a location. It is sent addresses and positions, never names, logins, photos, or files.

## Other companies the service works with

These handle no workspace documentation for us. Each decides for itself how it handles what it receives, under its own privacy policy:

- **Stripe, LLC (United States)** — Takes payments, and keeps the invoices and the billing portal. It receives the billing contact's email address, the payment details typed into its own pages, the organization's id, and the number of seats. Nothing is sent to Stripe until an owner or admin goes to subscribe.
- **Google LLC (United States)** — Signs in a person who chooses Google.
- **Microsoft Corporation (United States)** — Signs in a person who chooses Microsoft.

## This website

Cloudflare also hosts this website, stores what its forms send, checks the forms for spam with Turnstile, and counts visits with Web Analytics, which uses no cookies.

## Email

Cloudflare delivers the service's email: links that confirm an address, password resets, invitations, billing and service notices, deletion notices, backup failures, and the expiry digest for people who turn it on. There is no separate mail provider.

## Destinations you choose

These are yours, not subprocessors of ours:

- **Backup buckets** — your own S3-compatible or Cloudflare R2 bucket, if you turn on nightly encrypted backups.
- **Webhooks** — the addresses your organization registers to be told of changes to its records and of audit log entries.
- **AI clients** — read-only tools your team connects with its own API tokens.

## Changes to this list

We update this page and email the owners and admins of every organization at least 30 days before a new subprocessor starts to handle workspace data. The [data processing agreement](/dpa/) says what you can do if you object. Questions go to {{SUPPORT_EMAIL}}.
