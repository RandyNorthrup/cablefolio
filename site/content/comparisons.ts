// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { SITE } from '../config.ts';
import { dollars, PLANS } from './plans.ts';
import type { Comparison } from './types.ts';

// The comparison pages, /compare/<slug>/. The rules for every line here:
//   - a fact about another product appears only where one of the public pages
//     linked on the same page says it, and the prices and the quoted facts
//     carry the day they were read (`facts`), so a reader can check them and
//     see how old they are;
//   - nothing is said to run anyone down; where a claim about another product
//     could not be checked, it is left out;
//   - nothing is claimed for Cablefolio that is not built (site/config.ts
//     `claims` gates what is coming).
// Each of these tools was built for something; the pages say what that is and
// where Cablefolio fits beside it. When a page is read again, change the
// facts and COMPARED_ON together.

/** The day every page linked from the comparisons was last read. */
export const COMPARED_ON = '2026-12-23';

const pro = PLANS.find((plan) => plan.name === 'Pro');
if (pro === undefined) {
  throw new Error('The pricing data has no Pro plan');
}
/** Cablefolio's own side of a price row, from site/content/plans.ts. */
const CABLEFOLIO_PRICE = `Free to run yourself. Hosted${SITE.signupOpen ? '' : ' (not open yet)'}: Pro ${dollars(pro.monthly)} per seat a month, or ${dollars(pro.annual)} a year`;
/** Cablefolio's own side of a "how it is run" row. */
const CABLEFOLIO_HOSTING = `On your own Cloudflare account, or by us as a paid service${SITE.signupOpen ? '' : ' (not open yet)'}`;

const VISIO = {
  name: 'Microsoft Visio',
  url: 'https://www.microsoft.com/en-us/microsoft-365/visio/flowchart-software',
};
const NETBOX_DOCS = { name: 'NetBox documentation', url: 'https://netboxlabs.com/docs/netbox/' };
const NETBOX_GITHUB = {
  name: 'NetBox on GitHub',
  url: 'https://github.com/netbox-community/netbox',
};
const NETBOX_FLOOR_PLANS = {
  name: 'NetBox issue #21342 (floor plans)',
  url: 'https://github.com/netbox-community/netbox/issues/21342',
};
const IT_GLUE = { name: 'IT Glue', url: 'https://www.itglue.com/' };
const IT_GLUE_FEATURES = { name: 'IT Glue features', url: 'https://www.itglue.com/features/' };
const IT_GLUE_PRICING = { name: 'IT Glue pricing', url: 'https://www.itglue.com/pricing/' };
const HUDU = { name: 'Hudu', url: 'https://www.hudu.com/' };
const HUDU_FEATURES = { name: 'Hudu features', url: 'https://www.hudu.com/features' };
const HUDU_PRICING = { name: 'Hudu pricing', url: 'https://www.hudu.com/pricing' };
const HUDU_ON_IT_GLUE = {
  name: 'Hudu’s comparison with IT Glue',
  url: 'https://www.hudu.com/comparison/itglue',
};
const HUDU_BOARD_FLOOR_PLANS = {
  name: 'Hudu feedback board: Floorplan with device placement',
  url: 'https://feedback.hudu.com/p/floorplan-with-device-placement',
};
const HUDU_BOARD_PATCH_PANELS = {
  name: 'Hudu feedback board: Patch Panel port documentation',
  url: 'https://feedback.hudu.com/p/patch-panel-port-documentation',
};

