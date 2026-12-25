# Governance

How Cablefolio is run, by whom, and what happens if that person stops.

## Who decides

Cablefolio has one maintainer, [Randy Northrup](https://github.com/RandyNorthrup),
who owns the repository and the paid service at
[cablefolio.com](https://cablefolio.com), and has the last word on what goes
in. Decisions are made in public, in issues and pull requests. Reports of
security problems are the exception, and stay private until there is a fix.

## Roles

| Role        | Who            | What they do                                                                                                                                        |
| ----------- | -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Maintainer  | Randy Northrup | Reviews and merges changes, makes releases, answers security reports, enforces the code of conduct, and keeps the repository's settings and secrets |
| Contributor | Anyone         | Reports problems, suggests changes, and opens pull requests, as [CONTRIBUTING.md](CONTRIBUTING.md) describes                                        |

There are no other maintainers yet. Somebody who has had several good changes
merged, and reviews other people's well, can be invited to become one. A new
maintainer gets write access and a share of the security reports, and
two-factor authentication on GitHub is a condition.

## How a change gets in

- Everyone's changes go through a pull request, the maintainer's included, and
  the required checks have to pass.
- The maintainer reviews every contributed pull request against the list in
  [CONTRIBUTING.md](CONTRIBUTING.md#what-a-review-checks).
- With one maintainer, nobody else reviews the maintainer's own changes. The
  automated checks are what stands in for that, and they are not the same as a
  second person. When there is a second maintainer, each will approve the
  other's changes.
- A change to what the product is, to how it protects data, or to the license
  starts as an issue, so that people can object before the work is done.

## What it will not become

Cablefolio documents networks. It does not monitor, poll, or discover them,
and it does not quote, invoice, or dispatch. Requests for those are declined.

## The paid service and this repository

The service runs the code in this repository. No feature is held back from it:
a self-hosted installation has all of them. What the service charges for is
the running: hosting, updates, backups, and support.

Contributions stay under the AGPL-3.0 and their authors' copyright. There is
no agreement that would let the maintainer take them closed.

## If the maintainer stops

This is a one-person project, and that is a real risk to weigh before relying
on it. What limits the damage:

- Someone the maintainer trusts is the emergency custodian. They hold recovery
  credentials for the GitHub account that owns this repository, and can keep
  issues, changes, and releases going if the maintainer cannot. Releases are
  built and signed by GitHub Actions, so they need no key from the maintainer's
  computer. The custodian is not a second maintainer and reviews nothing today.
- The custodian can also reach what the paid service runs on: the Cloudflare
  account, the registrar that holds its domain name, and the Stripe account.
  That lets them keep the service up, or close it in good order as its
  [terms](https://cablefolio.com/terms/) say, with notice, time to export, and
  refunds. It is not a promise that somebody will carry the service on.
- The license lets anyone copy the repository and carry on.
- The tests, the release steps, and the reasons behind them are in the
  repository and the wiki, not in one person's head.
- A self-hosted installation depends on nothing of the maintainer's. It keeps
  running.
- An account's owner can export its records, photos, and files at any time, in
  a [documented format](docs/backup-format.md).

If maintenance has to end, the README will say so and the repository will be
archived.
