# Contributing

Thanks for helping improve `@stsoftware/tags`. This guide covers the few
conventions that are specific to this repository.

## Branch model

`Develop` is the integration branch — there is no `main`. Branch from `Develop`
and open your pull request against `Develop`.

Every push to `Develop` publishes the package to
[JSR](https://jsr.io/@stsoftware/tags) (`publish.yml`) and creates a
`v<version>` tag and GitHub Release (`github-release.yml`), so a merge is a
release.

Both deployment jobs bind to the existing `production` GitHub Environment, whose
deployment policy permits only `Develop`. Their push triggers remain restricted
to `Develop`; the release tag comes from the version in `deno.json`. The
Environment binding adds no reviewer or wait timer.

Publishing to JSR uses OIDC and requires no stored JSR token. The binding
changes the default OIDC subject to include `environment:production`; JSR
authorises the linked repository using its repository ID, with the existing
scope membership and audience permission checks. No registry trust change is
required for this binding.

```mermaid
%%{init: {"gitGraph": {"mainBranchName": "Develop"}}}%%
gitGraph
  commit id: "Develop"
  branch feature
  checkout feature
  commit id: "your change"
  commit id: "auto-increment patch"
  checkout Develop
  merge feature id: "publish + release"
```

## Quality gate

Run the local gate before pushing:

```bash
./quality.sh
```

It lints, type-checks, formats and runs the full test suite. CI runs the same
gate (`quality.yml`) on every branch other than `Develop`, so a change that
fails locally will fail in CI too.

## Required status checks

`.github/rulesets/Develop-2.json` holds the intended `Develop-2` ruleset for
`Develop`, which requires these checks to pass before merge:

- `pr-quality` (`pr-quality.yml`)
- `spellcheck` (`spellcheck.yaml`)
- `actionlint` (`actionlint.yml`)
- `shellcheck` (`shellcheck.yml`)
- `Semgrep SAST scan` (`semgrep.yml`)
- `gitleaks` (`gitleaks.yml`)
- `markdownlint` (`markdown-lint.yml`)
- `dependency-review` (`dependency-review.yml`)

`test/RequiredChecks.ts` fails if a listed check stops matching a job with a
`pull_request` trigger that covers pull requests into `Develop` (so renaming a
job or dropping its trigger is caught). A `push`-only trigger does not count,
because a push in a fork never fires here.

GitHub does not apply the file automatically. The live ruleset only matches the
file once a repository admin applies it with:

```bash
gh api -X PUT repos/stSoftwareAU/TagsTS/rulesets/20903678 --input .github/rulesets/Develop-2.json
```

Note: `quality` (`quality.yml`) commits fmt/lint fixes back with a repository
secret, so it runs only on `push` to every branch except `Develop` and never
reports on pull requests from forks. It is therefore not a required check.
`pr-quality` (`pr-quality.yml`) is its read-only counterpart: it runs on
`pull_request` with no secret, checks `deno fmt --check`, `deno lint`,
`deno check` and the tests, and reports on every pull request, forks included.

## Version bumps

You do not normally edit the version in `deno.json` yourself.
`update-package-version.yml` runs on every pull request to `Develop` and
compares your branch's version with the base:

| Your `deno.json` version | What happens                                                                         |
| ------------------------ | ------------------------------------------------------------------------------------ |
| Same as `Develop`        | The workflow bumps the patch number and pushes `chore: auto-increment patch version` |
| Ahead of `Develop`       | Left alone — use this for a deliberate minor or major bump                           |
| Behind `Develop`         | The check fails; merge `Develop` into your branch and retry                          |

## Changelog

Add a line under `## [Unreleased]` in [CHANGELOG.md](CHANGELOG.md) for any
user-visible change. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## Style

- Use British spelling in code, comments and docs (colour, behaviour); the spell
  check runs cspell with `en-GB`.
- Use Deno tooling only (`deno fmt`, `deno lint`, `deno test`) — no Node.js
  tooling.
- Keep changes small and focused, with tests that exercise real code.
