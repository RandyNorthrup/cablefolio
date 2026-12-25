// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import type { Solution } from './types.ts';

// Who Cablefolio is for, one page each under /solutions/<slug>/.

export const SOLUTIONS: readonly Solution[] = [
  {
    slug: 'msps',
    name: 'Managed service providers',
    title: 'MSP documentation software for client networks, with no long-term contract',
    description:
      'Cablefolio gives MSPs of any size one as-built record per client: racks, patch panels, cable runs, floor plans, credentials, and photos. Open source to run yourself, or hosted with no long-term contract and no minimum.',
    lead: 'For an MSP, Cablefolio is the as-built record of every client site — what is in which rack, which port goes where, and the logins to it all — kept by the technicians who touch it.',
    summary: 'One as-built record per client, per-client access, a portal, and branded handovers.',
    icon: 'building',
    screen: 'dashboard',
    problems: [
      'A documentation contract sized for a team three times yours',
      'The one engineer who knows the site is on vacation when it goes down',
      'Port maps live in a spreadsheet nobody updated after the last move',
      'Client logins travel by email and text message',
      'Onboarding a new client starts with a site walk you already paid for once',
    ],
    sections: [
      {
        heading: 'Priced for a two-person shop',
        body: 'Cablefolio is open source, so you can run it yourself for free, with every feature on. The paid service has no long-term contract, no minimum, and no setup fee. Client portal sign-ins never take a seat, and a field seat for someone who only captures on site costs less than half a full one. A seat’s price is locked for two years, and you can leave whenever you like with an export of your documentation. See [pricing](/pricing/).',
      },
      {
        heading: 'Every client, one shape',
        body: 'Cablefolio organizes everything the same way for every client: client → properties → rooms → racks, devices, and cable runs, every location its own place. Type the client’s name and find everything: search reaches names, addresses, serials, IP and MAC addresses, port and run labels, cable IDs, and notes. A technician who has never been to a site finds the MDF, the core switch, and the camera NVR in the same places as at every other client. The **Needs attention** view lists what is missing or wrong across every client: devices with no IP address, warranties ending, runs never tested, pathways over capacity.',
      },
      {
        heading: 'Access that follows the contract',
        body: 'Limit a subcontractor or a dedicated engineer to one client. Keep each client’s ISP, registrar, DNS, and Microsoft 365 logins in an encrypted vault with audited reveals, ask the client for a login through the portal instead of by phone, and send one login once by a link that burns after reading.',
      },
      {
        heading: 'Show the work',
        body: 'Give each client a portal sign-in that takes no seat, where they read their own sites, checklists, sign-offs, and reports and raise service requests. Handovers are reports with your logo, made from the live record rather than written after the job.',
      },
    ],
    features: ['security', 'client-portal-and-sharing', 'reports', 'api-and-webhooks'],
    faq: [
      {
        question: 'Is Cablefolio a PSA or RMM tool?',
        answer:
          'No. Cablefolio is documentation, not monitoring or ticketing: it records each client’s physical and logical network as built. It sits beside a PSA or RMM. It can import a snapshot from HaloPSA or Syncro, but it does not sync with them; its API and webhooks are there if you want to build that.',
      },
      {
        question: 'Can each client see only their own documentation?',
        answer:
          'Yes. A client portal account is limited to its own client and sees a read-only copy without internal notes, files, access codes, or credentials. The portal is on the Pro and Business plans, and there when you run Cablefolio yourself. Portal sign-ins never take a seat.',
      },
    ],
  },
  {
    slug: 'cabling-contractors',
    name: 'Structured cabling and low-voltage contractors',
    title: 'Low-voltage documentation software for structured cabling contractors',
    description:
      'Cablefolio records every cable run with its ID, pathway, and certification readings, prints wire flags and QR labels, takes the customer’s sign-off on site, and turns it all into the as-built handover.',
    lead: 'For a structured-cabling or low-voltage contractor, Cablefolio is where each pulled cable, its test results, its label, and the customer’s sign-off live — and where the as-built handover comes from.',
    summary: 'Cable IDs, pathways, tester imports, wire flags, sign-offs, and as-built reports.',
    icon: 'cable',
    screen: 'cable-run',
    problems: [
      'Tester files on one laptop, labels in another program, as-builts redrawn at the end',
      'Punch lists on paper that never make it back to the office',
      'Customers who dispute what was installed months after the job',
      'Runs that cannot be found again because the label and the drawing disagree',
    ],
    sections: [
      {
        heading: 'From pull to proof',
        body: 'Add runs one at a time or a whole floor from a pattern — a label with a counter and the panel port each lands on. Thread them through pathways with a capacity, import Fluke LinkWare PC, LinkWare Live, or NetAlly Link-Live results against them, and see every run never tested, failed, or marginal before you leave site.',
      },
      {
        heading: 'Labels that match the record',
        body: 'Print QR labels and wire flags for both ends of every run from the same data the report uses, on sheets, tape, or thermal rolls. The cable ID on the flag is the cable ID in the cable schedule and on the test reading.',
      },
      {
        heading: 'Sign-off on site, as-built by the end of the day',
        body: 'Checklist templates with photo-required steps walk the crew through commissioning; the customer signs on the phone and the checklist locks. Punch pins on the floor plan mark what is left. The property’s report — rack drawings, floor plans, patch and cable schedules, test results, and sign-offs — is the handover.',
      },
    ],
    features: ['ports-and-cable-runs', 'labels-qr-and-nfc', 'floor-plans-and-topology', 'reports'],
    faq: [
      {
        question: 'Which cable testers does Cablefolio import from?',
        answer:
          'Cablefolio reads the CSV exports of Fluke LinkWare PC, LinkWare Live, and NetAlly Link-Live, matches each row to a cable run, and previews the result before anything is recorded.',
      },
      {
        question: 'Can the customer sign off on a phone?',
        answer:
          'Yes. A checklist or a work order takes the customer’s drawn or typed signature on site, then locks; re-opening it needs an owner or admin and a reason, and earlier sign-offs stay listed.',
      },
    ],
  },
  {
    slug: 'internal-it',
    name: 'Internal and multi-site IT teams',
    title: 'Server room and wiring closet documentation for multi-site IT teams',
    description:
      'Cablefolio documents every location an IT team runs — buildings, telecom rooms, wiring closets, racks, switch ports, and cabling — with floor plans, topology, and an offline phone app for the day the network is down.',
    lead: 'For an in-house IT team running one building or two hundred, Cablefolio is the map of every location — each telecom room, rack, switch port, and cable run — that still opens on a phone when the network is the thing that is broken.',
    summary: 'Every building, telecom room, rack, and port, readable on a phone during an outage.',
    icon: 'server',
    screen: 'topology',
    problems: [
      'Nobody is sure which switch port the conference room display is on',
      'The building’s cabling was documented by a contractor who has since closed',
      'The network diagram is a two-year-old Visio file',
      'The documentation lives on the network that is down',
    ],
    sections: [
      {
        heading: 'Every location its own place',
        body: 'Record each site or building as a property with drawn floors, every telecom room with its racks, and every device with its ports, links, power feeds, lifecycle, warranty, and service history. The topology, wiring, and layer-3 maps are drawn from what is recorded, so the diagram changes when the record does.',
      },
      {
        heading: 'Readable during the outage',
        body: 'Keep the buildings that matter on the phone. When the network is down, the rack elevations, port maps, and runs are still on the technician’s screen, and changes made in the telecom room sync when the connection comes back.',
      },
      {
        heading: 'Lifecycle and planning',
        body: 'Track each device’s status, purchase and warranty dates, and model end-of-support; see warranties ending soon under **Needs attention**; and plan moves with work orders that list the devices, runs, and materials a job covers.',
      },
    ],
    features: ['floor-plans-and-topology', 'racks-and-elevations', 'offline-field-app', 'security'],
    faq: [
      {
        question: 'Does Cablefolio need access to our network?',
        answer:
          'No. Cablefolio never connects to, scans, or polls your network; it records what your team documents. Devices can be imported from exports of tools you already run.',
      },
      {
        question: 'Can we limit which buildings a contractor can see?',
        answer:
          'Access limits are per client, so a separate client per organization or division keeps contractors to their part; a client portal account gives read-only access with no seat.',
      },
    ],
  },
  {
    slug: 'av-integrators',
    name: 'AV and security integrators',
    title: 'Documentation software for AV and security integrators',
    description:
      'Cablefolio documents AV and security systems — displays, DSPs, cameras, NVRs, access control — with signal-flow diagrams, rack elevations, floor plans with cameras and access points, and handover reports.',
    lead: 'For an AV or security integrator, Cablefolio documents each room and system as installed — displays, DSPs, cameras, NVRs, readers — with signal-flow diagrams and floor plans the service team can trust.',
    summary: 'Signal-flow diagrams, rack elevations, camera and reader placement, and handovers.',
    icon: 'projector',
    screen: 'topology-wiring',
    problems: [
      'Signal-flow drawings made once in CAD and never updated',
      'Camera positions and NVR channels in someone’s head',
      'Service calls that start with a site survey',
      'A rack that looks nothing like the drawing in the O&M manual',
    ],
    sections: [
      {
        heading: 'Signal flow from the links you record',
        body: 'Record HDMI, SDI, analog audio, speaker, RS-232, IR, relay, and network links between devices and the **Signal flow** view draws each link by the signal it carries — video, audio, control, network — as an AV diagram reads. The wiring view colors every run by its cable type.',
      },
      {
        heading: 'Rooms, cameras, and readers on the plan',
        body: 'Place cameras, access points, readers, and devices on drawn floor plans, pinned in the rooms they belong to, with photos taken while standing in front of each. Rack elevations show amplifiers, DSPs, matrix switchers, and NVRs at true U scale.',
      },
      {
        heading: 'Handover and service',
        body: 'Commissioning checklists with photo-required steps and customer sign-off, then a report with the rack drawings, floor plans, wiring diagram, and device details. The service team opens the same record from the QR label on the rack.',
      },
    ],
    features: ['floor-plans-and-topology', 'racks-and-elevations', 'labels-qr-and-nfc', 'reports'],
    faq: [
      {
        question: 'Can Cablefolio draw AV signal-flow diagrams?',
        answer:
          'Yes. The Signal flow view draws each recorded link by the signal it carries — video, audio, control, or network — from the same devices and links as the topology and wiring views.',
      },
      {
        question: 'Can I document security cameras and access control?',
        answer:
          'Yes. Cameras, NVRs, readers, door strikes, alarm panels, and sensors are device types with their own icons; cameras and readers can be placed on floor plans and pinned in rooms.',
      },
    ],
  },
  {
    slug: 'residential-low-voltage',
    name: 'Residential low-voltage and smart-home installers',
    title: 'Documentation for residential low-voltage and smart-home installers',
    description:
      'Cablefolio keeps every home you wire — the rack in the closet, every run and jack, the Wi-Fi, cameras, and gate, lockbox, and alarm codes sealed per property — and hands the homeowner a clear record.',
    lead: 'For a residential low-voltage or smart-home installer, Cablefolio is the record of every home: the closet rack, each run and wall jack, the cameras and access points, and the gate, lockbox, and alarm codes, sealed per property.',
    summary: 'Every home’s runs, jacks, and gear, with gate and alarm codes sealed per property.',
    icon: 'home',
    screen: 'phone-property',
    problems: [
      'Door, lockbox, and alarm codes for a dozen homes in a plain-text spreadsheet',
      'A service call that starts by working out which jack is which',
      'Labels in your words that the homeowner does not understand',
      'Clients with several properties, each wired differently',
    ],
    sections: [
      {
        heading: 'Codes sealed, per property',
        body: 'Each property has its own sealed **Access codes** — alarm, gate, and lockbox, with notes for any other — stored encrypted, and shown only when an owner, an admin, or a field technician they allow reveals them, with every reveal recorded. Parking, how to get in, and opening hours sit beside them as plain access notes, so a technician arrives knowing what to do.',
      },
      {
        heading: 'Every run and jack, in the homeowner’s words',
        body: 'Record each run from the closet panel to the room it serves, with a label that says what it is in words the homeowner uses — “Living room TV”, “Office desk” — and print matching QR labels and wire flags. Place cameras, access points, and keypads on the floor plan, room by room.',
      },
      {
        heading: 'Hand the home over',
        body: 'Finish with a checklist the homeowner signs on your phone, and a report of the whole install — the rack, the runs, the Wi-Fi networks, the photos. On the Pro and Business plans, give them a portal sign-in to read it whenever they need it; it never takes a seat.',
      },
    ],
    features: ['security', 'labels-qr-and-nfc', 'floor-plans-and-topology', 'reports'],
    faq: [
      {
        question: 'How does Cablefolio store gate and alarm codes?',
        answer:
          'Each property’s access codes are sealed with AES-256-GCM and shown only when an owner, an admin, or a field technician they allow reveals them. Every reveal is written to the audit log, and the codes never appear in reports, exports, search, or the offline copy.',
      },
      {
        question: 'Can a homeowner see their own documentation?',
        answer:
          'Yes, on the Pro and Business plans and when you run Cablefolio yourself. A client portal sign-in shows the homeowner their own properties, what is installed, checklists, photos, and reports, read-only, and never takes a seat.',
      },
    ],
  },
];
