<p align="center">
  <img src="docs/images/banner.svg" alt="Cablefolio — phone-first documentation for client network installs" width="100%">
</p>

<p align="center">
  <a href="https://github.com/RandyNorthrup/cablefolio/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/RandyNorthrup/cablefolio/actions/workflows/ci.yml/badge.svg?branch=main"></a>
  <a href="https://github.com/RandyNorthrup/cablefolio/actions/workflows/codeql.yml"><img alt="CodeQL" src="https://github.com/RandyNorthrup/cablefolio/actions/workflows/codeql.yml/badge.svg?branch=main"></a>
  <a href="https://scorecard.dev/viewer/?uri=github.com/RandyNorthrup/cablefolio"><img alt="OpenSSF Scorecard" src="https://api.scorecard.dev/projects/github.com/RandyNorthrup/cablefolio/badge"></a>
  <a href="https://www.bestpractices.dev/projects/18690"><img alt="OpenSSF Best Practices" src="https://www.bestpractices.dev/projects/18690/badge"></a>
  <a href="https://github.com/RandyNorthrup/cablefolio/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/RandyNorthrup/cablefolio"></a>
  <a href="LICENSE"><img alt="License: AGPL-3.0" src="https://img.shields.io/badge/license-AGPL--3.0-2457d6"></a>
</p>

<p align="center">
  <b>Document every client site — racks, ports, cable runs, floor plans, networks, and photos —<br>
  from a phone in the comms closet or a wide screen in the office.</b>
</p>

<p align="center">
  <a href="docs/self-hosting.md">Self-host it</a> ·
  <a href="https://cablefolio.com">Hosted service</a> ·
  <a href="https://github.com/RandyNorthrup/cablefolio/wiki">Wiki</a> ·
  <a href="CHANGELOG.md">Changelog</a> ·
  <a href="SECURITY.md">Security</a> ·
  <a href="CONTRIBUTING.md">Contributing</a>
</p>

<p align="center">
  <img src="docs/images/screens/rack-front-dark.png" alt="A rack elevation drawn as the real cabinet: patch panels, switches with link lights, cable managers, blanks, a shelf, an NVR, and a NAS" width="100%">
</p>

## What it is

Cablefolio is for the people who install and look after small and mid-size networks: MSPs,
low-voltage integrators, and in-house IT. It keeps the as-built record of each client site: what is
in which rack, which port goes where, which run is which cable, what the floor looks like, which VLAN
a camera is on, what the customer signed off, and the photos that prove it.

It is **documentation, not monitoring**. Nothing polls or discovers a network. It keeps working
where there is no signal, and sends what you recorded when the signal comes back.

<table>
  <tr>
    <td width="33%"><img src="docs/images/screens/phone-property.png" alt="A property on a phone"></td>
    <td width="33%"><img src="docs/images/screens/phone-rack.png" alt="A rack on a phone"></td>
    <td width="33%"><img src="docs/images/screens/phone-cable-run.png" alt="A cable run with tester readings on a phone"></td>
  </tr>
</table>

## Two ways to run it

