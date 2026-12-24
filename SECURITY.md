# Security policy

## Supported versions

Fixes go into the newest release, and only there. An installation gets them by
updating ([Self-hosting](docs/self-hosting.md#update)).

## Reporting a vulnerability

Report it privately, through GitHub:
**[Report a vulnerability](https://github.com/RandyNorthrup/cablefolio/security/advisories/new)**.
Please do not open an issue, a pull request, or a discussion about it.

Say what you did and what you saw, which version you were on (the **About**
page has it), and what somebody could do with it. If there was an error
message, include its request id. Never include real client data.

Test on an installation of your own. The paid service at cablefolio.com holds
other people's records: do not test against it.

## What happens next

1. You hear back within **2 days**.
2. Within **7 days** you are told whether it is confirmed, and how serious it is.
3. A critical or high finding is fixed within **30 days**, and anything else
   within **90 days**. If one of those cannot be met, you are told why.
4. The fix ships in a release, with an entry in the
   [changelog](CHANGELOG.md) and a GitHub security advisory. The advisory
   credits you, unless you would rather it did not.

Cablefolio has one maintainer. These are the times that one person works to.

## Checking a release

Each [release](https://github.com/RandyNorthrup/cablefolio/releases) carries
the source archive, a CycloneDX list of its dependencies, `SHA256SUMS`, and a
signed record that this repository's release workflow made them:

```bash
sha256sum --check SHA256SUMS
gh attestation verify cablefolio-<version>.tar.gz --repo RandyNorthrup/cablefolio
```

## How it is protected

[Security model](docs/security-model.md) lists the control in each area, what
it assumes, and what is not covered. The
[multi-tenant security review](docs/security-review.md) is the project's own
review of its threats, by the maintainer with AI tools. No outside firm has
tested Cablefolio.

Every change runs the full test suite, semgrep, CodeQL, a secret scan, and a
dependency audit, and the audit runs again every Monday.
