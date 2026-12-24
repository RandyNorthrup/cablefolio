# Reports and sharing

Every client and property has a report: what is recorded under it as a page to print, a PDF, or a Word document. Its tables also download as spreadsheets. An owner or admin can share a property's report through a link that needs no sign-in.

## Open or download a report

On a client's or property's page, open **Reports** and find **Report**.

- **View report** opens the report as a page in a new tab, ready to read or print.
- **Download PDF** saves it as a PDF.
- **Download Word** saves it as a Word document.
- **Handover pack**, on a property, saves one ZIP of everything the client needs. See [Hand a site over](/help/reports-and-sharing#hand-a-site-over).

The report covers every property, room, rack, device, and cable run under the client or property: the topology map and wiring diagram, rack drawings, floor plans with numbered markers, patch schedules, VLAN tables, power feeds, checklists, work orders, and more. On a phone each row of a wide table is shown as a card, and the maps scroll sideways at a size you can read; a printed or PDF copy fits them to the page.

Each room, rack, and device shows up to {{REPORT_PHOTOS_PER_NODE}} photos. A report with a very large number of photos leaves some of them out to stay a size that opens. Either way it says how many more are in the app.

## Choose the report's sections

1. In the **Report** heading, press the sections button (it reads **All sections**, or how many are chosen).
2. Check the sections this download should carry, such as **Photos**, **Topology map**, **Wiring diagram**, **Notes**, **Files**, **Checklists**, or **Service history**.
3. Close the sheet and download as usual.

Your choice is kept on this device. **Use the report settings’ defaults** goes back to the defaults an admin set.

## Hand a site over

On a property's page, open **Reports** and press **Handover pack**. The ZIP holds:

- the as-built report as a web page, a Word document, and a PDF, with the photos in it;
- the equipment list, the cable schedule with its test results, the tester readings, the patch schedule, and the warranties, as spreadsheets;
- the customer sign-offs, with the drawn signatures;
- the property's files, such as manuals and test results. Invoices, and voice and video memos, are left out;
- a list of the contents.

The report in the pack is always the client's copy, with no internal notes, access details, purchase details, or stored logins, and it follows the sections you chose. An internet circuit in it does name the client's account number with the provider. The spreadsheets in your copy name suppliers and purchase orders where they are recorded; the copy a client downloads from the portal leaves those and the files out. If the PDF cannot be made at that moment, the pack comes without it and the list of contents says so.

## Download a table

Under **Spreadsheets**, in **Reports**, each table has a row of its own: its name, the button that picks its columns, and its downloads, **CSV** for a spreadsheet or label tool and **Excel** for a workbook:

- **Equipment** — on a client or a property.
- **Cable schedule**, **Patch schedule**, and **Labels** — on a property.

The columns button chooses the table's columns and their order; that choice is kept on this device too.

## Brand the reports

An owner or admin can set what every report carries.

1. Open **Settings**, then **Report branding**.
2. Under **Logo**, press **Choose a logo** (or **Replace the logo**). **Remove the logo** takes it off.
3. Under **Words and sections**, fill in the **Company name**, a **Cover line** (who prepared it and how to reach them), and a **Footer line** (a confidentiality note, a registration number).
4. Check the sections a report includes unless a download chooses its own.
5. Press **Save report settings**.

Only the owner, or an admin not limited to one client, can change them. A share link and the client portal leave out what they always do, whatever is chosen here.<!--plans--> Report branding comes with the Pro and Business plans.<!--/plans-->

## Share a property's report

An owner or admin sees **Share** in the **Reports** part of each property's page.

1. Press **New share link**.
2. Add a **Label** saying who it is for, such as "For the landlord".
3. Set **Expires in (days)**, from {{SHARE_LINK_MIN_DAYS}} to {{SHARE_LINK_MAX_DAYS}}.
4. Press **New share link**.
5. Copy the address shown and press **Done**. It is shown only this once.

Anyone with the address can open a read-only copy of the property's report — rooms, devices, runs, contacts, and photos — with no sign-in, until it expires or is revoked. Notes, access facts, files, checklists, and what a device cost and who supplied it are left out. It is never the PDF, a CSV, or a client report.

Each link in the list shows when it expires, how many times it was opened, and when it was last opened.

<!--plans-->The Free and Starter plans keep one live share link at a time: once it is in use, **New share link** is grayed out until it is revoked or expires. On the Free plan, the shared page and every report end with "Made with {{APP_NAME}}".<!--/plans-->

## Revoke a share link

- Press **Revoke** on a link and confirm. It stops working at once; anyone still holding it sees a "not available" page. Expired and revoked links are kept under **Expired and revoked**.
- To close every link at once, open **Settings**, then **Organization**, and press **Revoke every share link** in the **Share links** section.

## Let a guest add to one property

A subcontractor or a site contact can add photos and notes to one property through a link, with no account. An owner or admin makes the link.

1. On the property's page, open **Reports** and press **New guest pass** in **Guest contributors**.
2. Type the **Guest name or company**, and an **Email** if you want it on record.
3. Under **Permissions**, choose **Photos and notes**, or the wider choice that also takes cable runs and test or plan files.
4. Choose when it **Expires after**, {{GUEST_PASS_MAX_DAYS}} days at most, and add a **Scope note** saying what the work is.
5. Press **New guest pass**, copy the link, and send it. It is shown only this once.

The guest's page shows the property's name and a list of its rooms and devices to attach things to. It shows no logins, access codes, notes, IP addresses, or other properties, and nothing already recorded can be changed from it. What the guest sends is filed on the property at once, marked with the guest's name; a photo is saved without the location and camera details inside it. One pass takes up to {{GUEST_PASS_MAX_CONTRIBUTIONS}} contributions. **Revoke** closes the link; what was sent stays.<!--plans--> Guest passes come with the Business plan.<!--/plans-->

## Seal a snapshot for an auditor or insurer

A snapshot is a copy of a property's record on one day that cannot be changed afterwards. It is for an audit, an insurance form, or a formal handover.

1. On the property's page, open **Reports** and press **Freeze snapshot** in **Audit snapshots**. An owner or admin can do this.
2. Give it a **Snapshot label**, choose the **Purpose**, and press **Freeze snapshot**.

The ZIP holds the client's copy of the report, the equipment list, the cable schedule, and the checklists with their sign-offs. Stored logins, access codes, internal notes, purchase details, and work orders are left out. On each snapshot:

- **Download ZIP** saves it, and **Attestation** opens a certificate to print.
- **Verify hash** checks that the stored file is still exactly the one that was sealed.
- **Sign off** records who accepted it. The client can do this from the portal too. A signed snapshot cannot be deleted on its own; it goes only with its property or the organization.

<!--plans-->Making a snapshot comes with the Business plan. Snapshots already made can still be read, downloaded, and signed on any plan.<!--/plans-->

> Reports, PDFs, and downloads need a connection. See [Offline](/help/offline#what-needs-a-connection).

A client with their own portal sign-in can download their reports without a share link. See [The client portal](/help/client-portal).
