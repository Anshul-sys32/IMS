# Third-Party Notices

IMS is proprietary software. This does not change the licenses governing
third-party components included in, linked by, or distributed with the project.

## Dependency inventory

This document is the project-level location for third-party attribution and
license records. Add an entry for each dependency or asset that is bundled,
redistributed, or otherwise triggers an attribution/notice obligation.

| Component | Version | License | Usage / attribution |
|---|---|---|---|
| To be populated | — | — | Run dependency-license audits as packages are introduced. |

## Requirements

- Preserve each dependency's original license and copyright notices.
- Include required NOTICE files and attribution when redistributing dependencies.
- Review transitive dependencies, fonts, icons, images, and generated assets.
- Do not assume the IMS proprietary license overrides third-party licenses.
- Record license changes when dependency versions are upgraded.
- Do not bundle a dependency whose license is incompatible with the intended
  distribution model without reviewing it first.

## Auditing

When package manifests are introduced, add repeatable license-audit commands to
the relevant CI workflow. Review the output before each release and update this
file with the actual dependency names, versions, license identifiers, and
required notices. Do not leave the placeholder row as a release-ready inventory.
