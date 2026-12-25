// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { SITE } from '../config.ts';
import type { IconName } from '../../shared/icons.ts';
import type { ContentSection } from './types.ts';

// The copy of the home, about, and security pages, and the words every page
// shares: the one-sentence definition of Cablefolio that leads the key
// pages, so a search snippet or a language model quoting any of them says the
// same thing.

/** Said after the paid service is named, until sign-up opens (site/config.ts `signupOpen`). */
const SERVICE_NOT_OPEN = SITE.signupOpen ? '' : ' It is not open yet.';

/** What Cablefolio is, in one sentence that stands on its own. */
export const DEFINITION =
  'Cablefolio is network and low-voltage documentation software for MSPs, IT teams, and cabling contractors: it records every client site — properties, rooms, racks, devices, ports, and cable runs — with floor plans, topology maps, QR and NFC labels, photos, checklists, and reports, and it works offline on a phone.';

/** The short form, for the footer and the meta description of the home page. */
export const TAGLINE =
  'Network and low-voltage documentation for MSPs, IT teams, and cabling contractors.';

export const HOME = {
  title: 'Cablefolio — network and low-voltage documentation software',
  description:
    'Cablefolio documents every client site — racks, ports, cable runs, floor plans, topology, labels, photos, and reports — for MSPs, IT teams, and cabling contractors, online or offline.',
  heading: 'The physical network, documented properly.',
  /**
   * The positioning, in order: the physical layer first,
   * then the phone with no signal, the handover, finding anything, and
   * documentation that stays true without monitoring.
   */
  values: [
    {
      icon: 'rack',
      title: 'The physical layer, finished',
      body: 'Floor plans with every jack and camera placed, both sides of every patch panel, racks drawn as racks, and cable runs with their test results.',
    },
    {
      icon: 'phone',
      title: 'Finish the job with one bar of signal',
      body: 'Phone-first, and it works offline: keep a property on the phone, edit, photograph, and scan, and it syncs in order when the signal comes back.',
    },
    {
      icon: 'check',
      title: 'Hand it over before you leave',
      body: 'Checklists the customer signs on site, a branded as-built report from the live record, and a portal where clients read their own sites.',
    },
    {
      icon: 'search',
      title: 'Type the client, find everything',
      body: 'One search reaches names, addresses, serials, IP and MAC addresses, port and run labels, cable IDs, and notes, across every client.',
    },
    {
      icon: 'eye',
      title: 'Documentation that stays true',
      body: 'Audit walks stamp what is really there, and each record they reach says when it was last verified. Once a property has been walked, its devices not seen for a year land under Needs attention. It never touches the network.',
    },
  ] satisfies readonly { icon: IconName; title: string; body: string }[],
  /** "Engineering you can see": the evidence a visitor can open for themselves. */
  evidence: [
    {
      href: SITE.sourceUrl,
      title: 'The source code',
      body: 'All of it, with its tests, on GitHub under the AGPL-3.0.',
    },
    {
      href: '/changelog/',
      title: 'A public changelog',
      body: 'What changed in each release, with RSS and Atom.',
    },
    { href: '/security/', title: 'A security page', body: 'How data is protected, in specifics.' },
    {
      href: '/accessibility/',
      title: 'Accessibility',
      body: 'Built toward WCAG 2.2 AA, with the known gaps listed.',
    },
    {
      href: '/help/importing/',
      title: 'Your data can leave',
      body: 'Export your documentation at any time.',
    },
  ],
  /** How many FAQ entries from the help center's FAQ the home page shows. */
  faqCount: 5,
} as const;

/**
 * Cablefolio is open source, and there are two ways to have it. The home page
 * shows this, the pricing page puts it beside the plans, and the FAQ
 * (site/content/help/faq.md) answers it in one paragraph.
 */
export const OPEN_SOURCE = {
  heading: 'Open source, and yours to run',
  lead: `Cablefolio is open source under the AGPL-3.0. Anybody can run it on their own Cloudflare account, with every feature on and no limit on people. The paid service runs the same code, for teams who would rather not look after it.${SERVICE_NOT_OPEN}`,
  points: [
    'Free to run yourself: no license key, no plan, and nothing switched off',
    'It runs on your own Cloudflare account, so your records are in your own database',
    'Cloudflare’s Workers Paid plan is needed: $5 a month at the time of writing',
    'You do the updates and look after it. On the paid service, we do',
  ],
  links: [
    { label: 'Self-hosting guide', href: SITE.selfHostingUrl },
    { label: 'Source code on GitHub', href: SITE.sourceUrl },
  ],
} as const;

