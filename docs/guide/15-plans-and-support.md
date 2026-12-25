<!--plans-->

# Plans and support

What each plan includes, what {{APP_NAME}} promises about prices and your data, and how to get help when you need it.

## The plans

These are the plans of the hosted service. {{APP_NAME}} is also open source: anybody can run it on their own Cloudflare account, with every feature on and no plan. See the [self-hosting guide](https://github.com/RandyNorthrup/cablefolio/blob/main/docs/self-hosting.md).

Every plan has the whole record: clients and properties, rooms, racks, devices, ports and links, cable runs and their test results, floor plans, topology, photos and files, checklists, work orders, reports, labels and QR codes, offline use, the template gallery and the sample client, the expiry digest, and Google and Microsoft sign-in. Every plan also imports spreadsheets, NetBox, Microsoft 365, Google Workspace, HaloPSA, and Syncro files, and passwords from 1Password, Bitwarden, Keeper, LastPass, or a spreadsheet.

The paid plans take any number of staff seats, each paid for at the plan's price per seat, and differ in how much they store, how fast support answers, and the extra features below. Each plan's price per seat is on **Billing**, read from the payment provider.

- **Free**: {{STAFF_SEATS_FREE}} staff seat, {{PROPERTIES_FREE}} properties, {{STORAGE_FREE}} of photos and files, and {{SHARE_LINKS_FREE}} live share link. Its reports say "Made with {{APP_NAME}}". Nothing to pay, and no end date.
- **Starter**: {{STAFF_SEATS_STARTER}} staff seats, {{PROPERTIES_STARTER}} properties, {{STORAGE_STARTER}}, {{SHARE_LINKS_STARTER}} live share link, importing from IT Glue, Hudu, and Passportal, and nightly backups to your own S3 or R2 bucket.
- **Pro**: everything in Starter, plus any number of share links, field seats, the client portal, one-time links and credential requests, API tokens and webhooks, connecting an AI client (the MCP server), report branding, custom asset types, checklist templates, and {{STORAGE_PRO}}. A trial runs on Pro, with {{TRIAL_SEATS_PRO}} staff seats.
- **Business**: everything in Pro, plus guest passes for subcontractors, sealed audit snapshots, exporting the audit log, credential exposure reports, trusting Google's and Microsoft's own second factor, deletions kept 90 days, and {{STORAGE_BUSINESS}}.

**Billing** compares the plans side by side under **Compare the plans**, with your own plan marked.

## Start free, or on a trial

Where sign-up is open, choose **{{TRIAL_DAYS}}-day Pro trial** or **Free plan** under **Start on** when you create an account. The same choice applies if you sign up with Google or Microsoft.

A trial needs no card. {{POLICY_TRIAL_EXTENSION}} On **Billing**, press **Extend the trial**.

When a trial ends without a subscription, the organization moves to the Free plan by itself, as long as it fits the Free plan's {{STAFF_SEATS_FREE}} staff seat and has no field seats. Nothing is deleted: properties and files beyond the Free plan's limits stay, and can still be read and exported; you just cannot add more. If more people are in the organization than the Free plan has seats, it is read-only until an owner or admin subscribes, or removes people in **Accounts** until it fits.

## Field seats

A field seat is for a technician who captures on site and configures nothing. It costs less than a staff seat, is billed as its own line, and comes with Pro and Business.

A field technician can read the whole map, and can:

- take photos, caption them, and mark up the ones they take (a photo already filed stays as it is);
- add cable runs and their test results;
- add devices found on site and fill in their facts, and tag them with NFC;
- start a checklist, check its steps, and have it signed off;
- walk a property and mark what is still there;
- work offline, and send it all when back in signal.

A field technician cannot delete or move anything, change settings, see billing, make API tokens, export the organization's data, or manage accounts. An API token someone made before moving to a field seat keeps working, but can do only what a field seat can, and no longer connects an AI client. They see that logins are stored but cannot reveal them, unless an owner or admin turns on **May reveal stored secrets** when editing their account. Every reveal is in the audit log.

To add one, invite them by email in **Accounts** and choose the **Field** role. When every field seat the subscription pays for is taken, the invitation shows the price of one more first; press **Buy the seat and send**. Removing a field technician, or revoking their invitation, gives the seat back from the next renewal, with no refund for the rest of the period.

## Storage

Storage is pooled across the organization. On a paid plan it is a set amount for each staff seat the organization pays for, shared by everyone: {{STORAGE_STARTER}} on Starter, {{STORAGE_PRO}} on Pro, and {{STORAGE_BUSINESS}} on Business. The Free plan has {{STORAGE_FREE}} in all. When the organization reaches its storage, uploads are refused until something is deleted or the plan grows; what is stored stays.

## What we promise

- **Price lock.** {{POLICY_PRICE_LOCK}} {{POLICY_FOUNDING}} {{POLICY_PRICE_SCOPE}}
- **Money back.** {{POLICY_MONEY_BACK}}
- **Moving in.** {{POLICY_MIGRATION_HELP}}
- **Your data.** If a payment fails, everything keeps working for {{BILLING_GRACE_DAYS}} days. After that, or when a plan ends, the organization is read-only: everything can still be read, reported, and exported, and the client portal keeps working. A canceled organization's data is kept {{BILLING_CANCELLED_KEEP_DAYS}} days, then deleted, after an email to its owner and admins.

## Get help

Start with this guide: every page covers one part of the app, with what to press and what happens.

How fast a person answers depends on the plan. These are targets we aim for, not guarantees. A business day is Monday to Friday, 9 to 5 Pacific time, except US federal holidays.

- **Free**: {{SUPPORT_FREE}}.
- **Starter**: {{SUPPORT_STARTER}}.
- **Pro**: {{SUPPORT_PRO}}.
- **Business**: {{SUPPORT_BUSINESS}}.

To write to support, use {{SUPPORT_CONTACT}}. Say what you were doing, and what you expected to happen. Never send a password or a stored login.

<!--/plans-->
