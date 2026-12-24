# Importing and reviewing

{{APP_NAME}} takes in what another tool already knows: a scanner's device list, a spreadsheet of rooms, a password manager's export, or a whole IT Glue, Hudu, or NetBox export. Every import waits in a review until someone checks it. Nothing an import finds already recorded is ever written over without your say.

## Where an import starts

- **Devices from a scan or an inventory**: on a room's page, **Import devices** in the **Devices** heading (Fing, Meraki, UniFi, WiFi Explorer, IT Glue configurations, Hudu assets, or any spreadsheet).
- **Rooms, racks, cable runs, links, and tester results**: on a property's page, **More**, then **Import**. For tester results, see [Cable runs and testing](/help/cable-runs-and-testing#send-cable-ids-to-your-tester-and-bring-the-results-back).
- **Anything bigger**: open **Settings**, then [Imports](/imports), and choose a card: **Passwords**, **IT Glue export**, **Hudu export**, **NetBox export**, **Microsoft 365 & Google Workspace**, or **HaloPSA & Syncro snapshot**. An account limited to one client sees only the passwords card and the Microsoft 365 and Google Workspace card.

Every import reads a file you exported. {{APP_NAME}} never signs in to the other product.

Each file is read on your phone or computer. You see what it holds before anything is sent, and only the finished rows go to the server.

<!--plans-->Every plan, the Free plan included, imports spreadsheets, scanner exports, NetBox exports, Microsoft 365, Google Workspace, HaloPSA, and Syncro files, and passwords from 1Password, Bitwarden, Keeper, LastPass, or another spreadsheet. Importing from IT Glue, Hudu, or Passportal — their whole exports, their device lists, and their passwords files — comes with the paid plans; on the Free plan they are listed but cannot be chosen, with a note saying which plan has them.<!--/plans-->

## Check a room or a whole property against a scan

When you import devices into a room, the step where you say what each column fills has a box: **Reconcile against property (flag installed devices missing from this export)**. Leave it off when the file covers only part of the site. Check it when the file lists every device at the property.

With it on, {{APP_NAME}} compares the file with the property and says how many devices are added, changed, unchanged, and missing. A missing device is not removed: it waits in the review as a proposal to mark it **Retired**, and stays as it is until somebody accepts that row.

## Import passwords

1. Open [Imports](/imports) and press **Passwords**.
2. Under **Exported from**, choose the tool: 1Password (1PUX or CSV), Bitwarden (JSON or CSV), Keeper (JSON or CSV), LastPass, Passportal, IT Glue's passwords file, Hudu's passwords file, or **Another spreadsheet**.
3. Choose the **File** and the client the logins go into (**Into client**). When the export names a client for each login (Passportal, IT Glue, Hudu), check **File each login under the client the export names**: a client it names that is not here yet is made, and waits for review like everything else.
4. Check **As of**, the day the export describes, and press **Read the file**.
5. The page lists every login with its username, category, and folder. It says whether each has a password and a one-time code, and never shows either. A card, an identity, or a deleted item is not a login: it is listed with the reason and left out.
6. Press **Import … rows**.

Each password is sealed the moment it reaches the server, so it is never stored, logged, or shown in the clear. Revealing one later is recorded in the audit log like any reveal. Some one-time codes are ones the vault cannot generate, such as eight digits or a sixty-second period. For those, the whole code address is kept in the entry's sealed notes.

An encrypted export cannot be read. A Bitwarden export protected by a password or tied to the account is one. Export again as plain JSON or CSV.

For **Another spreadsheet**, choose which column holds the name, username, password, one-time code, address, notes, folder, and client before the logins are read.

## Import an IT Glue export

In IT Glue, open **Account**, then **Export Data**. Check **Include passwords** to bring them, and download the ZIP. In {{APP_NAME}}, press **IT Glue export** on [Imports](/imports), choose the ZIP, and press **Read the file**.

- Each organization becomes a client. One already here by that name is used, not doubled.
- Each location becomes a property, and each contact a contact.
- Each configuration becomes a device in its location's property, not yet placed in a room. One with no location goes to a property called **Imported devices**.
- Each password becomes a sealed vault entry, related to its configuration where the export names one.
- Each document becomes an article in its folder. Its text keeps headings, lists, tables, and bold or italic words; scripts, styles, and embedded frames are dropped. Attached files go on the device or property they belong to, and a document's images and files go on the client. Uncheck **Bring the documents’ images and the attached files too** to skip them.
- A flexible asset that is an SSL certificate, a domain, a license, or a contract becomes a record with its expiry. Any other flexible asset becomes an article listing its fields.

Some entries in an archive are left out and named with the reason:

- a name that climbs out of the archive
- an encrypted entry
- an entry past 256 MB
- an entry that claims to inflate many times its size