/**
 * Customer quotes for the home page. TODO(owner): add real quotes, each with
 * the customer's written permission, before showing this section. Until then
 * the list is empty and the section is not drawn: the site never publishes an
 * invented testimonial or a placeholder a visitor would read as one.
 */
export interface Testimonial {
  readonly quote: string;
  readonly name: string;
  readonly role: string;
  readonly company: string;
}
export const TESTIMONIALS: readonly Testimonial[] = [];

export const ABOUT = {
  title: 'About Cablefolio',
  description:
    'Why Cablefolio exists, what it is built to do and not to do, and the principles behind it: documentation, not monitoring; phone-first and offline; one record; security and accessibility built in.',
  lead: 'Cablefolio exists because the people who install and look after networks deserve documentation that is as easy to keep up to date on site as it is to read in the office.',
  sections: [
    {
      heading: 'Why we built it',
      body: 'Too much network documentation is written once, after the job, by someone who was not there, in a spreadsheet and a drawing that soon disagree. The technician in the telecom room — the person who actually knows which port goes where — has a phone, a label printer, and no signal.\n\nCablefolio starts there. It is built so the technician records the install while doing it, on a phone, offline, and the office gets rack drawings, port maps, floor plans, topology, and a handover report from that record without anyone redrawing anything.',
    },
    {
      heading: 'What we will and will not build',
      body: 'Cablefolio is **documentation, not monitoring**. It never scans, polls, or connects to your network, and it never will: that keeps it simple to trust and simple to run, and it leaves monitoring to the tools built for it.\n\nIt is built for the physical install — racks, ports, cable runs, rooms, floors — and for the people who hand sites over to clients.',
    },
    {
      heading: 'How we build it',
      body: '- **One record.** Each fact is kept once; every drawing, label, and report is generated from it.\n- **Honest software.** When something cannot work — no signal, no permission, a rule broken — Cablefolio says so in words instead of pretending.\n- **Secure by default.** Stored logins are encrypted, every reveal is audited, and no stored login is ever exported or kept offline.\n- **Accessible.** The app and this website aim for WCAG 2.2 AA. The [accessibility statement](/accessibility/) says how that is checked and lists the known gaps.\n- **Tested.** Features ship with tests, and the tests are tested too: a defect is planted, and they must fail.\n- **Open.** The whole source is public, so you can check any of this.',
    },
    {
      heading: 'Open source, and paid for how',
      body: `Cablefolio is open source under the AGPL-3.0, and the code is [on GitHub](${SITE.sourceUrl}). Running it yourself is free, with every feature on: see the [self-hosting guide](${SITE.selfHostingUrl}). The paid service is for teams who would rather not run it, and it pays for the work.${SERVICE_NOT_OPEN}`,
    },
    {
      heading: 'Independent, and reachable',
      body: 'Cablefolio is independent software with one maintainer, and there is no outsourced help desk. Write from the [support page](/support/) and a person who works on Cablefolio answers.',
    },
  ] satisfies readonly ContentSection[],
} as const;