export const COMPARISONS: readonly Comparison[] = [
  {
    slug: 'spreadsheets-and-visio',
    other: 'spreadsheets and Visio',
    title: 'Cablefolio vs spreadsheets and Visio: replace the port map spreadsheet',
    description:
      'Moving port maps, cable schedules, and rack diagrams from spreadsheets and Visio into Cablefolio: one linked record, drawings generated from it, and a phone app for site.',
    lead: 'Spreadsheets and Visio are general-purpose tools that can hold a port map or a diagram. Cablefolio is built for that one job, so the port map, the drawing, the label, and the report all come from one linked record.',
    summary:
      'One linked record instead of a port map, a diagram, and a label file that drift apart.',
    rows: [
      {
        topic: 'What it is',
        cablefolio: 'Network and low-voltage documentation software',
        other: 'A general-purpose spreadsheet, and a general-purpose diagramming application',
      },
      {
        topic: 'How a connection is recorded',
        cablefolio:
          'A link between two device ports, over a cable run with its own ID, traceable end to end',
        other: 'Rows and shapes you design yourself, kept consistent by hand',
      },
      {
        topic: 'Rack elevations and topology',
        cablefolio: 'Drawn from the recorded devices and links, and redrawn when they change',
        other: 'Drawn by hand. Visio’s desktop app can link shapes to data in a workbook',
      },
      {
        topic: 'On site',
        cablefolio: 'A phone-first app that works offline, with photos, QR lookup, and checklists',
        other: 'The files, opened on a laptop or a phone',
      },
      {
        topic: 'Labels and reports',
        cablefolio:
          'Printed from the same record: QR labels, wire flags, PDF, Word, CSV, and Excel',
        other: 'Prepared separately, from a copy of the data',
      },
      {
        topic: 'History',
        cablefolio: 'Each record’s changes, with who made them, and a revert',
        other: 'File versions, depending on where the file is stored',
      },
    ],
    sections: [
      {
        heading: 'Where spreadsheets and Visio are the right tool',
        body: 'A spreadsheet is hard to beat for a quick list, and Visio or draw.io for a one-off drawing nobody needs to keep current. If a site has a dozen devices and changes once a year, they may be all you need.',
      },
      {
        heading: 'Where they start to cost time',
        body: 'The trouble starts when the same fact lives in three files: the port map says port 14, the diagram says 12, and the label on the cable says something else. Cablefolio keeps each fact once, as a link between two ports over one cable run. The rack, the faceplate, the topology map, the floor plan, the labels, and the report are drawn from it. Change it once and every view agrees.',
      },
      {
        heading: 'Bringing your files across',
        body: 'Import devices from a spreadsheet, and set up a property’s rooms, racks, cable runs, and links from one. You match the columns and see a preview before anything is written. Drawings are not imported: the topology map is drawn from what you record, and downloads as SVG, PNG, draw.io, or Mermaid. See [switching to Cablefolio](/help/switching/).',
      },
    ],
    faq: [
      {
        question: 'Can I import my existing spreadsheet into Cablefolio?',
        answer:
          'Yes. Cablefolio imports devices from any spreadsheet, and sets up a property’s rooms, racks, cable runs, and links from one. You match the columns and see a preview before anything is written.',
      },
      {
        question: 'Can I get a Visio file out of Cablefolio?',
        answer:
          'No. Cablefolio downloads its topology views as SVG, PNG, draw.io, and Mermaid files.',
      },
    ],
    facts: [
      {
        text: 'Microsoft says that linking shapes to data is available only in the Visio desktop app.',
        source: VISIO,
        read: COMPARED_ON,
      },
    ],
    sources: [VISIO, { name: 'draw.io', url: 'https://www.drawio.com/' }],
  },
  {
    slug: 'netbox',
    other: 'NetBox',
    title: 'Cablefolio vs NetBox: a NetBox alternative for MSPs and field teams',
    description:
      'NetBox is an open-source network source of truth for automation. Cablefolio is open-source documentation for the people who install and service networks, with floor plans, an offline phone app, and client handovers.',
    lead: 'NetBox is an open-source source of truth that network teams use to model and automate their networks. Cablefolio is open-source documentation for the technicians and contractors who install and service networks on site, and hand them over to clients.',
    summary:
      'A source of truth for automation, or a field record and handover for the people on site.',
    rows: [
      {
        topic: 'What it is',
        cablefolio: 'Network and low-voltage documentation for MSPs, IT teams, and contractors',
        other:
          'A network source of truth (DCIM and IPAM), built for network engineers and automation',
      },
      {
        topic: 'How it is run',
        cablefolio: CABLEFOLIO_HOSTING,
        other: 'On your own servers, or as NetBox Cloud from NetBox Labs',
      },
      {
        topic: 'License',
        cablefolio: 'AGPL-3.0 (open source)',
        other: 'Apache 2.0 (open source)',
      },
      {
        topic: 'Floor plans',
        cablefolio: 'Built in: drawn floors with devices and runs pinned on them',
        other: 'Through a community plugin, not in the core application',
      },
      {
        topic: 'API',
        cablefolio: 'A JSON API with an OpenAPI reference, and signed webhooks',
        other: 'REST and GraphQL APIs, and event rules with webhooks',
      },
    ],
    sections: [
      {
        heading: 'Where NetBox fits',
        body: 'NetBox models a network in depth: sites, racks, devices, cables, IP addresses, VLANs, circuits, and more. Automation can then read the intended state from one place. It can be extended with plugins. If you generate configurations from a source of truth, NetBox is built for that.',
      },
      {
        heading: 'Where Cablefolio fits',
        body: 'Cablefolio is built for the person standing in the telecom room. It works offline on a phone, files photos where they were taken, and draws floor plans with devices and runs pinned on them. A crew works through a checklist the customer signs. The same record prints the labels, the as-built report, and the customer’s portal.',
      },
      {
        heading: 'Moving over, or using both',
        body: 'Cablefolio reads a NetBox export: tenants become clients, sites become properties, and locations become rooms, with their racks, devices, VLANs, and contacts. Each cable becomes a line in a note on its device, not a link, so you draw the links you want to trace. NetBox device-type files import as presets. See [importing](/help/importing/).\n\nThey are not exclusive either. You can keep NetBox as the source of truth for automation and use Cablefolio for surveys, installs, and handovers.',
      },
    ],
    faq: [
      {
        question: 'Is Cablefolio a NetBox alternative?',
        answer:
          'For field documentation, floor plans, client handovers, and an offline phone app, yes. For a source of truth that drives network automation, NetBox is built for that job, and the two can be used together.',
      },
      {
        question: 'Is Cablefolio open source, like NetBox?',
        answer: `Yes. Cablefolio is open source under the AGPL-3.0, and you can [run it yourself](${SITE.selfHostingUrl}) with every feature on. NetBox is under Apache 2.0. Cablefolio runs on a Cloudflare account rather than on a server of your own.`,
      },
    ],
    facts: [
      {
        text: 'In February 2026 a NetBox maintainer wrote that floor plans would not be pursued “as part of the core application”, and pointed to the netbox-floorplan plugin.',
        source: NETBOX_FLOOR_PLANS,
        read: COMPARED_ON,
      },
    ],
    sources: [NETBOX_DOCS, NETBOX_GITHUB],
  },
  {
    slug: 'it-glue',
    other: 'IT Glue',
    title: 'Cablefolio vs IT Glue: an IT Glue alternative for network and cabling documentation',
    description:
      'IT Glue is an IT documentation platform for MSPs. Cablefolio goes deep on the physical network: racks, both sides of patch panels, cable runs with test results, and floor plans. It is open source, with no long-term contract and no minimum.',
    lead: 'IT Glue is an IT documentation platform that MSPs use for passwords, configurations, and documents. Cablefolio records the physical network in depth: racks drawn as racks, both sides of every patch panel, cable runs with their test results, and floor plans. It can sit beside IT Glue, or replace it for network work.',
    summary:
      'The physical network in depth, with no long-term contract, no minimum, and open source.',
    rows: [
      {
        topic: 'What it is',
        cablefolio: 'Network and low-voltage documentation, centered on the physical install',
        other: 'An IT documentation platform for MSPs, from Kaseya',
      },
      {
        topic: 'How it is run',
        cablefolio: CABLEFOLIO_HOSTING,
        other: 'A subscription service',
      },
      {
        topic: 'Price per user',
        cablefolio: CABLEFOLIO_PRICE,
        other: `Basic $29 per user per month, Select $38, Enterprise $44 (pricing page, read ${COMPARED_ON})`,
      },
      {
        topic: 'Contract and minimum',
        cablefolio:
          'No long-term contract, no minimum, no setup fee; a seat’s price locked for 24 months',
        other: `A 36-month term, a one-time fee, and a five-user minimum, or $49 to $102 per user on Enterprise for a team of 1 to 4 (pricing page, read ${COMPARED_ON})`,
      },
      {
        topic: 'Ports and network diagrams',
        cablefolio: 'Recorded by your team as it installs, and drawn from that record',
        other: `Network Glue, an add-on at $453 a month, documents devices, ports, and connections automatically (pricing page, read ${COMPARED_ON})`,
      },
      {
        topic: 'What your clients see',
        cablefolio:
          'A client portal, on Pro and Business and when you run it yourself; portal sign-ins never take a seat',
        other: `Unlimited Lite users in every plan. MyGlue, its password and document manager for end users, is an add-on at $407 a month (pricing page, read ${COMPARED_ON})`,
      },
      {
        topic: 'Moving data',
        cablefolio:
          'Imports a whole IT Glue export into a review; your documentation can be exported at any time',
        other: 'Scheduled account backups that export your data',
      },
    ],
    sections: [
      {
        heading: 'Where IT Glue fits',
        body: 'IT Glue is a broad IT documentation platform: configurations, passwords, documents, and checklists for each client, with integrations into PSA and RMM tools. If that breadth is what you need, it is built for it.',
      },
      {
        heading: 'Where Cablefolio fits',
        body: 'Cablefolio goes deep where networks are physical: which device is in which rack unit, which port reaches which jack over which cable, what the tester said about it, where it is on the floor plan, and what the label on it says. It is built for the technician on site, offline, on a phone, and for the handover the customer receives.\n\nCablefolio documents; it never connects to the network. If you want ports and devices found automatically, that is not what it does.',
      },
      {
        heading: 'Switching, or running both',
        body: 'Import the whole IT Glue account export into a review, where each row waits for a person to accept it: organizations, locations, contacts, configurations, passwords (sealed on arrival), documents, flexible assets, and attachments. This import is on every paid plan, and there when you run Cablefolio yourself. Or keep IT Glue for procedures and use Cablefolio for the network and cabling. See [switching to Cablefolio](/help/switching/).',
      },
    ],
    faq: [
      {
        question: 'Is Cablefolio an IT Glue alternative?',
        answer:
          'For network and cabling documentation, yes: racks, patch panels, cable runs with test results, floor plans, an offline phone app, and client handovers, with no long-term contract and no minimum. For broad IT documentation, such as procedures for every system, you may want to keep an IT documentation platform beside it.',
      },
      {
        question: 'Can I import from IT Glue?',
        answer:
          'Yes, on every paid plan and when you run Cablefolio yourself. It imports a whole IT Glue account export: clients, locations, contacts, configurations as devices, passwords sealed on arrival, documents as articles, flexible assets, and attachments. Everything it brings waits in a review, and a record that is already there changes only when a person accepts the change.',
      },
    ],
    facts: [
      {
        text: 'IT Glue’s pricing page lists Basic at $29, Select at $38, and Enterprise at $44 per user per month, on a 36-month term with a five-user minimum. A one-time fee applies, which it says cannot be waived.',
        source: IT_GLUE_PRICING,
        read: COMPARED_ON,
      },
      {
        text: 'The same page offers Enterprise to teams of 1 to 4 users at $49 to $102 per user.',
        source: IT_GLUE_PRICING,
        read: COMPARED_ON,
      },
      {
        text: 'It sells Network Glue at $453 a month and MyGlue at $407 a month as add-ons.',
        source: IT_GLUE_PRICING,
        read: COMPARED_ON,
      },
    ],
    sources: [IT_GLUE, IT_GLUE_FEATURES, IT_GLUE_PRICING],
  },
  {
    slug: 'hudu',
    other: 'Hudu',
    title: 'Cablefolio vs Hudu: a Hudu alternative with floor plans, patch panels, and cable runs',
    description:
      'Hudu is an IT documentation platform. Cablefolio documents the physical layer: floor plans with placed devices, both sides of patch panels, cable runs with test results, and offline editing on a phone. It is open source.',
    lead: 'Hudu is an IT documentation platform for assets, passwords, and knowledge. Cablefolio documents the physical layer in depth: floor plans with devices placed on them, both sides of every patch panel, and cable runs with their test results. It works offline on a phone.',
    summary: 'The physical layer (floor plans, patch panels, cable runs) and offline editing.',
    rows: [
      {
        topic: 'What it is',
        cablefolio: 'Network and low-voltage documentation, centered on the physical install',
        other: 'An IT documentation platform: knowledge, passwords, assets, and processes',
      },
      {
        topic: 'How it is run',
        cablefolio: CABLEFOLIO_HOSTING,
        other: 'Cloud-hosted or self-hosted',
      },
      {
        topic: 'Price per user',
        cablefolio: CABLEFOLIO_PRICE,
        other: `$27 per user per month billed annually, $30 billed monthly, with no minimum (read ${COMPARED_ON})`,
      },
      {
        topic: 'Floor plans',
        cablefolio: 'Drawn floors with devices and cable runs placed on them',
        other: `A request on its feedback board since March 2021, with no status shown (read ${COMPARED_ON})`,
      },
      {
        topic: 'Racks',
        cablefolio: 'Front and back at true U scale, with each device’s ports drawn on it',
        other: 'Rack layouts, with slots assigned to devices',
      },
      {
        topic: 'Patch panel ports',
        cablefolio: 'Both sides of every port, traced end to end',
        other: `A request on its feedback board, marked In Progress in January 2025 (read ${COMPARED_ON})`,
      },
      {
        topic: 'Client portal',
        cablefolio:
          'On Pro and Business and when you run it yourself; portal sign-ins never take a seat',
        other: 'Unlimited free portal users',
      },
      {
        topic: 'Moving data',
        cablefolio:
          'Imports a Hudu export into a review; your documentation can be exported at any time',
        other: 'Data import and export',
      },
    ],
    sections: [
      {
        heading: 'Where Hudu fits',
        body: 'Hudu is a broad IT documentation platform: assets, passwords, knowledge articles, processes, IP address management, and rack layouts for each client. If that breadth is what you need, it is built for it.',
      },
      {
        heading: 'Where Cablefolio fits',
        body: 'Cablefolio is built for the network as it is installed: floor plans with outlets, cameras, and devices placed in their rooms; each patch panel port with its A side and B side; and every cable run with its ID, pathway, and tester readings. A technician records it on a phone with one bar of signal, or none, and the customer gets the handover and a portal.',
      },
      {
        heading: 'Switching, or running both',
        body: 'Import a Hudu export into a review, where each row waits for a person to accept it: companies and their sites, assets by layout, knowledge base articles, passwords (sealed on arrival), websites, networks, and racks. This import is on every paid plan, and there when you run Cablefolio yourself. Or keep Hudu for knowledge and use Cablefolio for the network and cabling. See [switching to Cablefolio](/help/switching/).',
      },
    ],
    faq: [
      {
        question: 'Is Cablefolio a Hudu alternative?',
        answer:
          'For network and cabling documentation, yes: floor plans with placed devices, racks, both sides of patch panels, cable runs with test results, and offline editing. If you need Hudu’s breadth for knowledge and processes, you can use the two together.',
      },
      {
        question: 'Can I import from Hudu?',
        answer:
          'Yes, on every paid plan and when you run Cablefolio yourself. It imports Hudu’s CSV export: companies, assets by layout, knowledge base articles, and passwords sealed on arrival. Hudu leaves websites, networks, and racks out of that export; saved as JSON from its API, they come in too. Everything waits in a review, and a record that is already there changes only when a person accepts the change.',
      },
    ],
    facts: [
      {
        text: 'Hudu’s pricing page lists $27 per user per month, billed annually, with no minimum and no setup fee.',
        source: HUDU_PRICING,
        read: COMPARED_ON,
      },
      {
        text: 'Hudu gives the price billed monthly as $30 per user per month.',
        source: HUDU_ON_IT_GLUE,
        read: COMPARED_ON,
      },
      {
        text: 'Hudu’s public feedback board has “Floorplan with device placement”, opened on 2021-03-01, with no status shown and no reply from Hudu.',
        source: HUDU_BOARD_FLOOR_PLANS,
        read: COMPARED_ON,
      },
      {
        text: 'The same board has “Patch Panel port documentation”, opened on 2024-01-26, which Hudu marked In Progress on 2025-01-08.',
        source: HUDU_BOARD_PATCH_PANELS,
        read: COMPARED_ON,
      },
    ],
    sources: [HUDU, HUDU_FEATURES, HUDU_PRICING],
  },
];
