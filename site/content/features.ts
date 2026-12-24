// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { SITE } from '../config.ts';
import type { Feature } from './types.ts';

/** Label reading and NFC carry "(beta)" until they are field-tested on phones (site/config.ts). */
const BETA = SITE.claims.scanningFieldTested ? '' : ' (beta)';

// The feature areas, one page each under /features/<slug>/ and a card on the
// home page and the features index. Every claim here is something the app
// does today, as its user guide (docs/guide) describes it;
// each page links to the guide's articles for the steps. A claim about
// something not yet built or not yet field-tested is gated by a flag in
// site/config.ts `claims`.

export const FEATURES: readonly Feature[] = [
  {
    slug: 'racks-and-elevations',
    name: 'Racks and elevations',
    title: 'Rack elevation software: front and back rack diagrams',
    description:
      'Draw every rack as it hangs: front and back elevations at true U scale, drag-to-mount devices, reservations, device presets, and switch stacks, on a phone or a desktop.',
    lead: 'Cablefolio draws each rack as the real cabinet — front and back elevations at true U scale — so anyone can see what is mounted where before they open the door.',
    summary: 'Front and back elevations at true U scale, drag-to-mount, reservations, and presets.',
    icon: 'rack',
    screen: 'rack',
    highlights: [
      'Front and back elevations, every device at one 19-inch width with its ports drawn on it',
      'Drag a device type or a saved preset onto the rack, or add one in a free space',
      'Reserve units for planned gear and number from the top or the bottom',
      'Several racks side by side, switch stacks, shelves, blanks, and cable managers',
    ],
    sections: [
      {
        heading: 'A rack you can read at a glance',
        body: 'A rack page draws the cabinet as it hangs, each device labeled with the units it covers. Every range of units is written one way, such as **U33–32**, on the drawing, the device page, the labels, the reservations, the history, and the report, so a technician on site and an engineer in the office talk about the same space.\n\nThe back face shows the PDUs and full-depth gear. Half-unit heights, depth, and mount type are recorded per device, and a rack can count its units from the top or the bottom to match the stencil on the rails.',
      },
      {
        heading: 'Build it fast, keep it right',
        body: 'Drag a device type or a saved preset from the palette onto the rack, then drag a device by its grip to reorder it. **Undo** and **Redo** step through reorders. A preset fills the type, make, model, height, and details, and draws the model’s front and back faces.\n\n**Reserve units** keeps space for planned gear: placing a device there asks first. **Swap device** replaces the hardware but keeps the place, the name, the port labels, and the links on ports the new device has.',
      },
      {
        heading: 'Part of the whole site',
        body: 'A rack lives in a room of a property of a client, so its devices carry their links, power feeds, credentials, photos, and history. The same rack prints in the property’s report and opens from the QR label on its door. See [ports and cable runs](/features/ports-and-cable-runs/) for what connects to it.',
      },
    ],
    faq: [
      {
        question: 'Can Cablefolio draw both the front and the back of a rack?',
        answer:
          'Yes. Every rack has a front and a back elevation at true U scale; full-depth devices and PDUs show on the back face, and the choice of face is one press on the rack page.',
      },
      {
        question: 'Does Cablefolio support device presets for common hardware?',
        answer:
          'Yes. Any device can be saved as a preset with its type, make, model, height, details, and drawn front and back faces. Presets can be imported and downloaded as a file, and changing a preset never changes devices already made from it.',
      },
      {
        question: 'Can I reserve rack units for equipment that has not arrived?',
        answer:
          'Yes. Reserve units keeps a range for planned gear; anyone placing a device there is asked to confirm, so the space is not taken by accident.',
      },
    ],
    articles: ['places-and-devices', 'ports-and-links'],
    related: ['ports-and-cable-runs', 'labels-qr-and-nfc', 'reports'],
  },
  {
    slug: 'ports-and-cable-runs',
    name: 'Ports and cable runs',
    title: 'Patch panel documentation, switch port mapping, and cable runs',
    description:
      'Document both sides of every patch panel, map every switch port, trace any connection end to end, and keep each cable run with its cable ID, pathways, and Fluke or NetAlly test results.',
    lead: 'Cablefolio records what every port connects to and every cable run between them — with cable IDs, pathways, and tester readings — so any connection can be traced end to end from a phone.',
    summary:
      'Faceplates, patch panels, end-to-end trace, cable IDs, pathways, and tester readings.',
    icon: 'cable',
    screen: 'ports',
    highlights: [
      'A faceplate per device, colored by state: complete, incomplete, run landed, or free',
      'Patch panels with an A side and a B side, and a patch schedule per panel',
      'Trace a link hop by hop, through every patch panel, to the far end',
      'Cable runs with cable IDs, pathways and fill, and certification tester readings',
    ],
    sections: [
      {
        heading: 'Every port, and what it reaches',
        body: 'A switch, patch panel, or any device with numbered ports gets a faceplate on its page. Tap a port to see its label, VLAN, PoE, and what it is connected to; on a rack’s drawing, resting the pointer on a port lights its whole connection chain. Ports can be edited in bulk — label, VLAN, speed, duplex, PoE mode — for a range at once.\n\nLink groups record link aggregation and port mirrors, and a device that hangs off a port, such as a phone off a switch port, is followed by the trace and the topology map.',
      },
      {
        heading: 'Cable runs with their proof',
        body: 'A cable run is one pulled cable with its own cable ID, unique within the property, from one end to the other. Leave the ID blank to take the next number in the sequence, or read it off the label with the camera. Add a run at a time, or many from a pattern with a counter and the panel port each lands on.\n\nEach run keeps every certification tester reading: result, wiremap, measured length, NEXT margin, and insertion loss. Results can be imported from Fluke LinkWare PC, LinkWare Live, and NetAlly Link-Live exports, checked against the runs before anything is written. Runs never tested, failed, marginal, or longer than their cable type allows are counted under **Needs attention**.',
      },
      {
        heading: 'Pathways and fill',
        body: 'Conduits, trays, J-hooks, sleeves, risers, and ducts are pathways with a capacity. Thread runs through them and each pathway shows how full it is; one over capacity is flagged. A run’s page lists every pathway it travels through, so a re-pull starts with the route.',
      },
    ],
    faq: [
      {
        question: 'Can Cablefolio trace a connection through patch panels?',
        answer:
          'Yes. The cable trace walks a link hop by hop — each device port, each patch panel port and its side, and the run traveled — to the far end, and every device in it opens its own page.',
      },
      {
        question: 'Can I import cable certification results?',
        answer:
          'Yes. Cablefolio reads the CSV exports of Fluke LinkWare PC, LinkWare Live, and NetAlly Link-Live, previews which rows match a cable run before writing anything, and records each matched reading on its run.',
      },
      {
        question: 'Does Cablefolio track conduit and tray fill?',
        answer:
          'Yes. Each pathway has a kind and a capacity in cables; runs are threaded through it, its fill is shown, and a pathway over capacity is flagged under Needs attention.',
      },
    ],
    articles: ['ports-and-links', 'cable-runs-and-testing', 'importing'],
    related: ['racks-and-elevations', 'floor-plans-and-topology', 'labels-qr-and-nfc'],
  },
  {
    slug: 'floor-plans-and-topology',
    name: 'Floor plans and topology',
    title: 'Network floor plan software, drop maps, and topology diagrams',
    description:
      'Draw floors with rooms, walls, outlets, cameras, and access points, pin devices and runs on them, and see each client’s network as topology, wiring, signal-flow, and layer-3 maps.',
    lead: 'Cablefolio puts the network on the building — drawn floor plans with every device and run pinned where it is — and draws each client’s network as a topology map built from the links you record.',
    summary:
      'Drawn floors with devices and runs, and topology, wiring, signal-flow, and layer-3 maps.',
    icon: 'map-pin',
    screen: 'floor-plan',
    highlights: [
      'Floors with rooms, walls, outlets, cameras, access points, devices, and markups',
      'Set a scale and get a run’s straight-line length from the plan',
      'Topology, wiring, signal-flow, and layer-3 views of the same devices',
      'Saved views with their own address, and SVG, PNG, draw.io, and Mermaid downloads',
    ],
    sections: [
      {
        heading: 'Floor plans that know what is on them',
        body: 'A property carries drawn floors, ground-up, plus a sheet for the grounds outside. Draw rooms and walls with corners that snap square, place outlets, cameras, and access points, and pin devices into the rooms they belong to. The plan draws the runs and links between pinned devices, colored by cable type with a key.\n\nTrace over an uploaded drawing, a photo, or a sheet of a PDF, color rooms by devices or ports in use, show what each camera sees, and mark the plan up with notes, arrows, revision clouds, and punch pins for work still to do. A room can also carry a simpler plan picture with its devices pinned on it, with revisions that carry the pins over.',
      },
      {
        heading: 'Topology drawn from what you recorded',
        body: 'The topology map draws a client’s network from the internet down — every device beneath what it links to, with the runs between them — from the links already on the map. There is nothing to discover and nothing to poll: Cablefolio is documentation, not monitoring.\n\nSwitch the same devices between **Topology**, **Wiring**, **Signal flow** for AV, and **Layer 3** with subnets as lanes. Narrow by room, link kind, or run status, pass through patch panels, rearrange by dragging, and save the result as a named view with its own address.',
      },
      {
        heading: 'Take it with you',
        body: 'Download a map as SVG to edit, PNG to share, a draw.io file to rework in draw.io, or Mermaid text to paste into a document. The map and the floor plans also print in the client and property [reports](/features/reports/).',
      },
    ],
    faq: [
      {
        question: 'Does Cablefolio discover the network automatically?',
        answer:
          'No. Cablefolio is documentation, not monitoring: it never scans or polls a network. Its topology map is drawn from the devices and links recorded on the map, and devices can be imported from Fing, Meraki, UniFi, and other exports.',
      },
      {
        question: 'Can I export a topology diagram to draw.io or Visio?',
        answer:
          'To draw.io, yes. Cablefolio downloads its topology views as SVG, PNG, draw.io, and Mermaid files. It does not write Visio files.',
      },
      {
        question: 'Can I measure cable lengths from a floor plan?',
        answer:
          'Yes. Once a floor has a scale, a run between two pinned devices offers its straight-line distance as the shortest the cable could be; it is filled in only when you choose it.',
      },
    ],
    articles: ['floor-plans', 'topology'],
    related: ['ports-and-cable-runs', 'reports', 'racks-and-elevations'],
  },
  {
    slug: 'labels-qr-and-nfc',
    name: 'Labels, QR codes and NFC',
    title: 'Cable labeling software: QR labels, wire flags, and NFC asset tags',
    description:
      'Print QR labels and wire flags for every room, rack, device, panel, and run on sheets, tape, or thermal rolls, then scan a label, read printed text, or tap an NFC tag to open the record.',
    lead: 'Cablefolio prints a QR label for every room, rack, device, patch panel, and cable run, so scanning one on site opens its record — and reads serials, MACs, and printed labels with the phone’s camera.',
    summary: `QR labels and wire flags on sheets, tape, or thermal rolls; camera and NFC lookup${BETA}.`,
    icon: 'printer',
    screen: 'labels',
    highlights: [
      'Labels for rooms, racks, devices, patch panels, and runs, with the lines you choose',
      'Letter or A4 sheets, 12, 18, or 24 mm tape, and 2 × 1 in thermal rolls',
      'Wire flags for both ends of every run, with the cable ID and the far end',
      `Scan a QR code, read printed text on the phone${BETA}, or tap an NFC tag${BETA}`,
    ],
    sections: [
      {
        heading: 'Print exactly the labels the job needs',
        body: 'From a property, a room, or a rack, check what to print — the property, rooms, racks, devices, patch panels, runs — and the lines each label carries: type, path, short ID, serial, IP address, cable ID, far end. Choose the stock and print; the count says how many labels and sheets that is and warns when a label has no room for every line. Wire flags print a flag for each end of every run.',
      },
      {
        heading: 'Scan to open, on site',
        body: 'On a phone, **Scan a code** opens the record behind one of Cablefolio’s QR labels; any other code is searched for as text. In a browser that cannot read codes, the phone’s own camera app opens a label instead. Where there is no QR code — a manufacturer’s sticker, a hand-written cable tag — the camera reads the printed words on the phone itself, even with no signal, matching against the properties kept offline.\n\nThe same reader fills a device’s serial number and MAC address, and a run’s cable ID, from the label. A MAC’s maker is named from its prefix as a hint.',
      },
      {
        heading: `NFC tags${BETA}`,
        body:
          'Write an NFC tag for a room, rack, device, or run and tap it later to open the record. A written tag can be locked read-only for good. Writing needs Chrome on Android; iPhones can read the tags.' +
          (BETA === ''
            ? ''
            : ' Label reading and NFC are in beta while they are tested on more phones.'),
      },
    ],
    faq: [
      {
        question: 'What label stock does Cablefolio print on?',
        answer:
          'Letter or A4 sheets of die-cut labels, 12, 18, and 24 mm tape, and 2 × 1 inch thermal rolls. Tape and thermal rolls print one label per page at the label’s size.',
      },
      {
        question: 'Does label reading work without a signal?',
        answer:
          'Yes. Reading printed text happens on the phone itself, and with no signal it matches against the properties kept offline on that device.',
      },
      {
        question: 'Can Cablefolio write NFC tags on an iPhone?',
        answer:
          'Writing NFC tags needs Chrome on Android, because it uses Web NFC. iPhones can still read the tags Cablefolio writes.',
      },
    ],
    articles: ['labels-and-qr-codes', 'offline'],
    related: ['offline-field-app', 'racks-and-elevations', 'ports-and-cable-runs'],
  },
  {
    slug: 'offline-field-app',
    name: 'Offline field app',
    title: 'Offline network documentation app for field technicians',
    description:
      'Keep a property on the phone before a visit and keep recording with no signal: devices, cable runs, notes, and photos wait in a queue and sync in order, with conflicts shown rather than overwritten.',
    lead: 'Cablefolio keeps working in a mechanical room, a basement, or an elevator: keep a property on the phone before you go, and what you record with no signal is queued and sent, in order, when the signal returns.',
    summary:
      'Keep a property on the phone, work with no signal, and sync in order with clear conflicts.',
    icon: 'cloud',
    screen: 'offline',
    highlights: [
      'Keep a whole property on the phone, with photo thumbnails and files',
      'Add and edit rooms, racks, devices, and cable runs, add notes and photos, and check off steps offline',
      'A queue that sends oldest first and holds back whatever depends on a change that did not land',
      'Conflicts held for a person to settle: keep mine, or take theirs',
    ],
    sections: [
      {
        heading: 'Built for sites with no signal',
        body: 'Cablefolio is phone-first and installs as a web app. Before a visit, press **Keep offline** on a property and the property is copied to the phone, with each photo’s thumbnail and the files small enough to keep. Anything opened with a signal can be read again without one.\n\nWith no signal, edit as usual: clients, properties, rooms, racks, and devices with their ports; cable runs one at a time or from a pattern; contacts, VLANs, and circuits; notes, photos, and files; the steps of a checklist; and an audit walk. A photo taken offline shows at once from the copy waiting to upload.',
      },
      {
        heading: 'A queue you can trust',
        body: 'Changes wait in order and send themselves, oldest first, as soon as the browser is back online. A change that depends on another waits for it, so a device added to a new room never arrives before its room. A refused change shows the server’s own reason.\n\nIf someone else changed the same record meanwhile, the change is held, not applied: compare what you changed with what the server has, and choose. Nothing is decided for you.',
      },
      {
        heading: 'Honest about what needs a connection',
        body: 'Signing in, linking ports and power feeds, moving a device, drawing on a floor plan, revealing stored credentials, share links, and server-wide search say “Could not reach the server” rather than pretend to work offline, and reports and PDFs need a connection too. Credentials, access codes, and API tokens are never kept on the device. Read the [offline guide](/help/offline/) and [how sync works](/help/offline-sync/).',
      },
    ],
    faq: [
      {
        question: 'Does Cablefolio work offline?',
        answer:
          'Yes. Keep a property on the phone before a visit and add or edit rooms, racks, devices, and cable runs, add notes, photos, and files, and check off a checklist’s steps with no signal. Changes are queued and synced in order when the connection returns. Linking ports, moving devices, drawing on a floor plan, and reports need a connection.',
      },
      {
        question: 'What happens if two people edit the same record offline?',
        answer:
          'The later change is held as a conflict instead of overwriting the other. The technician compares what they changed with what the server has, then keeps theirs or takes the server’s.',
      },
      {
        question: 'Is Cablefolio a native app?',
        answer:
          'Cablefolio is a progressive web app: it runs in the phone’s browser, can be added to the home screen, and keeps working offline, with nothing to install from an app store.',
      },
    ],
    articles: ['offline', 'offline-sync', 'labels-and-qr-codes'],
    related: ['labels-qr-and-nfc', 'client-portal-and-sharing', 'security'],
  },
  {
    slug: 'client-portal-and-sharing',
    name: 'Client portal and sharing',
    title: 'Client portal, share links, and one-time secret links',
    description:
      'Give each customer a read-only portal with their sites, checklists, sign-offs, photos, and reports, share a property report by an expiring link, and send a login once by a link that burns after reading.',
    lead: 'Cablefolio gives each customer their own read-only portal — their sites, what is installed, checklists and sign-offs, photos, and reports — and lets the team share a report or a single login by a link.',
    summary:
      'A read-only customer portal, expiring share links, one-time secret links, and credential requests.',
    icon: 'user',
    screen: 'portal',
    highlights: [
      'A portal sign-in for each customer, limited to their own records, that takes no seat',
      'Service requests raised in the portal and answered by the team',
      'Read-only share links to a property’s report that expire and can be revoked',
      'One-time secret links and credential requests instead of logins sent by email',
    ],
    sections: [
      {
        heading: 'A portal your customers can use',
        body: 'The portal is part of the Pro and Business plans, and there when you run Cablefolio yourself. A client account reads that one client’s record: properties, what is installed room by room, contacts, checklists and their sign-offs, photos, and the report as a page, a PDF, or a Word document. Its copy of the report leaves out the team’s internal notes, files, access details, and credentials. There is no search, no tree, and nothing from any other client. Portal sign-ins never take a staff seat.',
      },
      {
        heading: 'Requests and logins, without email',
        body: 'Customers raise service requests in the portal and read the team’s replies there. When the team needs a login only the customer holds, it asks in the portal; what the customer sends is encrypted the moment it arrives and filed for review.\n\nThe other way round, a manager can send one stored login by a **one-time link** that lives up to seven days, asks before it shows anything, and shows nothing once opened. Link previews in chat apps and email cannot use it up.',
      },
      {
        heading: 'Share a report with anyone',
        body: 'A share link gives someone without an account — a landlord, an inspector, another trade — a read-only copy of one property’s report until it expires (thirty days at most) or is revoked. Each link shows when it was last opened and how often. Notes, access facts, files, and checklists are always left out. Free and Starter have one share link at a time; Pro and Business have any number.',
      },
      {
        heading: 'Let a subcontractor add to one property',
        body: 'A **guest pass** is a link for a guest without an account. From it they can add photos and notes to one property, or cable runs and files too if you allow it, for as many days as you choose ({{GUEST_PASS_MAX_DAYS}} at most). They see no logins, no notes, and no other property. Guest passes are on the Business plan, and there when you run Cablefolio yourself.',
      },
    ],
    faq: [
      {
        question: 'Do client portal users count as seats?',
        answer:
          'No. Client portal sign-ins never take a staff seat on any Cablefolio plan; the portal is part of the Pro and Business plans.',
      },
      {
        question: 'What can a customer see in the client portal?',
        answer:
          'Their own properties, what is installed, contacts, checklists and sign-offs, photos, service requests, and their reports. They never see the team’s internal notes, files, access codes, credentials, or any other client.',
      },
      {
        question: 'How do one-time secret links work?',
        answer:
          'A manager sends one stored login by a link that expires within seven days. The page asks before revealing anything, shows the username and password once, and then shows nothing; preview bots cannot spend it.',
      },
    ],
    articles: ['client-portal', 'reports-and-sharing', 'accounts-and-security'],
    related: ['reports', 'security', 'api-and-webhooks'],
  },
  {
    slug: 'reports',
    name: 'Reports and handover',
    title: 'As-built reports, handover documentation, and customer sign-off',
    description:
      'Hand every site over properly: checklists the customer signs on site, and a branded as-built report: a page or a PDF with rack drawings, floor plans, topology, schedules, and test results, or a Word document of the same facts.',
    lead: 'Cablefolio turns everything recorded under a client or a property into the handover: checklists the customer signs on site, and an as-built report — a page to print, a PDF, or a Word document — with QR codes back to the live record.',
    summary:
      'Customer sign-off on site, and branded HTML, PDF, and Word as-builts from the live record.',
    icon: 'file-text',
    screen: 'report',
    highlights: [
      'Rack drawings, floor plans with numbered markers, topology and wiring maps',
      'Patch schedules, cable schedules, VLAN tables, power feeds, checklists, work orders',
      'Your logo, company name, cover line, and footer on every report',
      'Equipment, cable, patch, and label tables as CSV or Excel',
      'Checklists with photo-required steps, and the customer’s signature on the phone',
      'A handover pack: one ZIP with the report, the schedules, the test results, and the sign-offs',
    ],
    sections: [
      {
        heading: 'The handover document, written for you',
        body: 'Every client and property has a report covering each room, rack, device, cable run, and photo under it: the topology map and wiring diagram, rack drawings, floor plans with numbered markers and a legend, patch schedules, VLAN tables, power feeds, checklists with their sign-offs, work orders, and more. Choose the sections a download carries, and open it as a page, a PDF, or a Word document. The Word document carries the facts as text and tables, without the drawings and photos.',
      },
      {
        heading: 'One file to hand over',
        body: 'Press **Handover pack** on a property and get one ZIP: the report as a web page and a PDF, with the photos in them, and as a Word document; the equipment list, the cable schedule with its test results, the patch schedule, and the warranties as spreadsheets; and the customer’s sign-offs. It is always the client’s copy of the report, with no internal notes and no logins. On the Business plan, and when you run Cablefolio yourself, you can also seal a dated snapshot of a property for an auditor or an insurer.',
      },
      {
        heading: 'Branded, and honest about what it shows',
        body: 'On the Pro and Business plans, and when you run Cablefolio yourself, an owner or admin sets the logo, the company name, a cover line, a footer line, and the default sections. A share link and the client portal always leave out internal notes, access facts, files, and credentials, whatever the settings say.',
      },
      {
        heading: 'Tables for the next tool',
        body: 'Equipment, cable schedule, patch schedule, and label tables download as CSV or an Excel workbook, with the columns and order you pick. CSV downloads defuse formula characters, so a cell cannot run as a spreadsheet formula. A documentation completeness score shows what is still missing before a handover.',
      },
    ],
    faq: [
      {
        question: 'What formats do Cablefolio reports come in?',
        answer:
          'Reports open as an HTML page ready to print and download as PDF or Word. Tables — equipment, cable schedule, patch schedule, and labels — download as CSV or Excel.',
      },
      {
        question: 'Can reports carry my company’s branding?',
        answer:
          'Yes, on the Pro and Business plans and when you run Cablefolio yourself. Report branding sets the logo, company name, a cover line, a footer line, and which sections a report includes by default.',
      },
      {
        question: 'Can I send a report to someone without an account?',
        answer:
          'Yes. A share link opens a read-only copy of one property’s report with no sign-in, until it expires (at most thirty days) or is revoked.',
      },
    ],
    articles: ['reports-and-sharing', 'checklists-and-work-orders'],
    related: ['client-portal-and-sharing', 'floor-plans-and-topology', 'racks-and-elevations'],
  },
  {
    slug: 'api-and-webhooks',
    name: 'API and webhooks',
    title: 'Network documentation API, webhooks, and imports',
    description:
      'Read and write your documentation with personal API tokens and an OpenAPI reference, receive HMAC-signed webhooks, and import from NetBox, IT Glue, Hudu, Fing, Meraki, UniFi, and spreadsheets.',
    lead: 'Cablefolio has a JSON API described by an OpenAPI reference, personal API tokens, and signed webhooks, so scripts and other systems can read and write the same record the team uses.',
    summary:
      'Scoped API tokens, an OpenAPI reference, signed webhooks, and imports from common tools.',
    icon: 'terminal',
    screen: 'api-reference',
    highlights: [
      'Personal API tokens, read or read-and-write, with an optional expiry, revocable at any time',
      'An OpenAPI reference inside the app',
      'Webhooks signed with HMAC-SHA256, retried, and turned off after repeated failures',
      'Imports from spreadsheets, NetBox, Fing, Meraki, UniFi, WiFi Explorer, IT Glue, and Hudu exports',
    ],
    sections: [
      {
        heading: 'An API for the same record',
        body: 'A personal API token lets a script read, or read and write, the documentation as its owner, without a password. Tokens are 256 random bits stored only as a hash, scoped, set to expire if you choose, and revocable by their owner or a manager. They are refused on every route that signs in, manages accounts, or reveals a secret. The OpenAPI reference lives in the app, next to the tokens.',
      },
      {
        heading: 'Webhooks',
        body: 'Owners and admins choose https addresses to receive events, such as audit log entries. Each delivery is signed with HMAC-SHA256 under the webhook’s own secret, carries no secrets, times out after ten seconds, follows no redirects, is retried, and the webhook is turned off after twenty failures in a row.',
      },
      {
        heading: 'Bring your data in, and take it out',
        body: 'Import devices into a room from a spreadsheet or from Fing, Meraki, UniFi, WiFi Explorer, IT Glue, or Hudu exports; seed a property’s rooms, racks, cable runs, and links from a spreadsheet; and import tester results. You see a preview before anything is written.\n\nBigger moves have a page of their own, **Imports**. It reads whole exports from IT Glue, Hudu, and NetBox, files from Microsoft 365, Google Workspace, HaloPSA, and Syncro, and password-manager exports from 1Password, Bitwarden, Keeper, LastPass, and Passportal. Passwords are sealed on arrival. Every row waits in a review until a person accepts or rejects it, and a record already here changes only when a person accepts the change. IT Glue, Hudu, and Passportal are on every paid plan, and there when you run Cablefolio yourself; the rest are on every plan. You can export your documentation at any time. See [importing](/help/importing/).',
      },
    ],
    faq: [
      {
        question: 'Does Cablefolio have an API?',
        answer:
          'Yes. Cablefolio has a JSON API with an OpenAPI reference. Personal API tokens can be read-only or read-and-write, can be set to expire, and can be revoked; API tokens and webhooks are on the Pro and Business plans, and there when you run Cablefolio yourself.',
      },
      {
        question: 'Can I import from IT Glue or Hudu?',
        answer:
          'Yes, on every paid plan and when you run Cablefolio yourself. It imports a whole IT Glue or Hudu export into a review: clients, contacts, devices, passwords sealed on arrival, documents, and articles. Nothing is taken as verified until a person accepts it.',
      },
      {
        question: 'How are Cablefolio webhooks secured?',
        answer:
          'Each delivery is signed with HMAC-SHA256 under the webhook’s own secret, goes only to an https address an owner or admin chose, carries no secrets, and follows no redirects.',
      },
    ],
    articles: ['importing', 'accounts-and-security'],
    related: ['security', 'reports', 'client-portal-and-sharing'],
  },
  {
    slug: 'security',
    name: 'Credential vault and security',
    title: 'Client credential vault, roles, MFA, and audit log',
    description:
      'Roles and per-client limits, multi-factor sign-in, an AES-256-GCM vault for device and client credentials with audited reveals, and an audit log of every reveal.',
    lead: 'Cablefolio protects the most sensitive part of network documentation — the logins — with an encrypted vault, roles and per-client limits, multi-factor sign-in, and an audit log of every reveal.',
    summary: 'Roles, per-client limits, MFA, an encrypted credential vault, and a full audit log.',
    icon: 'shield',
    screen: 'security',
    highlights: [
      'Owner, admin, user, field, and client roles, and any account but the owner’s limited to one client',
      'Authenticator-app second factor with one-time recovery codes',
      'Device and client credentials sealed with AES-256-GCM; every reveal audited',
      'An audit log and, on the Business plan, its export and a report of the logins an account has revealed that are still unchanged',
    ],
    sections: [
      {
        heading: 'Who can do what',
        body: 'Five roles: the **owner**; **admins**, who manage accounts, reveal credentials, and make share links; **users**, who add and edit but cannot delete a client or a property or reveal a credential; **field** technicians, who capture on site and change no settings; and **client** portal accounts. Any account but the owner’s can be limited to one client, and then sees that client alone — search, tables, and dashboards included.',
      },
      {
        heading: 'Credentials, sealed',
        body: 'Device logins, property access codes, and the passwords, one-time-code seeds, and notes in a client’s vault — ISP, registrar, DNS, Microsoft 365, camera logins — are stored only as AES-256-GCM ciphertext. A vault entry’s name and username are not sealed, so the list can show them. Plaintext leaves the server only through an explicit reveal or a one-time link, and both are audited. An owner or admin can reveal one, and so can a field technician they allow. No list, report, export, or search result ever carries a stored password.',
      },
      {
        heading: 'A record of everything sensitive',
        body: 'Every sign-in, failure, lockout, session revocation, password change, account change, full export, and reveal is written to an audit log. The app never edits it, and deletes it only together with the whole organization. Owners and admins can filter it. On the Business plan, and when you run Cablefolio yourself, they can also export it as CSV, and an **exposure report** lists the logins one account has revealed that have not changed since, for the day somebody leaves. Read [how Cablefolio protects your data](/security/).',
      },
    ],
    faq: [
      {
        question: 'How does Cablefolio store passwords and device credentials?',
        answer:
          'Account passwords are stored only as salted PBKDF2 hashes. Device credentials, access codes, and vault entries are sealed with AES-256-GCM and shown only when an owner, an admin, or a field technician they allow presses reveal. Every reveal is in the audit log.',
      },
      {
        question: 'Does Cablefolio support multi-factor authentication?',
        answer:
          'Yes. Any staff account can add an authenticator app (TOTP) as a second factor, with one-time recovery codes. On the Business plan, and when you run Cablefolio yourself, a sign-in through Google or Microsoft can be trusted to have done its own second factor.',
      },
      {
        question: 'Can I limit a technician to one customer?',
        answer:
          'Yes. Any account but the owner’s can be limited to one client; it then sees that client only, including in search, tables, dashboards, and exports.',
      },
    ],
    articles: ['accounts-and-security', 'client-portal'],
    related: ['client-portal-and-sharing', 'api-and-webhooks', 'offline-field-app'],
  },
  {
    slug: 'audit-walks-and-verification',
    name: 'Audit walks and verification',
    title: 'Network documentation audits: audit walks, last verified, and review dates',
    description:
      'Keep documentation true without monitoring: audit walks that stamp what was seen, last-verified dates, article review dates, pinned flags, and a completeness score on every property.',
    lead: 'Cablefolio keeps documentation true without touching the network: a technician walks the site and stamps what is really there, every record the walk reaches says when it was last verified and by whom, and a device not seen for a year shows up under Needs attention.',
    summary: 'Audit walks, last-verified stamps, review dates, flags, and a completeness score.',
    icon: 'eye',
    screen: 'phone-property',
    highlights: [
      'Walk a site, offline if need be, and stamp each room, rack, device, and run as seen',
      '“Last verified … by …” on every record the walk reached',
      'Review-by dates on articles, and pinned warning and danger flags on any record',
      'A completeness score on every property, with each gap linked',
    ],
    sections: [
      {
        heading: 'Kept true by walking the site',
        body: 'Cablefolio never scans or polls a network, so the record holds only what people put in it. But documentation goes stale when nobody looks. The answer is an **audit walk**. Start one from a property, then scan a label, tap a tag, or check a row to stamp each room, rack, device, and run as seen. A live list of what has not been seen yet shrinks room by room, and the whole walk works with no signal.',
      },
      {
        heading: 'Records say how fresh they are',
        body: 'After a walk, each record’s header shows when it was last verified and by whom. Devices not seen for twelve months at an audited property become a **Needs attention** row, beside warranties ending, end-of-support models, runs never tested, and pathways over capacity.\n\nArticles can carry a review-by date with **Mark reviewed** and a review log, and turn up under Needs attention once they are past it.',
      },
      {
        heading: 'Flags and a score',
        body: 'Pin a note as a warning or danger flag and it shows as a banner on its record and every page below it, prints first under that record in the report, and travels offline. Each property scores its documentation against fourteen checks — “NN% documented”, with every gap linked — and the report cover carries the same figure, so a handover says how complete it is.',
      },
    ],
    faq: [
      {
        question: 'How does Cablefolio keep documentation up to date without monitoring?',
        answer:
          'With audit walks: a technician walks the site, scanning labels or checking rows to stamp each record as seen, and every record then shows when it was last verified and by whom. A device unseen for a year at an audited property, an article past its review date, and a danger flag show up under Needs attention.',
      },
      {
        question: 'Does an audit walk work offline?',
        answer:
          'Yes. Keep the property on the phone first; the walk, its stamps, and the list of what is left to see all work with no signal and sync when the connection returns.',
      },
    ],
    articles: ['labels-and-qr-codes', 'offline', 'getting-around'],
    related: ['labels-qr-and-nfc', 'offline-field-app', 'reports'],
  },
];
