# PR summary — Issue #89

## Summary

Adds the `Develop-2` ruleset as code in `.github/rulesets/Develop-2.json`. It
requires `pr-quality`, `spellcheck`, `actionlint`, `shellcheck` and
`Semgrep SAST scan` alongside the current `gitleaks`, `markdownlint` and
`dependency-review`, each tied to the GitHub Actions app (integration_id 15368).
`pr-quality` is a new read-only workflow, `.github/workflows/pr-quality.yml`,
that runs `deno fmt --check`, `deno lint`, `deno check` and the tests on
`pull_request`, so the test gate reports on every pull request into `Develop`,
forks included. The existing `quality` job is push-only, so it is not required.
A new test, `test/RequiredChecks.ts`, fails if any required context stops
matching a workflow job with a `pull_request` trigger that covers every ordinary
PR into `Develop`; a `push` trigger never counts. CONTRIBUTING.md documents the
checks and the command an admin runs to apply the ruleset. Applying it to the
live repository needs admin rights this run does not have, so that step is still
open. Part of #89.

## Spec

### Intent and Rationale

- The real fix is a repository setting, and the worker account has
  `admin:false, maintain:false` on this repository, so it cannot edit the
  ruleset itself. The in-repo part is a reviewable body for the API call plus a
  test that keeps it correct.
- With the ruleset in the repo, the admin applies a reviewed file with one
  command instead of clicking the contexts in by hand. A later job rename or
  trigger change that would leave a required check never reporting (which blocks
  every merge) or matching nothing now fails `quality`.

### Essential Design Decisions

- The JSON mirrors every live rule of ruleset 20903678 (linear history, strict
  status checks, the pull-request review rule), because `PUT` replaces the whole
  `rules` array. Only the five contexts are added. `bypass_actors` is left out,
  because the worker cannot read it without admin rights.
- `reportsOnPullRequestsInto` is a conservative stand-in for GitHub's trigger
  matching and fails closed: it returns true only for a `pull_request` trigger
  that runs on every ordinary PR head into `Develop`. It accepts no filter, or
  `branches` listing a literal `Develop`, `*` or `**` with no `!` pattern. It
  rejects `paths`, `paths-ignore` and `branches-ignore`. A `types` list must
  include `opened`, `synchronize` and `reopened`, and also `ready_for_review`
  when the job's `if:` skips drafts. A `push` trigger never counts, whatever its
  filter: a push event fires in the repository pushed to, so a fork PR never
  gets it and a required check behind it would stay pending forever. A `push`
  trigger next to a covering `pull_request` one is harmless, and never rescues a
  `pull_request` trigger that does not cover. An event value that is neither
  null nor an object fails closed. The live test also passes the required job: a
  skipped job reports as passing, so a job with `needs`, `strategy.matrix`, a
  reusable-workflow `uses`, or any `if:` other than the repository's exact
  draft-skip expression fails closed. The limit is marked with
  `SIMPLE-ON-PURPOSE`.
- `quality.yml` keeps its `push` trigger and its `jobs.quality` job, which
  `test/QualityWorkflow.ts` pins. Its job commits fmt/lint fixes back using the
  `ACTIONS_PUSH` secret, so adding a `pull_request` trigger to it would be a
  design change, not a safe edit. The issue said to confirm the check reports on
  fork PRs "or add a `pull_request` trigger for the test step". It does not
  report on forks, so the test step gets its own workflow: `pr-quality.yml`, job
  `pr-quality`, triggered by `pull_request` with the repository's `types` list
  and draft-skip `if:`, `permissions: contents: read`, a checkout with
  `persist-credentials: false` and no token, SHA-pinned actions, a
  `timeout-minutes`, no secret and no commit or push step. It runs the same
  least-privilege `deno test` flags as `quality.yml` (no net/run/env, writes
  confined to `$RUNNER_TEMP`) and does not run `deno outdated`, so it tests the
  committed dependencies and never adopts new ones. The ruleset requires
  `pr-quality`, not `quality`, and CONTRIBUTING.md says so.

