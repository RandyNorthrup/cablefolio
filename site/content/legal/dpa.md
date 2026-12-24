# Data processing agreement

This Data Processing Agreement ("DPA") covers the hosted service only. If you run Cablefolio yourself, we process none of your data. It supplements the Cablefolio [terms of service](/terms/) between {{SITE_OWNER}} ("Processor", "we", "us") and the customer organization using the hosted Cablefolio service ("Controller", "you"). It governs how we process personal data contained in your organization's workspace on your behalf.

## Scope and roles

You act as the controller (or, where documenting installations for your own clients, the processor acting on your client's instructions) of the personal data you record in Cablefolio. We act solely as your processor to provide, maintain, secure, and support the hosted service described in the terms of service.

## Subject matter, duration, and nature of processing

- **Subject matter:** Hosting, storing, indexing, generating reports for, backing up, exporting, and deleting network and low-voltage installation documentation submitted by your organization.
- **Duration:** The term of your subscription or free account, plus the {{BILLING_CANCELLED_KEEP_DAYS}} days after a paid plan ends (or the {{ORGANIZATION_DELETION_WAIT_DAYS}}-day wait after a deletion request), until deletion is complete.
- **Categories of data subjects:** Your staff and field technicians, your client contacts, client portal account holders, sign-off signers, guests you invite to add to a property, and recipients of shared links or one-time secret links.
- **Categories of personal data:** Names, usernames, email addresses, telephone numbers, roles, optional profile photos, sign-in and audit log metadata (timestamps, IP addresses, browser user agents), service request messages, and optional records stored inside notes, files, or encrypted credential vaults. Cablefolio is not intended for special-category personal data such as health or payment-card records.

## Processor obligations

- **Documented instructions:** We process personal data only on your documented instructions (including actions your authorized users take through the app, portal, and API) unless required by law, in which case we inform you beforehand unless prohibited.
- **Confidentiality:** Personnel authorized to access systems hosting customer data are bound by confidentiality obligations and receive access only as needed for their role.
- **No secondary use:** We never sell customer data, never use it for advertising, and never train machine-learning models on your workspace contents.
- **Support access:** In the app, our operators see your organization's name, plan status, and usage counts. Seeing more needs a support grant that an owner or admin makes under **Settings**, then **Organization**. A grant only reads, lasts at most {{SUPPORT_GRANT_MAX_HOURS}} hours, and every view under it is in your organization's audit log.

## Security measures

We maintain technical and organizational safeguards documented on the [security page](/security/), including:

- Logical tenant isolation enforced across every database table, query guard, export, backup, webhook, and token boundary.
- TLS encryption in transit for all web, API, webhook, and backup connections.
- Encryption with AES-256-GCM for stored device credentials, access codes, vault entries, webhook secrets, backup credentials, and one-time secret links, each organization under a key of its own that you can rotate.
- Salted, slow password hashing, an optional second factor from an authenticator app (TOTP), role-based access control, and CSRF protection on all state-changing session routes.
- An audit log the app never edits, covering sign-ins, secret reveals, key rotations, preference changes, and support-grant access.

## Subprocessors

You grant general written authorization for us to engage the third-party service providers listed on the [subprocessors page](/subprocessors/) to deliver the service. We bind each subprocessor to data-protection obligations no less protective than those in this DPA and remain responsible for their performance. We will give at least 30 days' advance notice (by email to organization owners or an update noted in the changelog) before adding a new subprocessor that handles customer data, giving you the opportunity to object or export and terminate prior to the change taking effect.

## Assistance with data subject requests

Because you control your workspace directly, you can access, export, correct, or remove personal data inside the app at any time. Where a request requires our assistance, we will promptly notify you if a data subject contacts us directly and provide reasonable cooperation.

## Personal data breach notification

If we become aware of a confirmed personal data breach affecting your organization's data, we will notify your designated account contact without undue delay — targeting within 72 hours — with the known nature of the breach, affected data categories, mitigation steps taken, and a point of contact for follow-up.

## Export, return, and deletion

- **Export:** Owners and admins can export the organization's documentation at any time, as JSON or as a ZIP with its photos, files, and signatures. One ZIP holds up to {{BACKUP_MAX_OBJECTS}} photos and files, and 2 GB. Stored logins, access codes, vault entries, and the audit log are never in an export.
- **Scheduled deletion:** The owner can schedule deletion of the organization, with a {{ORGANIZATION_DELETION_WAIT_DAYS}}-day wait during which it can be canceled. After a paid subscription is canceled, data can be read and exported for {{BILLING_CANCELLED_KEEP_DAYS}} days from whichever ended last of the subscription, the trial, or the paid period. An email is sent {{ORGANIZATION_CANCELLED_NOTICE_DAYS}} days before it is deleted.
- **What deletion does:** The organization's encryption key is destroyed first, so its stored logins can never be opened again. Then its records, photos, and files are deleted. One audit entry stays, with the organization's short name and id. The sign-in account of each person who belongs to no other organization is deleted too, with its profile photo. Somebody who also belongs to another organization keeps the account.

## International transfers and audits

The safeguards for moving personal data out of the EEA, the UK, or Switzerland (such as the European Commission's Standard Contractual Clauses) are not settled yet. They will be set with legal counsel before the hosted service opens. On written request (at most once per twelve months, unless following a confirmed incident), we will make available relevant security documentation and test evidence needed to demonstrate compliance with this DPA.

## Contact

Questions about this draft DPA or requests for an executed copy go to {{SUPPORT_EMAIL}}.