## Import a Hudu export

In Hudu, open **Admin**, then **Export Data**, and download the CSV export. Racks, IPAM, and website monitoring are in no CSV Hudu writes. To bring them, save the API's lists as JSON files: `rack_storages` and `rack_storage_items`, `networks` and `vlans`, `websites` and `expirations`. In {{APP_NAME}}, press **Hudu export** on [Imports](/imports) and choose the ZIP with any JSON files beside it.

- Each company becomes a client, with its address as a property.
- Each asset becomes what its layout is:
  - People: a contact.
  - Locations: a property.
  - Licenses, domains, certificates, or contracts: a record.
  - Devices: a device.
  - Anything else: an article listing its fields.
- Each knowledge base article becomes an article. An article in Hudu's central knowledge base belongs to no company and is left out.
- Each password becomes a sealed vault entry related to its asset.
- Each monitored website becomes a domain record with its expiry, and its certificate's expiry when Hudu has one.
- Each network on a VLAN becomes that VLAN with its subnet. A network on no VLAN is kept as a note.
- Each rack goes in a room called **Imported — to sort**, with its devices in their order, top down.

## Import a NetBox export

Press **NetBox export** on [Imports](/imports). It reads the JSON that NetBox's API returns, the CSV files its tables export, or a ZIP of either.

- Each tenant becomes a client, each site a property, and each location a room.
- Racks become racks, and devices become devices in their rack in order, from the top down, with the MAC addresses of their interfaces.
- VLANs and prefixes become VLAN rows, and contacts become contacts.
- Each cable becomes a line in a note on its device. It is not made into a link, so draw the links you want to trace yourself.

## Import Microsoft 365 or Google Workspace files

Press **Microsoft 365 & Google Workspace** on [Imports](/imports), choose the **Directory platform** and the client, and give it the files exported from the admin center: JSON, CSV, or a ZIP. Users become contacts. Licenses and domains become records. Managed computers and phones become devices, not yet placed in a room. Everything is marked with the **As of** day you set.

## Import HaloPSA or Syncro files

Press **HaloPSA & Syncro snapshot** on [Imports](/imports), choose the **PSA platform**, and give it the exported JSON, CSV, or ZIP. Clients, sites, contacts, and assets become records here, and tickets become notes marked with the day of the export. Nothing is sent back to the other system.

## Review an import

Every import lands in a review: open it from the link the import ends with, or from [Imports](/imports). The buttons above the rows say how many are **To review**, **Verified**, **Rejected**, **Already recorded**, and **Skipped**; press one to list only those, or **All** for every row. Each row says what it is, where it lands, and what became of it:

- **New**: the import made this record. Until someone accepts it, its page carries a banner naming the import. A vault entry is marked **Imported, not yet verified**.
- **Change proposed**: the record was already here and the file says something different. Each field shows what is recorded, struck through, and what the file says. A password or other sealed field is named but never shown.
- **Missing from export**: the device is recorded and the file, which was to list every device at the property, does not have it. Accepting marks it retired; rejecting keeps it installed.
- **Already recorded**: the record matches the file; there is nothing to decide.
- **Skipped**: the row could not be used, and the reason is given.

Press **Accept** to verify a new record or apply a change. Press **Reject** to remove a new record, or to drop a change. A place, device, or run it removes goes to the recycle bin, as any delete does. **Accept all** and **Reject all**, in the **Imported rows** heading, work through every waiting row, with their progress on screen.

Some decisions are refused, and the reason is listed:

- accepting a change after someone has edited the same field since the import, or a new password after any edit to that vault entry
- rejecting a record that holds something the import did not bring, such as a device added by hand or a photo, or something already verified
- rejecting a client or a property, unless you are an owner or admin
- rejecting a contact, article, record, VLAN, or vault entry someone has edited since, as those do not go to the recycle bin: remove it by hand
- deciding on anything in a client or property that is archived by now

Every decision is written in the record's history and the audit log.

## Review from the keyboard

Click a row, or tab to the list, then:

- **↓** and **↑**, or **J** and **K**: move between rows.
- **A**: accept the row, or every selected row.
- **R**: reject the row, or every selected row.
- **Space**: select or clear the row.
- **X**: select every waiting row on the page.
- **Shift+A**: accept every waiting row in the import.

A long import is listed {{IMPORT_REVIEW_PAGE_SIZE}} rows at a time; use **Next** and **Previous** to page through it.

## Large exports

A migration is sent {{IMPORT_CHUNK_ROWS}} rows at a time, and one import holds up to {{IMPORT_BATCH_MAX_ROWS}} rows. The page shows how many have gone. If the connection drops part-way, press **Carry on from row …**: rows already sent are recognized and not imported twice. What has arrived is already in the review.
