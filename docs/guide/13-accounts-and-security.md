# Accounts and security

How to sign in and sign up, your own profile, password, second factor, linked Google and Microsoft sign-ins, signed-in devices, and organizations, what each role may do, and, for an owner or admin, how accounts and invitations<!--plans-->, and billing,<!--/plans--> are managed.

## Sign in

On the sign-in page, type your **Email or username** and your **Password**, and press **Sign in**. Where this server is set up for them, **Continue with Google** and **Continue with Microsoft** sign you in with that account instead. If your account has a second factor, you are still asked for its code after a Google or Microsoft sign-in, unless every organization you belong to trusts the provider's own (see [Manage accounts](/help/accounts-and-security#manage-accounts)).

The first time you continue with Google or Microsoft, your account is found by the sign-in already linked to it. If none is, the address the provider gives decides: an account whose confirmed address it is gets the provider's sign-in linked, but only when the provider confirms the address is yours too. Otherwise the page says to sign in with your password and link the provider from **Security**.

## Create an account

Where this server lets anyone sign up, the sign-in page has **Create an account**. Where it does not, ask an owner or admin to add you or send an invitation.

1. <!--plans-->Under **Start on**, choose the **{{TRIAL_DAYS}}-day Pro trial** or the **Free plan** (see [Plans and support](/help/plans-and-support)). <!--/plans-->Type your **Email**, your **Organization name**, **Your name**, and a **Password**, and press **Create account**.
2. Open the link mailed to you within {{VERIFY_TOKEN_TTL_MINUTES}} minutes and press **Confirm my address**. Nothing is made until you do.
3. Sign in. You are the owner of your new organization<!--plans-->, on the plan you chose<!--/plans-->, with the commissioning, handover, and annual service checklists ready to use.<!--plans--> Where the service has terms, you are asked to accept them first (see [Accept the terms of service](/help/accounts-and-security#accept-the-terms-of-service)).<!--/plans-->

**Continue with Google** or **Continue with Microsoft** on the same page signs you up with that account instead<!--plans-->, on the plan chosen under **Start on**<!--/plans-->. If the address already has an account, the mail says so instead of sending a link.

<!--plans-->

## Accept the terms of service

Where the service has terms, an owner or an admin who sees every client accepts them once for the whole organization. Until then the app shows a page that asks for it in place of everything else.

1. Read the **Terms of service**, the **Data processing agreement**, and the **Privacy policy**. Each opens in a new tab.
2. Tick the box that says you agree for your organization, and press **Continue**.

Anyone else sees that an owner or admin has to accept first. The client portal goes on as before. If you do not agree, follow the link to the **Organization page**: you can still export everything there, and the owner can have the organization deleted. If you belong to other organizations, **Go to** takes you to one of them.

When the terms change, owners and admins see a line above every page with the date and **Read and accept them**. Everything keeps working meanwhile. The audit log says who accepted which version.

<!--/plans-->

## Accept an invitation

An invitation mail has a link that works for {{INVITATION_TTL_DAYS}} days. Open it: with no account yet, type **Your name** and **Choose a password**, and press **Join …**; with an account, sign in as that account first and press **Join …**. Accepting confirms your address.

## Edit your profile

1. Press your picture or name in the header, then **Profile**.
2. Under **About you**, change your **Display name**, **Title**, **Phone**, or **Email**, and press **Save profile**. Your email is also what you sign in with, so no two accounts may share one, and changing it asks for your **Current password**. A new address is sent a link to confirm it, and the old one is told; until then the profile says it is not confirmed and offers **Send a confirmation link**. The first time an address is confirmed, any API tokens and Google or Microsoft sign-ins added before that are removed, in case someone else made the account; add them again afterwards.
3. Under **Picture**, press **Choose a picture** (or **Change picture**) to add a photo of yourself; **Remove picture** takes it off.

**Language**, also under **About you**, sets the language of the app and of your emails for your account.

## Change your password

1. On **Profile**, go to **Password**.
2. Type your **Current password**, then a **New password** and **Confirm new password**. It needs at least {{PASSWORD_MIN_LENGTH}} characters, and cannot be your username, digits alone, or a common word.
3. Press **Change password**.

## Reset a forgotten password

On the sign-in page, press **Forgot your password?**, type your **Email or username**, and press **Send the link**. If the account has an email address, a link arrives that works for {{RESET_TOKEN_TTL_MINUTES}} minutes. Choosing the new password signs the account out everywhere and revokes its API tokens.

## Turn on a second factor

A second factor asks for a six-digit code from an authenticator app after your password.

1. Open **Settings**, then **Security**.
2. Under **Second factor**, press **Add an authenticator app**.
3. Scan the QR code with your authenticator app, or type the **Secret** into it.
4. Type the **Code from the app** and press **Turn on**.
5. Write down or copy the recovery codes shown, then press **I have saved these**. Each code signs you in once if your phone is lost. They are not shown again.

The section then reads **On**, with how many recovery codes are left. **New recovery codes** issues a fresh set (the old ones stop working). **Turn off** asks for your password and a code.

When you sign in, enter the code from the app and press **Continue**. Without your phone, press **Use a recovery code instead**.

## Sign out other devices

**Security** also lists **Signed-in devices**, with when each signed in and was last active; yours is marked **This device**.

- **End session** signs out one device.
- **Sign out everywhere else** signs out every device but this one.

Do this at once if a phone or laptop is lost or stolen.

## Link Google or Microsoft

Where this server is set up for them, **Security** lists **Google and Microsoft sign-in**.

- **Link** takes you to the provider to sign in, then back to **Security**, where the provider shows as **Linked**.
- **Unlink** takes it off. The last way into your account cannot be unlinked: set a password first (with **Forgot your password?** on the sign-in page) or link the other provider.

## Switch or leave an organization

If you belong to more than one organization, press your picture or name in the header: the menu lists your organizations, the current one checked. Choose another to work in it; the app starts again in that organization.

On **Profile**, **Organizations** lists the ones you belong to. **Leave** takes you out of one and signs you out of it on every device. The owner cannot leave without handing ownership on, and nobody can leave their only organization.

## Who can do what

- **Owner**: everything an admin can do. The owner account cannot be removed, and only the owner can hand ownership to another account.
- **Admin**: manages accounts and webhooks, sets report branding, archives clients and properties, deletes anything, removes items from the recycle bin for good, reveals stored credentials and access codes, makes share links, one-time links, and guest passes, seals audit snapshots, asks clients for logins and accepts or rejects what they send, manages checklist templates, and re-opens a signed-off checklist or work order.
- **User**: adds and edits anything on the map, but cannot delete or archive a client or a property. Sees that credentials and access codes are stored but cannot reveal them.
- **Field**: a technician on a field seat<!--plans-->, on the Pro and Business plans<!--/plans-->. Reads the whole map and captures on site — photos, cable runs and their test results, device facts, checklists and their sign-off — but deletes, moves, and configures nothing, and has no access to<!--plans--> billing,<!--/plans--> API tokens, the organization's export, or accounts. Reveals stored logins only if an owner or admin allows it.<!--plans--> See [Field seats](/help/plans-and-support#field-seats).<!--/plans-->
- **Client**: a customer's own sign-in to the portal, limited to one client. See [The client portal](/help/client-portal).

Any account can be **Limited to** one client. A limited account sees that client only: search, the Resources tables and their downloads, and the dashboard cover that client's records alone, and the accounts page, the audit log, and webhooks are closed to it. The owner is never limited: to make a limited account the owner, set its **Limited to** to **Every client** first.

## Store and reveal a login

Logins are stored encrypted, in three places:

- a client's logins, such as a provider's portal: on the client's page, open **Credentials** and press **Add entry** in **Vault**;
- a device's own login: **Credentials**, on the device's overview;
- a property's alarm, gate, and lockbox codes: **Access codes**, on the property's overview.

An owner or admin can press **Reveal** to see one. It is hidden again after a minute, and every reveal is in the audit log.

## Send a login once

When someone outside the team needs one stored login — a subcontractor, or the client themselves — send it by a one-time link instead of reading it out or emailing it. An owner or admin can do this.

1. On the client's page, open **Credentials** and find the entry in **Vault** (or, for a device's own login, open the device and find **Credentials** on its overview).
2. Press **Send once**.
3. Give it a **Label** saying who it is for, and choose when it expires in **Expires in (days)** — a day unless you change it, {{SECRET_LINK_MAX_DAYS}} days at most.
4. Press **Make the link**, then copy the address with the copy button and send it. It is shown only this once.

The person who opens the link sees a page that asks first; only when they press **Show the login** does it show the username and password — never the entry's notes or one-time-code seed — and from then on the link shows nothing. Preview bots in chat apps and email only fetch the first page, so they cannot use it up. **One-time links**, in the client's **Credentials**, lists where each link went and whether it was opened, revoked, or expired; press **Revoke** on one still waiting to close it.

## Ask a client for a login

Instead of asking a client to read out their ISP or Wi-Fi login, ask their portal account for it. An owner or admin can do this, for a client with a portal account (see [The client portal](/help/client-portal#for-the-team-set-up-a-client-account)).

1. On the client's page, open **Credentials** and press **Ask the client** in the **Credential requests** heading.
2. In **What you need**, name the login — the answer is filed in the vault under this name — and choose its **Category**.
3. Add a **Note to the client** saying where they will find it, and press **Ask the client**.

The client sees the request in the portal and answers it there. What they send is encrypted the moment it arrives and appears in **Vault** marked **Submitted — review**: reveal it to check it, then press **Accept into the vault** in **Credential requests** to keep it, or **Reject** to delete it for good. **Cancel request** withdraws one nobody has answered yet.

## Manage accounts

An owner or admin opens **Settings**, then **Accounts**.

1. Press **Add account**.
2. Fill in the **Username**, **Email**, **Role**, and **Limited to**.
3. Type a **First password**, or press **Generate a password** — a generated one stays visible so you can pass it on. **Must set their own password at first sign-in** makes them choose a new one.
4. Press **Add account**.

To invite someone by email instead<!--plans--> (once you have confirmed your own email address)<!--/plans-->, press **Invite by email** under **Invitations**, type their **Email**, choose the **Role** and **Limited to**, and press **Send invitation**. Choose **Field** for a technician who only captures on site<!--plans-->: they take a field seat, billed apart from the staff seats<!--/plans-->. They choose their own password when they accept. Waiting invitations are listed there with when each expires; **Send again** mails a fresh link (the old one stops working) and **Revoke** closes one.

<!--plans-->On an organization with a plan, **People** says how many staff seats are used of how many the plan has, or of how many the subscription pays for, and the same for field seats where the plan has them; once the organization is read-only it says only how many are in use. Every member and every waiting invitation takes a seat of its kind; client portal sign-ins are free. On the Free plan or a trial, a full plan refuses another invitation or account until someone is removed or an invitation revoked. The paid plans take any number of staff seats: with a subscription, inviting someone when every paid seat of their kind is taken shows what one more costs now for the rest of the billing period (field seats up to the plan's field-seat limit); press **Buy the seat and send** to buy it and send the invitation, or close the form to leave it. Adding an account, or giving someone a role that takes the other kind of seat, shows the price the same way, with **Buy the seat and add** or **Buy the seat and save**. The first field seat adds a field-seat line to the subscription. Removing someone, or revoking a waiting invitation, gives a paid seat back from the next renewal, with no refund for the rest of the period, and the confirmation says so. Where the plan does not include the client portal, **Client** is shown in the **Role** list but cannot be chosen; the same goes for **Field** where the plan has no field seats.<!--/plans-->

To let a field technician reveal stored logins, **Edit** their account and turn on **May reveal stored secrets**. Every reveal is in the audit log. Making them a user or an admin takes the permission away.

Where Google or Microsoft sign-in is set up, **Sign-in** holds the organization's choice to accept a Google or Microsoft sign-in without this app's code, for an organization whose people already use a second factor there. <!--plans-->It comes with the Business plan. <!--/plans-->Every change is in the audit log.

The accounts are listed under **People**. Each account's row carries **Edit** and **Exposure report**; the rest of what you may do to it is under **More**: **Set password**, **Sign out everywhere**, **Remove second factor**, **API tokens**, for the owner **Make owner** on a staff account that sees every client (never a client or field account, and not a limited one), and **Remove**, last. Nobody can change or remove the owner's account from here.

## Read the audit log

An owner or admin opens **Settings**, then **Audit log**. It records sign-ins, account changes, exports, and every reveal of a device's credentials, a property's access codes, or a vault entry. Narrow it by date, action, or username, and press **Download CSV** to save every entry that matches<!--plans--> (on the Business plan)<!--/plans-->.

## Look after your organization's data

An owner or admin who sees every client opens **Settings**, then **Organization**. Beside **Language and currency** and **Revoke every share link**, it has:

- **Export data**: the whole map as one JSON file. **Download full archive (.zip)** adds every photo, file, and signature. One archive holds up to {{BACKUP_MAX_OBJECTS}} photos and files, and 2 GB. Neither ever holds a stored login, access code, or vault entry; read those out before you move away.
- **Encryption key**: your organization's stored logins are sealed under a key of its own. **Rotate encryption key** makes a new one and seals them all again.
- **Support access**: where several organizations share this server, its operators see, in the app, each organization's name,<!--plans--> its plan,<!--/plans--> how many people, clients, properties, and devices it has, and how much it stores. They see none of its records unless you press **Grant support access**. A grant only reads, ends by itself after the hours you choose, and every view under it is in your audit log.
- **Delete organization**: only the owner can press **Schedule organization deletion**. There is a {{ORGANIZATION_DELETION_WAIT_DAYS}}-day wait, with an email to every owner and admin, and you can cancel until it ends. Then the key is destroyed and every record, photo, and file is deleted. This is not offered for the first organization on a server, which is the server's own.

<!--plans-->

## Billing

Where this server takes payment, an owner or admin opens **Settings**, then **Billing**. **Plan** shows the organization's plan and how it is billed, its **Status**, its **Seats** and **Field seats** (used, of those paid for), its **Support**, and the dates that matter: when the trial ends, when the subscription renews or ends, while a payment is overdue when the organization becomes read-only, and once it is canceled how long its data is kept. Once you subscribe, the trial shown is the subscription's own (until its first payment), and once you have paid there is no trial left to show; a subscription that has ended shows no billing period.

- To subscribe, press the plan and how often to pay under **Subscribe**. The note above the plans says how it renews and how to cancel. Each plan shows its price per seat for each way to pay, read from Stripe; if Stripe cannot be reached the prices are left out and the buttons still work. Stripe's page shows the total, any tax, and what is due today, asks you to agree to the terms and the renewal where the service has terms, and takes the card. During a trial, the rest of the trial carries over to its last minute and no card is needed until it ends (with less than two days left, Stripe's trial runs about two days, the shortest Stripe allows). Stripe brings you back to a page that says what happened, with **Back to Billing**.
- To move to another plan, or pay monthly instead of yearly (or the other way round), press it under **Change plan**. What is due today, what each renewal will be, and the seats you keep are shown first; nothing changes until you confirm, and if your seats or the price have changed by then, you are shown the new figures instead of being charged. A plan with fewer seats than you use is refused until you remove some. A larger plan costs the difference for the rest of the period. A smaller one leaves a credit that pays your next bills. Another way to pay starts a new period today.
- To change the card, or read and download invoices, press **Manage billing**: Stripe's billing portal opens, and returns you to **Billing**.
- To cancel, press **Cancel subscription**: Stripe opens at the page that cancels, and returns you to **Billing**. A canceled subscription runs to the end of the period you paid for, and **Billing** shows when it ends. Reactivate it in **Manage billing** before then to keep it.
- Where mail is set up, every owner and admin with a confirmed email address is reminded {{RENEWAL_REMINDER_DAYS}} days before a subscription goes on for another year: a yearly plan's renewal, or each anniversary of a monthly one. The mail says the day, what it costs before tax, and how to cancel. A subscription that is ending sends none.
- Before you subscribe, **Extend the trial** under **Plan** extends the trial once (see [Plans and support](/help/plans-and-support#start-free-or-on-a-trial)).
- **Compare the plans** shows every plan side by side, your own marked **Your plan**, and **What we promise** states the price lock, the money-back guarantee, and the free help moving in.

A plan includes some features and not others. Where a page has one your plan does not include, its button is grayed out and a note says which plan has it, with **See the plans** for an owner or admin. The same goes for an action inside a page: a new share link, **Send once** on a login, **Ask the client**, importing from IT Glue, Hudu, or Passportal, and adding or editing a custom asset type; what was already made can still be seen and closed. Where a plan caps how many of something it holds — the Free plan's properties, a live share link — **Add property** or **New share link** is grayed out once the cap is reached, with a note saying so.

If a payment fails, a banner says so above every page (with **Go to Billing** for an owner or admin, except on Billing itself) and everything keeps working for {{BILLING_GRACE_DAYS}} days while Stripe tries again; pay in **Manage billing**. After that — and when a subscription is canceled, or a trial ends without one while the organization has more people than the Free plan's one seat (otherwise it moves to the Free plan) — the organization is read-only: everything can still be read, reported, and exported, the client portal keeps working, and you can still change your own account and pay, but nothing else can be changed until the bill is paid or the organization subscribes. A canceled organization's data is kept {{BILLING_CANCELLED_KEEP_DAYS}} days. Every owner and admin is emailed at least {{ORGANIZATION_CANCELLED_NOTICE_DAYS}} days before it is deleted, where mail is set up.

An installation's own organization has every feature and nothing to pay, so **Billing** is not listed for it.

<!--/plans-->

## API tokens

A personal API token lets a script or another system read (or read and write) the map as you, without your password. Open **Settings**, then **API tokens**, press **Create token**, give it a **Name**, an **Access** level, and an expiry in **Expires in**, and copy the token straight away — it is shown once. A **Read only** token sees what you see, and one that may also write can change what you can change. The page lists, under **What a token can never do**, what stays out of reach of both: device logins, access codes, vault entries, and encryption keys; adding, changing, or removing accounts and invitations; your own profile, sign-in, and digest settings; tokens themselves; share links, guest links, one-time links, and credential requests; the organization's sign-in, terms, billing, support access, full archive, and deletion; and backups and the **Imports** page. What a script can ask for is described in the [API reference](/api-reference), also under **Settings**.

## Connect an AI client

You can point your own AI assistant — Claude, Claude Code, Cursor, or any client that speaks the Model Context Protocol — at {{APP_NAME}}, so it can answer questions from your records: what is in a rack, where a port goes, which certificates expire this month, what still needs attention at a site. It reads as the account whose token it holds, sees only what that account sees (a person limited to one client connects to that client alone), and changes nothing. It never sees a password, a device login, a property's access codes, or a vault entry; it can tell that one is stored, never what it is.

Open **Settings**, then **API tokens**, and create a token with **Read only** access. Under **Connect an AI client**, copy the **Server URL**, choose your client, and follow its steps, putting your token where `YOUR_READ_TOKEN` stands:

- **Claude** (claude.ai, Claude Desktop, and the mobile apps): add a custom connector under **Customize → Connectors** with the server URL, **No sign in**, and the request header shown.
- **Claude Code**: run the command shown in a terminal, or put the `.mcp.json` shown in a project.
- **Desktop config**: add the block shown to Claude Desktop's own config file, which reaches the server through `mcp-remote`.
- **Other clients**: give the client the server URL and the `Authorization` header.

Every lookup your assistant makes is recorded in the **Audit log** (which admins and the owner read) under the token's name, and an account may make {{MCP_TOOL_CALLS_PER_HOUR}} such calls an hour. Revoke the token to disconnect the assistant. An assistant that can only connect by signing in with OAuth cannot be used: {{APP_NAME}} takes a token in a header.
