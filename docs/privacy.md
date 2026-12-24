# Privacy notice

This notice is for people who use {{APP_NAME}} without being part of the team that runs it: a client with a portal account, a guest who adds photos or notes through a link, anyone who opens a shared report or a one-time link, and anyone who scans an equipment tag. It says what the app records about you, how long it keeps it, and who else handles it. The team that gave you access runs this copy of {{APP_NAME}} and decides what happens to its records; ask them about anything here.

## If you have a portal account

Your account holds your username, your role (a client account, limited to your own company's records), and, if they have been added, your display name, email address, and profile picture. Your password is never stored: only a salted, slow hash of it is. If you turn on a second factor, its secret is stored encrypted.

Each time you sign in, the app keeps a session record: when you signed in, when it last saw you, your browser's description of itself (its user agent), and your IP address. A session ends {{SESSION_IDLE_TIMEOUT_DAYS}} days after you last used it, and {{SESSION_MAX_AGE_DAYS}} days after you signed in at the latest. Signing out deletes its record at once; an ended session's record is deleted the next time anyone signs in.

The app also writes a security log entry for each sign-in, failed sign-in, sign-out, and password change, with the time, your IP address, and your browser. The team reads this log to keep accounts safe. The app never edits it, and it has no expiry date. It is deleted only when the team's whole organization is deleted.

What you send through the portal is kept as part of your company's records: service requests and the team's replies, and the logins you send when the team asks for one. A login you send is encrypted the moment it arrives, and only the team's managers can open it.

## If you open a shared report or a one-time link

No account is involved, so nothing about you is known by name. Opening a shared report, its photo gallery, or a one-time link writes a security log entry with the time, your IP address, your browser, and which link it was (by the first characters of its address, never the whole of it). A shared report also counts how often it has been opened and when it was last opened. A one-time link records when it was opened, and it never opens again.

## If you add photos or notes through a guest link

The team that sent you the link typed your name or company, and perhaps your email address. The app keeps those with the link, along with when you last used it and how many things you sent. Each photo, note, cable run, or file you send becomes part of the property's record, marked with your name. Sending something writes a security log entry with the time, your IP address, and your browser.

## If you scan an equipment tag

Scanning the QR code or NFC tag on a piece of equipment opens a page of this app. If you are not signed in, it shows the tag's reference and a button to sign in, and nothing about the equipment. Apart from the operating log described below, nothing is recorded about you.

## Everyone

To stop people guessing passwords and link addresses, each attempt to sign in or to open a link is counted against the IP address it came from, and a sign-in attempt also notes the username typed. Those records are deleted after {{LOGIN_ATTEMPT_RETENTION_HOURS}} hours.

Every request the app's server answers writes one line to its operating log: the time, the address asked for (never its query), the answer it got, how long it took, Cloudflare's request id, and the account if one was signed in. The line does not include your IP address, and the secret in a shared report's or a one-time link's address is cut to its first characters.

## Cookies and what your browser keeps

The app sets one cookie when you sign in, `pm_session`, which keeps you signed in. While a sign-in waits for its second-factor code, a second cookie, `pm_mfa`, holds that step for a few minutes. A sign-in with Google or Microsoft uses a third, `pm_oidc`, until the provider sends you back. All three are only sent to this site and cannot be read by the page's scripts. There are no analytics, advertising, or tracking cookies, and no third-party scripts.

Your browser also keeps some things on your own device, which are not sent anywhere:

- the color theme you chose, and how you like tables, side panels, and labels laid out;
- for the team's own accounts, the places you starred or opened lately, and saved table views;
- a copy of the app's own files, so that it opens without a signal;
- for the team's own accounts, the properties you chose to keep offline, with their contacts, photos, and files, and any change waiting to be sent. Signing out removes these.

## Who else handles it

Nothing is sold, and nothing is shared for advertising. The app runs on Cloudflare, which hosts it, stores its database and files, makes its PDF reports, and sends its emails, as the team's service provider. The rest are used only where the team has turned them on:

- **Mapbox**, a mapping service, is sent the addresses of the properties the team records, as one is typed and when it is saved, to find them on a map. It is also sent a property's location, and the positions of photos that recorded where they were taken, to draw the map pictures on the team's pages.
- **Google** and **Microsoft** handle your sign-in if you choose to sign in with one of them. They tell the app your name, your email address, and an identifier for your account.
- **Stripe** takes the team's own payments, where this copy of {{APP_NAME}} is a paid service. It is never sent a client's records.
- **Services the team chooses** can be sent changes to its records and its security log entries, including the IP address and browser they record (webhooks), and a nightly encrypted backup.

## Your choices

You can change your password and your profile from your profile page, and sign out at any time. To see, correct, or remove what the app holds about you, or to have your account closed, ask the team that gave you access.
