# Data processing agreement

This agreement is part of the Cablefolio [terms of service](/terms/) between {{SITE_OWNER}} ("we", "us") and the organization that uses the hosted Cablefolio service ("you"). It says how we handle the personal data your organization records in its workspace. You accept it together with the terms.

It covers the hosted service only. If you run Cablefolio yourself, we process none of your data.

## Who does what

You decide what personal data goes into your workspace and why. For that data you are the controller, or you act for your own client, who is. We are your processor: we handle it only for you. Where the California Consumer Privacy Act applies, you are the business, or its service provider, and we are your service provider.

We are the controller of the data about your account itself, such as who signed up and what was paid. The [privacy policy](/privacy/) covers that.

You are responsible for having the right to record what you record, for telling the people concerned where the law says so, and for not recording data that the law gives special protection, such as health records or payment card numbers. Cablefolio is not made for it.

## What is processed

- **Purpose:** storing, showing, searching, reporting on, backing up, exporting, and deleting the documentation of networks and low-voltage installations, with the sign-in, security, and support that this needs. Nothing else.
- **How long:** while your organization uses the service, plus the {{BILLING_CANCELLED_KEEP_DAYS}} days after a paid plan ends, or the {{ORGANIZATION_DELETION_WAIT_DAYS}}-day wait after you ask for deletion, until deletion is complete.
- **Whose data:** your staff and field technicians, your clients' contacts, people with a client portal account, people who sign off work, guests you invite to add to a property, and people who open a shared report or a one-time link.
- **What data:** names, usernames, email addresses, telephone numbers, roles, profile photos, sign-in and audit log records (times, IP addresses, browser descriptions), service requests, and whatever your team puts in notes, photos, files, and encrypted logins.

## What we promise

- **Your instructions.** We process the data only on your documented instructions. These are this agreement, the terms, and what your people do in the app, the portal, and the API. If the law requires something else, we tell you first unless the law forbids it. If we think an instruction breaks data-protection law, we tell you at once.
- **No other use.** We do not sell or share the data, use it for advertising, or train machine-learning models on it. We do not keep, use, or disclose it for any purpose except the one above, or outside our direct relationship with you, and we do not combine it with personal data from elsewhere, except as the law lets a service provider do.
- **Confidentiality.** Only {{SITE_OWNER}} has access to the running service today. A custodian they trust holds recovery access for an emergency. Anyone else given access later will be bound to confidentiality first.
- **What we can see.** In the app, we see your organization's name, plan, and usage counts. Seeing more needs a support grant that an owner or admin makes under **Settings**, then **Organization**. A grant only reads, lasts at most {{SUPPORT_GRANT_MAX_HOURS}} hours, and every view under it is in your audit log. We also run the hosting account that holds the database, the files, and the keys, and could technically reach stored data there. We do so only to run, secure, or repair the service, or where the law requires it.
- **California.** Where the California Consumer Privacy Act applies, we follow it and give the data the protection it asks for. We tell you if we no longer can. You may then take reasonable steps to stop and put right any use you did not authorize.

## Security

We protect the data with the measures below, and may change them as long as the protection does not get weaker. The [security page](/security/) describes them.

- Each organization's data is kept apart in the database, files, exports, backups, webhooks, and API tokens, and automated tests check this on every change.
- Connections to the app, the API, webhooks, and backups use TLS.
- Stored device logins, access codes, vault entries, webhook secrets, backup credentials, and one-time secrets are encrypted with AES-256-GCM, each organization's under a key of its own that you can rotate.
- Passwords are stored only as salted, slow hashes. Any staff account can add a second factor from an authenticator app.
- Roles and per-client limits decide who can see and change what.
- An audit log, which the app never edits, records sign-ins, reveals of stored logins, key rotations, and support access.

No outside firm has audited or tested Cablefolio.

## Subprocessors

You allow us to use the subprocessors on the [subprocessors page](/subprocessors/). We have a written agreement with each that sets data-protection duties like the ones here, and we answer to you for what they do with your data.

We email your owners and admins at least 30 days before a new subprocessor starts to handle workspace data. If you object, you may cancel before then, and we refund the unused part of what you paid in advance.

## Helping you

- **Requests from people.** You can look up, export, correct, and delete personal data in the app yourself. If somebody writes to us about data in your workspace, we pass it on to you and do not answer for you. We help where the app is not enough.
- **Your own duties.** As far as we reasonably can, and with the information we have, we help you meet your duties about security, breaches, impact assessments, and dealing with a supervisory authority.

## If there is a breach

If we become aware of a breach of security that affects personal data in your workspace, we email your owners and admins without undue delay, and no later than 72 hours after becoming aware of it. We say what happened, what data and roughly how many people it concerns, what we have done and what you can do, and who to ask. We send the rest as we learn it, and do not wait for the full picture before the first message. Telling the people concerned, your clients, and any authority is up to you, and we help with the facts.

## Checking on us

On written request we give you the information needed to show that we keep this agreement: our security documentation, our own test evidence, and answers to your questions. If that is not enough, you may inspect, or have an auditor bound to confidentiality inspect, how we handle your data. This is at most once in 12 months, or after a breach that affected you, with 30 days' notice, at your cost, and without access to other customers' data. A supervisory authority may inspect whenever the law says so.

## Export, return, and deletion

- **Export.** Owners and admins can export the organization's documentation at any time, as JSON or as a ZIP with its photos, files, and signatures. One ZIP holds up to {{BACKUP_MAX_OBJECTS}} photos and files, and 2 GB. Stored logins, access codes, vault entries, and the audit log are never in an export.
- **At the end, you choose.** You can export the data and then have it deleted, or have it deleted at once. The owner can schedule deletion of the organization, with a {{ORGANIZATION_DELETION_WAIT_DAYS}}-day wait during which it can be canceled. If you do neither after a paid plan ends, the data can be read and exported for {{BILLING_CANCELLED_KEEP_DAYS}} days, counted from the end of the subscription or of the trial, whichever is later. We then delete it, after an email {{ORGANIZATION_CANCELLED_NOTICE_DAYS}} days before.
- **What deletion does.** The organization's encryption key is deleted first, then its records, photos, and files. One audit entry stays, with the organization's short name and id. The sign-in account of each person who belongs to no other organization is deleted too, with its profile photo. Somebody who also belongs to another organization keeps the account.
- **What is left for a while.** Our database provider keeps a history of the database, which can bring back a deleted row, that key included, for up to 30 days. We use it only to recover the whole service, and would then delete the data again. After those 30 days it cannot be brought back. Backups in your own storage bucket are yours to delete.

## Where the data is

The service is offered to organizations in the United States. It runs on Cloudflare's network, which handles requests at a data center near the person using it, so data can pass through other countries.

We do not have the transfer terms in place that European, United Kingdom, or Swiss law asks for, such as the European Commission's Standard Contractual Clauses. If you need to record personal data that those laws cover, write to {{SUPPORT_EMAIL}} before you do. Until we have agreed on terms in writing, do not record it.

## General

If this agreement and the terms of service conflict about personal data, this agreement comes first. It lasts for as long as we hold your workspace data.

Questions, and requests for a signed copy, go to {{SUPPORT_EMAIL}}.