|                             | Self-hosted                                                                                            | Hosted service                           |
| --------------------------- | ------------------------------------------------------------------------------------------------------ | ---------------------------------------- |
| **Where**                   | Your own Cloudflare account                                                                            | [cablefolio.com](https://cablefolio.com) |
| **Price**                   | No charge for the software. Cloudflare's Workers Paid plan is $5 a month, and usage beyond it is extra | Paid plans, opening soon                 |
| **Features**                | All of them                                                                                            | By plan                                  |
| **People**                  | As many as you like                                                                                    | By plan                                  |
| **Who keeps it up to date** | You                                                                                                    | We do                                    |

**[Self-hosting](docs/self-hosting.md)** takes you from an empty Cloudflare account to signing in. It
needs Node.js, Git, and a terminal, and no server.

## Features

- **Sites as a tree.** Client, property, room, rack, device, and cable run, each with a short ID, a
  history of every change, revert, and a recycle bin. Clients and properties can also be archived.
- **Racks drawn as racks.** Front and back at true height, with drag to mount, reservations, and
  several racks side by side.
- **Ports and links.** A faceplate for each device, patch panels front and rear, a trace from end to
  end, link aggregation, transceivers, and a power budget.
- **Cabling.** Runs with cable IDs, tester readings, pathways and how full they are, and a
  patch-cord length check.
- **Floor plans and maps.** Floors with walls, rooms, devices, and runs, and topology, wiring,
  signal-flow, and layer-3 maps to export as SVG or PNG.
- **Networks.** VLANs, subnets, wireless networks, and circuits, with a list of what does not add up.
- **In the field.** Photos you can mark up, barcode and QR scanning, reading labels with the camera,
  NFC tags, and an app that keeps recording with no signal.
- **Handover.** Checklists, work orders, customer sign-off, and reports as a web page, PDF, Word,
  Excel, or CSV.
- **Passwords.** Device and client logins, encrypted, with every reveal written down, and one-time
  links to send one.
- **People.** Roles, access limited to one client, a client portal, a second factor, and an audit log.
- **Connections.** A REST API, signed webhooks, and a read-only
  [MCP](https://modelcontextprotocol.io) server that lets your own AI assistant look things up.
- **Coming from somewhere else.** Imports from IT Glue, Hudu, NetBox, Fing, UniFi, Meraki,
  spreadsheets, and the common password managers. Each one waits for your review before it counts.

<details>
<summary><b>More screenshots</b></summary>

|                                                                                          |                                                                                            |
| ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| ![Dashboard with needs-attention counts](docs/images/screens/dashboard.png)              | ![Dashboard in the dark theme](docs/images/screens/dashboard-dark.png)                     |
| ![A property with its access facts, counts, and rooms](docs/images/screens/property.png) | ![A device page with its facts, details, links, and power](docs/images/screens/device.png) |
| ![The ports screen: faceplate and patch panels](docs/images/screens/ports-faceplate.png) | ![The rear of a rack](docs/images/screens/rack-back.png)                                   |
| ![A floor plan with rooms, devices, and runs](docs/images/screens/floor-plan.png)        | ![The topology map](docs/images/screens/topology.png)                                      |
| ![The wiring map](docs/images/screens/topology-wiring.png)                               | ![A VLAN with its subnets and ports](docs/images/screens/vlan.png)                         |
| ![A cable run with tester readings](docs/images/screens/cable-run.png)                   | ![The photo timeline](docs/images/screens/photos.png)                                      |
| ![The printed report](docs/images/screens/report.png)                                    | ![QR and tape labels](docs/images/screens/labels.png)                                      |
| ![The estate-wide Resources table](docs/images/screens/resources.png)                    | ![Needs attention](docs/images/screens/attention.png)                                      |
| ![The command palette](docs/images/screens/command-palette.png)                          | ![Offline: kept properties and queued edits](docs/images/screens/offline.png)              |
| ![Security: authenticator app and sessions](docs/images/screens/security.png)            | ![Accounts and roles](docs/images/screens/users.png)                                       |

</details>

## How it is built

One Cloudflare Worker serves a React app and a JSON API. The records are in D1 (SQLite), and the
photos and files in R2.

```mermaid
flowchart LR
  subgraph Device["Phone or desktop browser"]
    SPA["React 19 SPA<br/>TanStack Query · wouter"]
    SW["Service worker<br/>app shell + OCR engine cache"]
    IDB[("IndexedDB<br/>kept properties + write queue")]
    SPA --- SW
    SPA --- IDB
  end
  subgraph CF["Cloudflare"]
    W["Worker<br/>Hono API + static assets"]
    D1[("D1<br/>SQLite")]
    R2[("R2<br/>photos · files · signatures")]
    BR["Browser Rendering<br/>PDF reports"]
    EM["Email Service<br/>reset · digest · backup failures"]
    CRON["Cron<br/>webhook retries · backups · digest"]
  end
  SPA -- "HTTPS /api (session cookie or bearer token)" --> W
  W --> D1
  W --> R2
  W --> BR
  W --> EM
  CRON --> W
  W -- "signed webhooks" --> EXT["Your receivers"]
  W -- "encrypted nightly backups (SigV4)" --> S3[("Your S3 or R2 bucket")]
```

Each API request goes through one chain of checks before a route runs: where it came from, who sent
it, and which organization and client they may see. Both sides check input with the same schemas.
[Architecture](https://github.com/RandyNorthrup/cablefolio/wiki/Architecture) has the details.

```text
src/         The app: pages, components, offline queue, camera and NFC scanning, styles
worker/      The API: sign-in, database access, routes, reports, scheduled jobs
shared/      Schemas, constants, rules, and the message catalog, used by both
migrations/  Database changes, applied in order
site/        The public website and help center, cablefolio.com
test/, e2e/  Tests in the Workers runtime, and in real browsers
docs/        The in-app guide, self-hosting, security, and formats
scripts/     Setup, deployment, and quality tools
```

## Work on it

You need Node.js 24 or newer. Everything runs on your computer, with no Cloudflare account.

```bash
npm ci
npm run types              # types for the Worker's settings
npm run secrets:generate   # a login and keys for this computer only
npm run db:migrate:local   # a local database
npm run dev                # http://localhost:5173
```

Sign in with the login in `LOGIN.local.md`. `npm run quality` runs the checks a change has to pass.
[CONTRIBUTING.md](CONTRIBUTING.md) has the rest.

## Security

Stored passwords and access codes are encrypted, and the key that unlocks them is not in the
database. Every reveal is recorded. The [security model](docs/security-model.md) lists each control
and what is not covered, and the [assurance case](docs/assurance-case.md) makes the argument and
says where it is weakest. No outside firm has tested Cablefolio.

Report a problem [privately](SECURITY.md), never in an issue.

## Documents

| Document                                                                       | What it is for                                        |
| ------------------------------------------------------------------------------ | ----------------------------------------------------- |
| [User guide](https://github.com/RandyNorthrup/cablefolio/wiki/Getting-Started) | Using the app                                         |
| [Self-hosting](docs/self-hosting.md)                                           | Installing, updating, backing up                      |
| [Accessibility](docs/accessibility.md)                                         | The target, how it is checked, and the known gaps     |
| [Backup format](docs/backup-format.md)                                         | Reading a backup without the app                      |
| [Roadmap](ROADMAP.md)                                                          | What is next, and what is out of scope                |
| [Governance](GOVERNANCE.md)                                                    | Who decides, and what happens if the maintainer stops |
| [Support](SUPPORT.md)                                                          | Where to ask                                          |

## License

Copyright © 2026 Randy Northrup.

Cablefolio is free software under the [GNU Affero General Public License, version 3](LICENSE) only. You may
run it, change it, and share it. If you change it and let others use your version over a network, you
must offer them its source. The software it includes keeps its own licenses, listed in
[third-party notices](public/third-party-notices.txt).

The pictures of devices in `public/device-art` were made for this project with an AI image generator. The
license covers the code and those pictures. It does not give you the Cablefolio name or logo for a
service of your own.