### Undiscoverable Facts

- Intent revalidation: review — reviewed Develop@e3b84910b2ad — since
  2026-09-29T23:26:32Z (issue opened) — 6 overlapping, 0 cited by an owner, 0
  delivered by this issue — INCOMPLETE. Classification: **actionable**. The six
  listed commits change job timeouts, caching and action pins. None of them
  touches the ruleset or the required checks. The two paths the worker did not
  check have no effect: `quality.yml` is `.github/workflows/quality.yml`, which
  this PR reads but does not change, and `test/Codeowners.ts` does not exist on
  `Develop`.
- Checked live on 2026-12-22:
  `gh api repos/stSoftwareAU/TagsTS/rulesets/20903678` still requires only
  `gitleaks`, `markdownlint` and `dependency-review`.
- An earlier run found that merged PR #107's head commit has check runs named
  `quality`, `actionlint`, `shellcheck`, `spellcheck` and `Semgrep SAST scan`
  from the GitHub Actions app (integration_id 15368). This shows the
  push-triggered `quality` check attaches to same-repository PR heads. It does
  not attach to fork PRs, because the push event fires in the fork, which is why
  `pr-quality` exists.
- The `pr-quality` check has not yet run on GitHub: its first run is on this
  PR's head. Until an admin applies the ruleset it blocks nothing.

## Evidence

Backend/CI configuration only; no UI files are touched.

```mermaid
flowchart LR
    J[".github/rulesets/Develop-2.json"] --> T["test/RequiredChecks.ts<br/>(runs in quality)"]
    W[".github/workflows/*.y(a)ml<br/>job names + triggers"] --> T
    J -->|"admin: gh api -X PUT …/rulesets/20903678"| R["Live Develop-2 ruleset"]
    R -->|blocks merge until green| P["PR into Develop"]
```

## Acceptance Criteria

<!-- vibe-spec-review inputs="diff+issue-body" -->

- **met** — "confirm the check context still reports on PRs from forks before
  requiring it, or add a `pull_request` trigger for the test step" — the
  required test context is now `pr-quality`, whose workflow
  `.github/workflows/pr-quality.yml` triggers on `pull_request`.
  `test/PrQualityWorkflow.ts` asserts that trigger, the draft-skip `if:` and the
  read-only, SHA-pinned job with no secret. `test/RequiredChecks.ts` fails if a
  required context is backed only by a `push` trigger (the "never counts a push
  trigger alone" test and the live "every required check" test). The ruleset
  file requires `pr-quality` and not `quality`.
- **missing** — "A repo admin should add `quality` (and ideally `spellcheck`,
  `actionlint`, `shellcheck` and `Semgrep SAST scan`) to
  `required_status_checks` on the `Develop-2` ruleset" — reviewer: missing —
  reason: external: the live ruleset 20903678 still requires only `gitleaks`,
  `markdownlint` and `dependency-review` (checked 2026-12-22), and the worker
  account has `admin:false, maintain:false`, so it cannot apply the change. A
  repository admin runs
  `gh api -X PUT repos/stSoftwareAU/TagsTS/rulesets/20903678 --input .github/rulesets/Develop-2.json`
  from a checkout of `Develop` once this PR merges.

## Test Plan