export const SECURITY = {
  title: 'Security at Cablefolio',
  description:
    'How Cablefolio protects your documentation: HTTPS and HSTS, server-side sessions, a second factor, logins sealed with AES-256-GCM, an audit log, database recovery, and how to report a vulnerability.',
  lead: 'Network documentation holds the keys to your clients’ networks, so Cablefolio treats it that way: encrypted credentials, server-side sessions, multi-factor sign-in, an audit log of sensitive actions, and a database that can be wound back. The code is public, so you can check it.',
  sections: [
    {
      heading: 'Where your data lives',
      body: 'Cablefolio runs on Cloudflare’s platform: Workers for the application, D1 for the database, and R2 for photos and files, all encrypted at rest by Cloudflare. Every connection is HTTPS, and browsers are told to use nothing else (HSTS). On the hosted service, each organization’s data is kept apart from every other’s in every query. If you run Cablefolio yourself, all of it is in your own Cloudflare account, and we never see it.',
    },
    {
      heading: 'Signing in',
      body: '- Passwords are stored only as salted PBKDF2-SHA256 hashes and compared in constant time. A password needs at least twelve characters and is checked against common choices.\n- Repeated failures pause the account and the network they come from.\n- Any account that signs in with a password can add an authenticator app as a second factor, with one-time recovery codes.\n- Sessions are rows on the server, named by a signed, HttpOnly, Secure, SameSite=Strict cookie. A session ends after seven days idle or thirty days at most, can be ended from the security page per device, and a password change ends the others.',
    },
    {
      heading: 'Credentials and secrets',
      body: 'Device logins, property access codes, and client vault entries are sealed with AES-256-GCM, each bound to its own record. Each organization’s logins are sealed under a key of its own. One is shown only when somebody presses reveal: an owner, an admin, or a field technician they have allowed. Every reveal is audited. No list, search result, export, report, or offline copy ever carries a stored login. API tokens are stored only as hashes, and share and one-time links only as hashes of their secrets.',
    },
    {
      heading: 'Accountability',
      body: 'Every sign-in, failure, lockout, session revocation, password change, account change, export, and credential reveal is written to an audit log. The app never edits it, and deletes it only together with the whole organization. Owners and admins can filter it. On the Business plan, and when you run Cablefolio yourself, they can also export it, and list the logins one account has revealed that have not been changed since.',
    },
    {
      heading: 'Backups and recovery',
      body: 'The database can be put back to [any minute of the last thirty days](https://developers.cloudflare.com/d1/reference/time-travel/) with Cloudflare D1 Time Travel. Photos and files are in Cloudflare R2, which is [designed for eleven nines of annual durability](https://developers.cloudflare.com/r2/reference/durability/). R2 keeps no older versions, so nightly encrypted backups to a bucket of your own are there on every paid plan, and when you run Cablefolio yourself. See [backups](/help/backups-and-the-expiry-digest/).',
    },
    {
      heading: 'Certifications, labeled honestly',
      body: 'Cablefolio runs on Cloudflare, which holds ISO/IEC 27001, ISO/IEC 27701, ISO/IEC 27018, and SOC 2 Type II, among others; see Cloudflare’s [compliance resources](https://www.cloudflare.com/trust-hub/compliance-resources/). Those are Cloudflare’s certifications for its platform, not Cablefolio’s. Cablefolio itself holds no certification, and no outside firm has audited or tested it. It is reviewed by its maintainer, with AI tools, and the [security review](https://github.com/RandyNorthrup/cablefolio/blob/main/docs/security-review.md) is in the repository.',
    },
    {
      heading: 'Your data leaves with you',
      body: 'Export your documentation at any time: the whole record as JSON, or with its photos and files as a ZIP (up to {{BACKUP_MAX_OBJECTS}} of them, and 2 GB). The main tables download as CSV or Excel, and reports as PDF or Word. Stored logins are never in an export, so read those out before you leave. There is no long-term contract and no exit fee. See [your organization’s data](/help/accounts-and-security/#look-after-your-organization-s-data).',
    },
    {
      heading: 'How the software is built',
      body: 'Every request is checked against a strict schema. The app’s pages carry a strict Content-Security-Policy with no third-party scripts, and a change is accepted only from the app’s own site. Dependencies are pinned and audited. Every change runs the unit and integration tests, static analysis, a scan for leaked secrets, and end-to-end tests in real browsers with accessibility checks. Defects are planted too, to prove that the tests catch them. What changes is published in the [changelog](/changelog/), and the [security model](https://github.com/RandyNorthrup/cablefolio/blob/main/docs/security-model.md) lists each control and what is not covered.',
    },
    {
      heading: 'This website',
      body: 'This website sets no cookies. It protects its two forms with Cloudflare Turnstile and a per-network rate limit, and stores only what you send through them. Visits are counted by Cloudflare Web Analytics, which sets no cookie. Its [privacy policy](/privacy/) says exactly what that is.',
    },
    {
      heading: 'Report a vulnerability',
      body: 'If you have found a security problem in Cablefolio or this website, report it privately [on GitHub](https://github.com/RandyNorthrup/cablefolio/security/advisories/new). If you have no GitHub account, choose **Security** on the [support page](/support/) or write to {{SUPPORT_EMAIL}}. Say what you found, how to reproduce it, and any request id you saw. Test on an installation of your own, not on the hosted service, which holds other people’s records.\n\nYou hear back within 2 days, and within 7 days you are told whether it is confirmed. A critical or high finding is fixed within 30 days, and anything else within 90. The [security policy](https://github.com/RandyNorthrup/cablefolio/blob/main/SECURITY.md) has the whole process.',
    },
  ] satisfies readonly ContentSection[],
} as const;
