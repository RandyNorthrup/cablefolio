# Roadmap

What is planned for Cablefolio over the next year, and what is not. It is a
direction and not a promise: one person maintains this, and there are no dates.
What has already shipped is in the [changelog](CHANGELOG.md).

To suggest something, open an
[issue](https://github.com/RandyNorthrup/cablefolio/issues/new/choose).

## Next

- **Prove the field tools on real phones.** Reading labels with the camera,
  NFC tags, and a whole job done offline and then synced are tested in
  emulated browsers. They still need a run on real iPhones and Android phones,
  with the results written down.
- **Open the paid service** at [cablefolio.com](https://cablefolio.com).
- **More imports.** Autotask and ConnectWise, which need partner accounts
  first.
- **More languages.** Most of the text on screen comes from one catalog, and
  English is the only language in it. The text still written into the code has
  to move there first.
- **A second maintainer**, so that changes get a second reader
  ([Governance](GOVERNANCE.md)).

## Later, if people ask

- Scheduled imports from Microsoft 365, Google Workspace, HaloPSA, and Syncro.
  Today each import is a snapshot you start yourself.
- An app-store version, after the phone tests.
- SAML sign-in.

## Not planned

- Monitoring, discovery, SNMP, alerts, remote access, and polling of
  configurations. Cablefolio records what people tell it.
- Quoting, price catalogs, invoicing, and purchase orders.
- Scheduling, dispatch, time tracking, and service desk tickets. A work order
  or a note can link to a ticket in the system you use.
- A built-in AI assistant. The read-only MCP server lets you use your own.
- 3D views and outside-plant mapping.