- Added `test/RequiredChecks.ts`:
  - Unit tests for `requiredContexts`, which throws a named error when the rule,
    the rules array or the checks array is missing.
  - Unit tests for `jobCheckNames`: the job `name` wins over the job id
    (`Semgrep SAST scan`), and the id is used when there is no string name.
  - Unit tests for `reportsOnPullRequestsInto`, `skipsDrafts`,
    `jobAlwaysReports` and `findJob`. They cover string, array and object
    triggers, and pair each refusal with a near-identical allowed case. Refused:
    `branches: [main]`, `branches-ignore: ["**"]`, `push` limited to `Develop`,
    `paths`/ `paths-ignore` on either trigger, `pull_request.branches-ignore`,
    `types: [closed]`, `[opened]` or `[opened, reopened]`, a string `types`,
    `branches: ["**", "!Develop"]`, a non-string branch entry, `push` with only
    `tags` or `tags-ignore`, a draft-skipping job whose trigger lacks
    `ready_for_review`, a job with `needs`, `strategy.matrix`, `uses`,
    `if: false` or any other `if:` (including
    `!github.event.pull_request['draft']`), and `push: "x"`, `push: [Develop]`,
    `pull_request: true` or `pull_request: []`.
  - Unit tests for the push rule: a `push` trigger alone is refused whatever its
    filter (none, `branches-ignore: [Develop]`, `branches`, tags), a `["push"]`
    list is refused, and `push` beside a valid `pull_request` trigger is
    accepted but never rescues a `pull_request` with `paths`.
  - Live tests on the committed file. The ruleset requires exactly the eight
    contexts, each with integration_id 15368, and keeps Develop's existing
    protection. Each required context matches exactly one workflow job that
    reports on PRs into `Develop`; a check that some jobs were scanned stops
    this test passing vacuously.
- Added `test/PrQualityWorkflow.ts`: the `pr-quality` job runs on `pull_request`
  (and is covered per `reportsOnPullRequestsInto`) with the exact draft-skip
  `if:` and `types` list; permissions are `contents: read` at workflow and job
  level; no `secrets.` reference, no checkout token,
  `persist-credentials: false`, no `git commit`/`git push`/`deno outdated`;
  every `uses:` is a full SHA; and it runs `deno fmt --check`, `deno lint` (no
  `--fix`), `deno check` and a `deno test` without `-A`, `--allow-net`, `run`,
  `env`, `ffi` or `import`, with writes scoped to `$RUNNER_TEMP`.
- Seen failing first: the three live tests failed with
  `NotFound … readfile '.github/rulesets/Develop-2.json'` before the ruleset
  file existed, and pass with it.
- Seen failing first (review round on this PR): with `quality` still required,
  the live "every required check" test passed although `quality.yml` is
  push-only. After the push rule changed it failed with
  `quality: .github/workflows/quality.yml does not report on pull requests into
  Develop`,
  and passes once the ruleset requires `pr-quality`.
- Seen failing first: the previous helper returned true for `push` with only
  `tags: ["v*"]` or `tags-ignore: ["v*"]`, `pull_request.types: [closed]` and
  `branches: ["**", "!Develop"]`. It also returned true for a job with
  `needs: [x]`, `if: false`, `if: github.event_name == 'pull_request'` on a
  `push` trigger, a bracketed draft check, or a matrix, and for `push: "x"` and
  `pull_request: true`. The current helper returns false for each.
- `deno fmt --check`, `deno lint` and `deno check` pass. The full suite
  (`deno test --allow-all --parallel test/*`, as `quality.sh` runs it) reports
  `ok | 254 passed | 0 failed`, including `test/ContributingDocs.ts` after the
  CONTRIBUTING.md edit.
- cspell (`.github/workflows/cspell.json`) and markdownlint-cli2 reported no
  issues for the changed files.
- No test that existed on `Develop` was edited. The tests in
  `test/RequiredChecks.ts` are all added by this PR; in this round its
  push-accepting cases (`push` with no filter, with `branches-ignore`, the
  string form `push`, and tags with `branches-ignore`) now assert the opposite,
  which supersedes only this branch's own earlier wording.

## Not done / not checked

- The live ruleset has not been changed or verified after an apply. That is the
  external step above.
- PRs from forks still get no `quality` run (the auto-fix job is push-only by
  design); they get `pr-quality` instead. No fork PR was run: this is from the
  workflow triggers and the tests, not an observed fork run.
- `bypass_actors` on the live ruleset could not be read without admin rights.
  The file leaves them out, and the `PUT` command is expected to keep them
  unchanged.
