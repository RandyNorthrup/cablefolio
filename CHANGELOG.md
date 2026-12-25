# Changelog

All notable changes to Cablefolio are recorded here, in the
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) format, with version
numbers that follow [Semantic Versioning](https://semver.org/). Entries before
4.0.0 are summaries, because Cablefolio was developed in a private repository
until then.

## [Unreleased]

## [4.2.0] - 2026-12-25

Updating needs no migration.

### Added

- The corners of a room, a wall, or a markup on a floor plan can be moved one at
  a time: drag a corner of the selected shape, or choose it in the panel and
  press **Move corner**. Before, a wrong outline had to be drawn again.
- Floor plans can be drawn from the keyboard. With any drawing tool the arrow keys
  move a crosshair and Enter sets a point, for the scale and the map placement
  too. With **Select**, every shape can be reached with Tab, selected with Enter,
  and moved with the arrow keys; before, only markers linked to a device or a run
  could be.
- An arrow or a box on a photo can be resized with buttons, not only by drawing it
  again.
- When the camera reads a label's text, arrow buttons move and size the box that is
  read, and the box follows a finger as it is dragged. A pin on a room's plan
  picture can be moved with buttons too. Nothing in the app now needs dragging.

### Changed

- A shape dragged on a floor plan moves with the pointer, and keeps its form at the
  plan's edge. It used to jump to its new place when it was let go.
- On a touch screen the smaller buttons and fields are as high as the main ones, 44
  pixels; they were 32 to 40. Links in tables and lists are easier to hit too.
- Restoring a backup to Cloudflare uploads eight files at a time instead of one,
  tries one that fails again, and names any that still did not go up instead of
  stopping at the first. The restore runbook now records a full restore to a new
  Cloudflare database and bucket, which had not been tried before.

### Fixed

- Typing a note, or the words on a markup or a punch pin, on a slow connection no
  longer loses letters. The words are saved once, when the typing stops.
- Pressing **Move shape** several times quickly moves the shape by every press, and
  so do the arrow keys on a pin.
- On a phone, a rack's **Connections** showed the date a cable was tested where the
  line's label belongs. A port with two ends, or a label and **Disabled**, could
  break the same way.

## [4.1.0] - 2026-12-25

Updating needs migrations 0142 and 0143.

### Added

- **Billing** has a **Change plan** section on the hosted service: move to
  another plan, or between monthly and yearly, after seeing what is due today and
  at each renewal. Stripe's billing portal could not do it for a subscription
  that has field seats.
- Adding an account, or changing a role, when every paid seat is taken now shows
  what one more seat costs and buys it, as inviting someone already did.
- `GOVERNANCE.md` says that the emergency custodian can also reach what the paid
  service runs on, and `docs/hosted-service.md` has the steps for each promise
  the service makes: refunds, price rises, notices, incidents, and closing down.
- `STRIPE_PRICES` can name the prices a plan was sold at before (`past`), so
  subscribers who keep an old price stay on their plan when a new one is set.
- Service notices, for whoever runs an installation that several organizations
  share. Under Settings, Platform you can email the owners and admins of every
  other organization about new terms or prices, a new subprocessor, planned
  maintenance, or security. You can send yourself a test, you confirm how many
  people it reaches, and the page shows how many mails were sent, are waiting,
  or failed. Nobody gets the same notice twice.
  ([The hosted service's settings](docs/hosted-service.md#service-notices))
- The hosted service asks each organization to accept its terms of service and
  data processing agreement. An owner or admin accepts once for everybody, on a
  page that takes the place of the app until then; the audit log records who
  accepted which version. When the terms change, owners and admins are told and
  nothing stops working. The sign-up, sign-in, and Stripe Checkout pages link the
  terms too. This is the new `TERMS` setting, which a self-hosted installation
  leaves out and then sees none of it.
- **Billing** says before you pay that a plan renews by itself, for how much, and
  how to cancel, and has a **Cancel subscription** button that opens Stripe at the
  page that cancels.
- Owners and admins are emailed 28 days before a subscription goes on for another
  year, yearly or monthly, with the day, what it costs before tax, and how to
  cancel. A subscription that is ending sends none.

### Changed

- The hosted service's support targets are ones that one person can keep: a first
  answer within two business days on Starter, and within one on Pro and Business.
  The guide and the website say that these are aims, not guarantees. A support
  target can be `two_business_days` in `PLAN_TIERS`.
- What is promised about prices is said in full and in the same words everywhere:
  when the price lock starts, what it covers, and how long a founding price
  lasts.
- The website's terms, privacy policy, data processing agreement, subprocessors
  list, and acceptable use policy are rewritten. They say that a subscription
  renews by itself and how to cancel, what is refunded, who is told of a breach
  and when, that the operator could technically reach stored data, and that a
  deleted key can be brought back for up to 30 days. They no longer promise a
  lawyer's review, nor say that there is "no contract".
- The website deletes early-access requests and contact messages after 24 months.
- The website's legal pages and changelog list their sections beside the text, as
  the help articles do.

### Fixed

- Whoever runs an installation with sign-up open always has their own account.
  When somebody signed up before the operator's first sign-in, the operator's
  account was never made. An installation where that happened makes it at the
  next sign-in.
- A subscription canceled in Stripe's billing portal is shown as ending on its
  date. **Billing** went on saying that it renews, because Stripe now reports the
  cancellation in another field.
- An organization whose subscription is refunded and ended at once has its data
  kept for thirty days from that end, as the terms say. It counted from the end
  of the period that was refunded, up to a year later.
- **Billing** no longer says that a founding price is kept once the subscription
  has ended.
- The plan you are on, under **Compare the plans**, has space around its text;
  its outline cut through the list. What each plan includes is named in the
  plural, so "API tokens" no longer reads as a single one.
- The website's section headings stand clear of the text above them, its legal
  pages and changelog line up with their titles, and the plan cards on the
  pricing page line up with each other.
- The website's footer, terms, privacy policy, and data processing agreement
  name Randy Northrup, who made Cablefolio and runs its hosted service. A change
  of that name now also moves the date those pages say they were updated.
- With the sidebar hidden, the button that brings it back no longer sits on the
  corner of the page title.
- The line shown while the app first loads stands in the middle of the screen,
  not in its corner.
- The line in a table with no rows starts where the first column does.

## [4.0.1] - 2026-12-25

A maintenance release. Updating from 4.0.0 needs no migration and no change of
settings.

### Changed

- The Worker runs on Hono 5.
- Updated the development tools and TanStack Query to newer releases.

### Fixed

- The website's structured data now escapes `<`, as its code already claimed to.
  Only the site's own text goes through it, so nothing could be misused.

### Security

- Hono 5.0.5 stops reading a photo or file once it has answered a `HEAD` request
  for it. The version in 4.0.0 left the read running.
- The semgrep job in CI runs on 1.190.0 with patched releases of its own
  dependencies. None of them is part of Cablefolio or of a deployment.

## [4.0.0] - 2026-12-24

The first public release of Cablefolio, under the GNU Affero General Public
License. One installation can now hold several organizations, each with its own
clients, people, and settings. It also brings more importers, a handover pack,
sealed audit snapshots, and guest links for subcontractors.

### Upgrading from 3.x

1. **Copy your configuration first.** Before you update the code, copy your
   `wrangler.jsonc` to `wrangler.local.jsonc`. It holds your Worker's name,
   domain, `APP_NAME`, database id, and bucket. The `wrangler.jsonc` in the
   repository is now a generic starting point, so without your own file the next
   deploy goes to the wrong place.
2. **Export the database.** Run
   `npx wrangler d1 export <your database> --remote --output before-4.0.0.sql`.
   This release changes the database, and migrations only go forward. To go back
   to 3.5.0 you would load that export into a new database.
3. **Update.** Run `npm ci`, `npm run types`, `npm run db:migrate:remote`, and
   `npm run deploy`, in that order.
4. **Your data becomes one organization.** Every client and account joins it, and
   each account keeps its role and its username. An account can also sign in with
   its email address, unless two accounts share that address. In that case both
   keep using their usernames until one of them claims it on **Profile**.
5. **Expect API tokens to stop at the first email confirmation.** No address counts
   as confirmed after the upgrade. When someone confirms theirs on **Profile**, or
   resets their password, the API tokens they made before stop working. Make new
   ones afterwards.
6. **Keep the same `CREDENTIAL_KEY`.** Stored logins open as before. To move the
   ones you already have under the organization's own key, press **Rotate
   encryption key** in **Settings › Organization**.
7. **Keep a copy of the 3.x code while you have 3.x backups.** The restore script
   in this release reads only archives made by 4.0.0.
8. **Check your scripts.** API tokens can no longer add, change, or remove accounts
   and invitations. The JSON export is now format 4, in which the naming
   scheme and the report settings have new table names. The `colour` column of the
   cable schedule CSV is now `color`. A 429 answer for too many requests carries
   the code `rate_limited` instead of `too_many_login_attempts`. Closing a work
   order through the API can be refused until a reason is given (see
   **Changed**).

### Added

- **Several organizations on one installation.** Each has its own clients,
  accounts, naming scheme, report settings, webhooks, and audit log. Someone who
  belongs to more than one switches between them in the account menu, and can
  leave one from **Profile**. New ones are made by self sign-up, which is off
  unless you turn it on.
- **Sign in with an email address.** The sign-in and password-reset forms take an
  email address or a username. A new address is confirmed by a link sent to it.
- **Invitations by email.** An owner or admin invites someone from **Accounts**
  with a role and, if needed, a limit to one client. The link works for seven
  days, and can be sent again or revoked. This needs mail to be set up.
- **Google and Microsoft sign-in.** Once you register the installation with a
  provider, people can sign in with that account, and link or unlink it under
  **Security**. The second factor is still asked for, unless the organization
  chooses to trust the provider's own.
- **The Field role.** A technician can read everything and record what is done on
  site: photos, cable runs, test results, device facts, checklists, and sign-offs.
  They cannot delete, move, or configure anything, and see stored logins only if
  an owner or admin allows it.
- **Guest contributors.** An owner or admin can give a subcontractor a link to
  add photos and notes to one property, or also cable runs and files, without an
  account. It lasts at most 30 days and can be revoked. What the guest sends is
  marked with their name.
- **Audit snapshots.** **Freeze snapshot** saves a sealed ZIP of a property's
  record on one day: the client's copy of the report, the schedules, the
  checklists, and the sign-offs. **Verify hash** shows whether the file has
  changed since. The client can sign it off from the portal, and a signed
  snapshot cannot be deleted on its own.
- **Handover pack.** One button on a property saves a ZIP with the report as a web
  page, Word, and PDF, the equipment list, the cable schedule and test results,
  the warranties, the sign-offs, and the property's files. Clients can download it
  from the portal, without the files. Stored logins, access codes, and internal
  notes are never in it.
- **Door sheets and an audit print.** Print a sheet for a rack or closet door with
  the rack drawing, a QR code, and what is mounted. A property prints its racks
  four to a page, with boxes to check and a place to sign.
- **Labels for one room.** A room's **More** menu has **Labels**, for the room, the
  rooms inside it, and everything in them. Each labels page now offers only the
  kinds that can be printed there.
- **Labels for your labeler's software.** **Labeler export** downloads a CSV laid
  out for DYMO, Brady, Brother, or Epson software. A device's page can also print
  a label for that device alone.
- **Naming presets.** The naming scheme can start from a preset for ANSI/TIA-606
  classes 1 to 4, which you can change before saving.
- **Swapping a failed device.** **Swap device** shows what stays on the record,
  reads the label on the new box from the camera or pasted text, and ends with a
  new QR label to print.
- **Cable tester round trip.** Send a property's cable IDs to Fluke LinkWare or
  NetAlly Link-Live, then import the results and see which runs are still
  untested. A reading also records when the tester was last calibrated.
- **Paste table.** On a switch's ports screen, paste its LLDP, CDP, MAC address, or
  interface table. Cablefolio proposes the links and port labels, and saves only
  the ones you apply. It never connects to the switch.
- **Duplicate warnings while you type.** The device form says at once when
  another device on the property has the same IP address, MAC address, or serial
  number.
- **Import from NetBox.** Tenants, sites, locations, racks, devices, VLANs, and
  contacts come in through the import review. Cables become notes on their
  devices, not links.
- **Import from Microsoft 365, Google Workspace, HaloPSA, and Syncro.** These read
  exported files, never a live account. Each record is marked with the day the
  export describes, and waits in the import review.
- **Reconcile against property.** When you import devices into a room, check this
  box if the file lists every device at the property. An installed device with a MAC
  address or serial number that is not in the file is proposed as retired, and stays
  as it is until you accept.
- **PDF sheets as floor plans.** Open a PDF drawing set, pick a sheet, and use it
  as a floor's underlay. The PDF is opened on your own device.
- **Camera field of view.** A camera on a floor plan can show a cone with its
  heading, angle, and range, on screen and in the report.
- **Dante audio routing.** A property lists which transmitter channel feeds which
  receiver channel. Routes can be typed in, or imported from a Dante Controller
  preset or a CSV.
- **Circuit costs.** A circuit records its monthly cost. A summary adds up the
  monthly and yearly spend, the bandwidth, and the contracts that have expired or
  are close to renewal, and downloads as a CSV.
- **Ticket references.** A work order or a note can name a ticket in another
  system and link to it. The client's copy of a report leaves them out.
- **Download Mermaid.** The topology map downloads as Mermaid text, to paste into
  a document or wiki that draws it.
- **Placing things without dragging.** Buttons now move devices on the topology map,
  shapes on a floor plan, and marks on a photo, and the arrow keys move a device on
  the map. The project's own WCAG 2.2 A and AA evaluation is in
  `docs/accessibility-conformance-report.md`.
- **Full archive and organization deletion.** An owner or admin can download every
  record, photo, and file as one ZIP, without the stored logins. An organization's
  owner can schedule its deletion, with a 14-day wait in which it can be canceled.
  The installation's own organization cannot be deleted this way.
- **Support access.** Where several organizations share an installation, its
  operators see each one's name and usage, not its records. An organization can
  grant read-only access for a limited time, and every view is in its audit log.
- **Language and currency.** An organization chooses its currency and default
  language, and each person can choose their own language. English is the only
  language so far.
- **Settings for running Cablefolio as a paid service.** Plans, billing through
  Stripe, and self sign-up are all off by default. `docs/hosted-service.md`
  describes them.

### Changed

- **The license is the AGPL-3.0.** The **About** page links to the source code and
  to the notices of the third-party software in the app.
- **Your deployment's settings have their own file.** Your database id, domain, and
  name go in `wrangler.local.jsonc`. Git ignores that file, and the build, deploy,
  migration, and secrets commands use it when it exists. The paid service's plans
  moved to `wrangler.hosted.jsonc`.
- **Every feature is on when no plans are configured**, for as many people as you
  like.
- **Each record's page is split into parts.** A client, property, room, rack,
  device, or cable run opens on an overview. A row of links under its name leads to
  the rest: for a property, its devices, floor plan, network, work, documents,
  reports, and history. Each part has its own address, so you can bookmark it, and a
  search result opens the part it was found in.
- **Every list works the same way.** What narrows a list is at the start of its
  toolbar, and how it is shown is at the end. One box finds a row by its name, its
  tags, or the person responsible for it. Buttons on a row are icons that say what
  they do when you point at them, and **Delete** is under **More**.
- **A device's ports can be read without editing them.** The list shows the ports in
  use first, each with what is connected to it. **Edit ports** opens the table.
- **Docs are now called Articles**, and what a room or rack holds is called a device
  everywhere.
- **Adding to a rack starts with rack gear.** The palette over the drawing and the
  type list of **Add device** begin with switches, patch panels, UPSes, and servers.
  Every other type follows.
- **A rack's connections are one table.** It lists each link with the port at both
  ends, where the far end is, and the cable. Choosing a VLAN to highlight moved
  beside the drawing it marks, and counts tagged ports as well as untagged ones.
- **A server with no Mapbox token says so in one place.** The property map tells the
  administrator. Property pages no longer repeat it, and the property map leaves out
  the column for which properties are on it.
- **The dashboard opens with your clients.** What needs attention and recent
  changes are beside them on a wide screen, and the figures and charts are below.
- **Accounts is split into three pages.** **Settings** now lists **Accounts** for
  the people, **Organization** for the language, currency, export, encryption key,
  and share links, and **Audit log** for the log.
- **Closing a work order checks its lines.** **Complete** lists every device, run,
  and checklist nobody has updated or verified since the order was opened. Verify
  them there, or give a reason, which is kept on the order. An open order's form
  no longer offers **Done**, so **Complete** is the one way to close it in the app.
- **Accepting an imported row marks the record as verified** when it is a room,
  rack, device, or cable run.
- **A printed QR code or NFC tag opens a small page for someone who is not signed
  in.** It shows a reference and a way to sign in, and nothing about the record.
  Someone signed in goes straight to it. Labels you have already printed keep
  working.
- **Search finds circuits** by provider, circuit ID, account number, support phone,
  and notes.
- **Each organization has its own backups, expiry digest, and sample client.** A
  backup holds one organization's data, and is restored into a fresh database.
- **Changing `CREDENTIAL_KEY` is a job for the installation's own organization.**
  Other organizations can rotate only their own key.
- **People in more than one organization keep their own sign-in.** An admin of one
  organization can remove them from it, but cannot change their password, email,
  or second factor.
- **The app, its API, and its documentation use US spelling.**

### Fixed

- A search result says what matched in words, such as "account number" where it said
  "accountNumber".
- The import pages for passwords, IT Glue, and Hudu now show a **Choose file**
  button. The file field had no visible button before.
- **Restoring a deleted property, room, or rack that held racked devices works.** It
  was refused before with "Something this refers to was removed meanwhile". Entries
  still in the recycle bin from before the upgrade can be restored too.
- A restore now brings back tags, the responsible person, and relationships.
- The card shown over a device or a port when you point at it is wide enough to read
  and stays inside its drawing. On the ports page its left side was cut off, and a
  second tooltip covered its title.
- A backup that could not start during its hour starts up to three hours late instead
  of being skipped for the day.
- A backup archive larger than 2 GiB is read from disk a part at a time by the
  restore script, which could not open one before.
- A change saved while the connection dropped for a moment is now sent again by
  itself. It used to wait until the browser said it was back online, the app was
  opened again, or someone pressed **Sync now**, and a change that was being sent
  when the app closed could stay unsent.
- Pages hold still while they load, so a button no longer moves as you press it.
- The vault no longer says it is empty, and the ports page, a device's or rack's
  connections, and the topology map no longer show things as unplugged, while their
  data is still loading. If part of it cannot be read, the page says so and offers
  another try.
- The links to the far end of a cable, on the drawing of a device's ports, are large
  enough to press on a phone.
- Accepting or rejecting an imported row no longer undoes an edit someone made to
  the record after the import.
- **Racks** and its export open again for an organization with more than a hundred
  racks. A report whose places hold more than a hundred floor-plan images works too.
- A search longer than about 48 letters, or about 16 in an alphabet such as
  Japanese, finds what it should instead of answering with an error. The same goes
  for the account filter in the audit log and the change history.
- Long filter labels in the audit log are no longer cut off.
- A long client, floor, or device name no longer makes a page scroll sideways on a
  phone.
- A screen reader now says which login the buttons in a client's vault belong to.
- A link to a record that has since been deleted opens a page that says so and
  leads back to the home page. It showed one line of text before.
- Moving a property to another client follows your choice for each VLAN. It copied
  every VLAN before, whatever you chose.
- A picture placed under a floor plan keeps its proportions when the floor is still
  empty, so a distance measured across it matches one measured up it.
- The page of a property's own VLAN lists that property's ports only. It also listed
  ports of the client's other properties that use the same tag.
- On the Layer 3 map, selecting a device drawn in a second lane opens that device,
  and the count under the map counts it once.
- A report can carry every section when the report settings leave some out. Checking
  the last one went back to the settings before.
- A property kept on a phone tells a file that could not be read from one that is
  too large to keep.
- An import of more than 20,000 rows is refused before anything is sent. It stopped
  part of the way in before.
- An admin limited to one client is no longer shown settings that the server refuses
  them. The **Organization** page has their client's data export.

### Security

- Each organization's stored logins, access codes, vault entries, webhook secrets,
  and backup keys are encrypted with a key of its own. That key is itself encrypted
  with `CREDENTIAL_KEY`.
- An account or API token works in one organization at a time. A record of another
  organization gets the same "not found" answer as one that does not exist.
- Updated Hono and semver past two published advisories. One was in an adapter
  Cablefolio does not use, and the other in the build tools.
- **An API token can no longer change accounts or invitations**, whatever its
  scope. Before this release a write token made by an owner or admin could add an
  admin or set someone's password. If a token of yours may have leaked, revoke it
  and look through the audit log.
- Changing your email address asks for your current password, and the old address
  is told if mail is set up. A password reset by email now also revokes the account's API tokens.
- The first time an address is confirmed, API tokens and linked sign-ins added
  before that are removed, so nobody can prepare an account in someone else's name.
- Sign-in attempts are counted before the password is checked, so attempts sent
  together cannot slip past the lockout. IPv6 addresses are counted by network.
- The client portal no longer receives a property's access details or what its
  equipment cost. The client's copy of a report leaves out notes on Dante routes.
- Photos sent by guests are saved without the location inside them.
- Deleting a property closes its share links for good. Restoring it used to open them
  again.
- A client portal account can no longer list archived photos.
- The log line for a request cuts the secret of an unsubscribe or guest link short,
  as it did for share links, and Cloudflare's own request log is off by default.
- A login saved while the encryption key is being rotated is no longer overwritten.

### For contributors

- Most of the app's text lives in catalogs under `shared/i18n/`, and the linter
  refuses new text written straight into a component's markup. Some text built in
  code, such as a button's label while it works, is not in them yet, so the app is
  not ready to translate as a whole.
- Stylesheets use logical properties, such as `margin-inline-start` in place of
  `margin-left`, so that a right-to-left language can be added.
- The public website and its help center are built from `site/`, and share the user
  guide in `docs/guide/` with the app.

## [3.5.0] - 2026-12-05

- Every page was reworked to fit its screen, from a phone to an ultrawide monitor,
  in both themes. Words are no longer cut off, controls no longer cover each other,
  and rows line up.
- The Resources and Racks tables fit their columns to what they hold, and show when
  there is more to the side. On a phone, the wider tables in a report become one
  card per row.
- The rack page says how many more presets and device types there are, and shows
  device names whole on a phone.
- **Fit** on the topology map shows the whole map, and names on the map and on
  floor plans are easier to read.
- A label sheet can be seen whole on a phone, and a long path on a label wraps
  instead of being cut short.
- `scripts/smoke.sh` checks a deployment from outside. The build tools were updated
  past published security advisories.

## [3.4.2] - 2026-11-14

- **Profile** no longer shows a client portal account an error about the expiry
  digest, which is only for staff.

## [3.4.1] - 2026-11-14

- An AI client set up without its token is now asked for one. It was refused with a
  misleading error before.

## [3.4.0] - 2026-11-14

- Every import now goes to a review. New records are marked as not yet verified
  until someone accepts them, and a difference from an existing record is only
  proposed. Nothing already recorded is written over.
- Passwords can be imported from 1Password, Bitwarden, Keeper, LastPass,
  Passportal, or a spreadsheet, and whole exports from IT Glue and Hudu.
- **Settings › Backups** writes an encrypted archive of the records, photos, and
  files to your own S3 or R2 bucket every night.
- A read-only MCP server lets an AI client look things up with an API token. It
  never returns a stored login, access code, or vault entry.
- Staff can get a weekly or monthly email of what is about to expire, and
  checklists can have a due date.
- There are guided first steps, a sample client, and a gallery of templates for
  properties, device sets, checklists, and work orders.

## [3.3.2] - 2026-11-14

- The app is now called Cablefolio, and a deployment can show a name of its own,
  set in `APP_NAME`. Names that other systems rely on, such as the `X-ProjectMap-*`
  webhook headers, keep their earlier spelling.
- A chosen light or dark theme shows from the first load again.

## [3.3.1] - 2026-11-13

- Dates and times are written the same way on every page, in the reader's own
  format.
- The sheet for editing a device is wider on a desktop, with short fields side by
  side.
- A stray "Dismiss" tooltip no longer shows beside an open sheet.

## [3.3.0] - 2026-11-12

- Settings is a page with its sections in groups, and your picture opens an account
  menu.
- Resources, Racks, Stock, and the property map are in the top bar.
- Every button that is only an icon has a tooltip, for the pointer and the
  keyboard.
- Devices in a rack are all drawn at the same width, with new front pictures from
  1U to 4U.
- The rack palette has a search box, and less common actions on a row are under
  **More actions**.
- Pages, reports, and maps were tidied up for phones, wide screens, and the dark
  theme.

## [3.2.1] - 2026-11-11

- Source maps are no longer published with the app. They showed the original source
  of the browser code. The server's code and its secrets were never in them.

## [3.2.0] - 2026-11-11

- A stored login can be sent by a link that opens once, and a client can be asked
  for a login through the portal. An exposure report lists the secrets an account
  has seen that have not been changed since.
- Checklist templates can be edited, and a customer can sign off a checklist or a
  work order. Notes can be pinned as warnings, and an audit walk records when each
  device was last seen on site.
- The camera can read printed labels, and NFC tags can be written and read. Results
  import from Fluke and NetAlly testers, and a property's photos and files download
  as one ZIP.
- Devices, runs, and links can be edited many at a time, and links can be edited
  after they are made. Clients and properties can be archived. Racks can be shown
  side by side, and UPS and PDU load, switch stacks, and transceivers are recorded.
- The app has its own user guide, API reference, accessibility statement, and
  privacy notice.
- Fixes: saving an edit to a client, property, room, or rack no longer gives it a
  new short ID. Changing the credential key now covers webhook secrets and the
  recycle bin. An API path written with percent escapes can no longer get around
  the limits on an account.

## [3.1.0] - 2026-09-17

- Controls are smaller and pages denser on a desktop, and keep their full touch
  size on a phone.
- Pages use the whole width of a wide screen, with notes, photos, files, and
  history in a second column.
- A rack is drawn as a cabinet, with each port shown as its real connector.
  Equipment without ports has a front picture.

## [3.0.0] - 2026-09-16

- **Drawings.** Racks have a front and a back, show each device's ports, and take
  new devices by drag and drop. Floor plans have an editor for rooms, walls,
  devices, and runs, to scale. The topology map has wiring, signal-flow, and
  layer-3 views, and can be arranged by hand.
- **Cabling and ports.** Runs have cable IDs, a history of tester readings, and
  labels for both ends. Pathways, modular patch panels, patch schedules, and link
  aggregation are recorded.
- **Networks and devices.** VLANs, wireless networks, and internet circuits belong
  to the client, and each VLAN shows which addresses are taken. There are new types
  for AV, security, and other devices, and a record of purchases, service, and
  stock.
- **Records.** Clients and properties can hold articles, records with an expiry
  date, a password vault, custom asset types, and tags. The Resources tables list
  every record of a kind, and Ctrl+K opens a command palette.
- **Clients and jobs.** A client can have a portal sign-in and send service
  requests. Work orders list their materials. Reports download as Word, tables as
  Excel, and reports can carry your logo. An account can be limited to one client.
- **Safer changes.** Deleted items stay in a recycle bin for 30 days, and an edit
  can be reverted. Only an owner or admin can now reveal a stored secret.

## [2.1.0] - 2026-09-07

- A property can be kept offline, read, and edited with no signal. Changes are sent
  when the connection returns, and where two people changed the same thing, you
  choose which to keep.
- A read-only link shows a property's report to someone with no account, for up to
  30 days. Personal API tokens and signed webhooks connect other systems.
- Properties have contacts, encrypted access codes, files, checklists, a VLAN table,
  and a floor image with pins.
- Devices have a status, purchase and warranty dates, presets, a power budget, and
  outlet-by-outlet power. They can be imported from Fing, Meraki, UniFi, WiFi
  Explorer, or a spreadsheet, and labeled with QR codes.
- The home page is a dashboard with charts and a **Needs attention** list, and a map
  shows every property.
- Password-reset mail goes through Cloudflare Email Service. `RESEND_API_KEY` is no
  longer used.

## [2.0.0] - 2026-09-05

- Accounts can use an authenticator app as a second factor, see where they are
  signed in, and end those sessions. Password rules are stricter, and repeated
  failed sign-ins lock an account for 15 minutes. Everyone has to sign in again
  after this update.
- Owners and admins have a security audit log and a JSON export of all the records.
- Device logins are stored encrypted and shown only when revealed, and every reveal
  is recorded.
- Notes became a dated log that names who wrote each one. Photos are archived
  instead of deleted. Every account has a profile with a picture.
- The app can be installed on a phone. Properties have an inventory, photos, and a
  map, and gateways can record several WAN links.
- Forms open in a side panel, warn about unsaved changes, and close with the phone's
  Back button.

## [1.13.0] - 2026-09-03

- The property form suggests addresses as you type, when a Mapbox token is set.

## [1.12.0] - 2026-09-03

- **Swap device** replaces the hardware and keeps the name, place, port labels, and
  links. Changing a device's type or port count keeps the links that still fit.
- A cable run has a color and can be marked as a spare.
- Ports are drawn as the device's faceplate, colored by what is connected.
- An edit that leaves a field out no longer resets that field.

## [1.11.0] - 2026-09-03

- A cable run records where it goes as well as where it comes from. With a device at
  both ends, the link between them is made for you.

## [1.10.0] - 2026-09-03

- The topology map is drawn from the top down, starting at the internet connection,
  and each device opens its own page.
- **Pass through patch panels** hides the panels and draws each run from device to
  device.

## [1.9.0] - 2026-09-03

- The topology map can be filtered by room and by kind of link, and a filtered map
  can be saved as a view.

## [1.8.0] - 2026-09-03

- Every change is recorded with who made it, when, and what changed. Each page ends
  with its own history.

## [1.7.0] - 2026-09-03

- Search finds clients, places, devices, and cable runs by name, address, serial
  number, IP or MAC address, port label, notes, and more.

## [1.6.0] - 2026-09-03

- A trace lists a connection hop by hop, from a port through the patch panel and the
  cable run to the device at the far end.
- Patch panel ports have a front and a rear, and racks show how full they are.

## [1.5.0] - 2026-09-03

- A topology map shows a client's devices and the links between them. It downloads as
  SVG or PNG, and is in the reports.
- Devices can be dragged to another room or rack in the sidebar.

## [1.4.0] - 2026-09-03

- Racks are drawn to scale, and devices are reordered by dragging or from the
  keyboard. Shelves and drawers hold devices.
- Moving a device says which links the move would remove. Rooms, racks, and devices
  can be duplicated.

## [1.3.0] - 2026-09-03

- Several people can have accounts, as owner, admin, or user. Only an owner or admin
  can delete a client or a property.
- People can change their own password, and reset a forgotten one by email.

## [1.2.0] - 2026-09-03

- Devices can be linked by Ethernet, fiber, mesh, or VPN. The form offers only
  devices, ports, and cable runs that are free and within reach.
- Switches and patch panels have a ports screen that shows every port at once.

## [1.1.0] - 2026-09-03

- A new design for phones and desktops, with a sidebar tree of the client and an icon
  for every kind of device.
- Client, property, and room pages open with a summary of what they hold.
- A device with no name gets one from its type and the next free number.

## [1.0.0] - 2026-09-02

- The first version declared stable, with no new features. Report times are easier to
  read, and the message shown when PDFs are requested too quickly is clearer.

## [0.6.0] - 2026-09-02

- Reports for a client or a property, as a web page or a PDF.

## [0.5.0] - 2026-09-02

- Photos on rooms, racks, and devices, with captions. They are made smaller before
  upload and stored without the camera's metadata.

## [0.4.0] - 2026-09-02

- Pages to add, edit, move, and delete clients, properties, rooms, racks, devices, and
  cable runs, on a phone or a desktop.

## [0.3.0] - 2026-09-02

- The data model and the API for clients, properties, rooms, racks, devices, and cable
  runs.

## [0.2.0] - 2026-09-02

- Sign-in, with a limit on failed attempts, and light and dark themes.

## [0.1.0] - 2026-09-02

- The foundation: one Cloudflare Worker that serves the app and the API, the database,
  and the automated checks.
