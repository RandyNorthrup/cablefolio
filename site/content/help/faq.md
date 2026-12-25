# Frequently asked questions

Short answers to common questions about Cablefolio: what it is, who it is for, whether you can run it yourself, how it works on site, and what it costs.

## What is Cablefolio?

Cablefolio is network and low-voltage documentation software for MSPs, IT teams, and cabling contractors. It records every client site — properties, rooms, racks, devices, ports, and cable runs — with floor plans, topology maps, QR and NFC labels, photos, checklists, work orders, and reports, and it works offline on a phone.

## Who is Cablefolio for?

Cablefolio is for the people who install and look after networks: managed service providers, structured-cabling and low-voltage contractors, in-house IT teams, and AV and security integrators. See [solutions](/solutions/).

## Is Cablefolio open source? Can I run it myself?

Yes to both. Cablefolio is open source under the AGPL-3.0, and the code is [on GitHub]({{SOURCE_URL}}). Anybody can run it on their own Cloudflare account, with every feature on and for any number of people. Cloudflare's Workers Paid plan is needed, which is [$5 a month](https://developers.cloudflare.com/workers/platform/pricing/) at the time of writing. The [self-hosting guide]({{SELF_HOSTING_URL}}) has the steps. The paid service is the same code, for teams who would rather not run it. {{SIGN_UP_STATUS}}

## Does Cablefolio monitor or scan my network?

No. Cablefolio is documentation, not monitoring: there are no agents to install, and it never connects to, scans, or polls a network. It records what your team installs and finds. Devices can be imported from files that other tools export, such as Fing, Meraki, and UniFi.

## Does Cablefolio work without a signal?

Yes. Keep a property on your phone before a visit, and you can add and edit rooms, racks, devices, and cable runs, add notes, photos, and files, and check off a checklist's steps with no signal. Changes wait in a queue and are sent in order when the connection returns. Some changes, such as linking ports, moving a device, or drawing on a floor plan, need a connection. See [Offline](/help/offline).

## Is there a mobile app?

Cablefolio is a progressive web app: it runs in the browser on a phone, a tablet, or a desktop, can be added to the home screen, and works offline. There is nothing to install from an app store. Two things depend on the browser: scanning a code inside the app needs one that can read codes, such as Chrome on Android, and writing NFC tags needs Chrome on Android.

## Which browsers does Cablefolio support?

Cablefolio is built for current browsers. Its automated tests run in Chromium, at desktop and phone sizes, and in WebKit, the engine Safari uses, at iPhone size. Scanning a code in the app needs a browser that can read codes, such as Chrome on Android; in any other, type the value, or open a label with the phone's own camera app. Writing NFC tags needs Chrome on Android.

## How is my data protected?

Data travels over HTTPS only and is stored on Cloudflare's platform, encrypted at rest. Device credentials, access codes, and vault entries are also sealed with AES-256-GCM, and every reveal is written to the audit log. Any staff account can add a second factor. No outside firm has audited Cablefolio, and the source is public so that you can check it. See [security](/security/).

## Can I export my data?

Yes, at any time: as JSON, or as a ZIP with its photos and files (up to {{BACKUP_MAX_OBJECTS}} of them, and 2 GB). The main tables also download as CSV or Excel, and reports as PDF or Word. Stored logins are never in an export, so read those out before you leave.

## How much does Cablefolio cost?

{{PRICE_SUMMARY}} The paid service has no long-term contract and no minimum. See [pricing](/pricing/).

## Do my customers need a paid seat to see their documentation?

No. Client portal sign-ins never take a seat. A portal account sees its own client's sites, checklists, sign-offs, photos, and reports, read-only. The portal is on the Pro and Business plans, and there when you run Cablefolio yourself.

## How do I get help?

Start with this help center, which carries the same guide as the app. If it does not answer your question, email {{SUPPORT_EMAIL}} or write from the [support page](/support/). If you run Cablefolio yourself, ask on [GitHub]({{SOURCE_URL}}/discussions). The paid plans have targets for a first reply, which we aim for and do not guarantee. {{SUPPORT_TARGETS}}. A business day is Monday to Friday, 9 to 5 Pacific time, except US federal holidays.
