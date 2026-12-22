# Pin Node to an exact patched release in `markdown-lint.yml`

## Summary

The `markdownlint` job in `.github/workflows/markdown-lint.yml` selected
`lts/*`, and its latest run installed Node 26.15.0, which is below the patched
floor for the V8 `JSON.parse` advisory. The job now pins Node `26.15.1`. A new
step directly after `actions/setup-node` runs
`test "$(node --version)" = "v26.15.1"`, so a different runtime fails the job
before `npm install` or the lint runs. The new `test/NodeRuntimePins.ts` checks
that every `setup-node` step in the repository's workflows stays pinned this
way.

The only criterion still open is the CI result on the PR, which can only be
observed after the push. Part of #122.

## Spec

### Intent and Rationale

- Pinning removes the floating `lts/*` selection, which allowed a vulnerable
  release. The runtime assertion catches the case where `setup-node` resolves a
  version other than the one requested.
- 26.15.1 is the issue's "Pin to" value. It is the newest entry in
  `actions/node-versions`' `versions-manifest.json`, which `setup-node` reads,
  so the runner can install it.

### Essential Design Decisions

- The validator only accepts the assertion step when it has no `if`,
  `continue-on-error` or `shell` key, and its `run` is just the assertion
  (optionally after `set -euo pipefail`). Otherwise the check could be switched
  off while the tests stay green.
- The patched floors (26.15.1, 24.24.0, 22.24.0) are written in
  `PATCHED_NODE_FLOORS`, taken from the issue's cited advisories. A Node line
  outside these three, or a `node-version-file`, is reported as a problem rather
  than passed unchecked.
- The live scan uses the existing `loadWorkflowDocs` from `test/ActionPins.ts`,
  as `test/ActionPinsScan.ts` and `test/CspellPinsScan.ts` do. It fails loudly
  on an empty workflow directory.
- The action SHA pins, permissions and job and check names are unchanged. The
  only workflow edits are the `node-version` value and the new assertion step.

### Undiscoverable Facts

- Intent revalidation: unverified — reviewed Develop@e3b84910b2ad — since
  2026-12-22T01:57:47Z (issue opened). Classification: **actionable**. The
  worker's check was unverified, so I ran it myself:
  `gh api
  "repos/stSoftwareAU/TagsTS/commits?sha=Develop&since=2026-12-22T01:57:47Z&path=.github/workflows/markdown-lint.yml"`
  returned no commits, the same query for `INTENT.md` returned none, and the
  repository has no `INTENT.md`.
- `gh api repos/nodejs/node/releases/tags/v26.15.1` shows the release was
  published on 2026-12-17. nodejs.org itself returned HTTP 403 through the
  container proxy, so the advisory pages were not read in this run.

## Evidence

This is a CI-only change: the workflow file plus a Deno test. There is no UI.

```mermaid
flowchart LR
    A[checkout] --> B["setup-node 26.15.1"]
    B --> C{"node --version = v26.15.1?"}
    C -- no --> F[job fails]
    C -- yes --> D[npm install markdownlint-cli2] --> E[markdownlint-cli2]
```

- `.github/workflows/markdown-lint.yml:29` sets `node-version: "26.15.1"`.
- `.github/workflows/markdown-lint.yml:33` runs the assertion step.
- `test/NodeRuntimePins.ts::workflows pin patched Node and assert the runtime`
  failed on the unfixed workflow with
  `setup-node step 1: node-version "lts/*" is not an exact release`. It passes
  on the head.

## Acceptance Criteria

<!-- vibe-spec-review inputs="diff+issue-body" -->

- **met** — Every Node selection named above is an exact release at or above its
  line's patched floor. — evidence: `.github/workflows/markdown-lint.yml:29`,
  `test/NodeRuntimePins.ts::workflows pin patched Node and assert the runtime` —
  reviewer: met
- **met** — The job fails if the effective Node differs from the pin, before any
  input is processed. — evidence: `.github/workflows/markdown-lint.yml:33`,
  `test/NodeRuntimePins.ts::markdown-lint asserts Node before installing anything`
  — reviewer: met
- **partial** — CI on the PR passes, with no check weakened or removed. —
  evidence: the diff removes and weakens no check; `./quality.sh` passed on the
  head — reviewer: partial — reason: CI not yet verified — remaining:
  merge-verification-only
- **unrequested** — the new `test/NodeRuntimePins.ts` validator, which applies
  the pin and assertion rule to every workflow — reviewer: unrequested — reason:
  the workflow standard says a change to a workflow's behaviour extends the
  repository's workflow validator. It locks in criteria 1 and 2.

## Standards Review

<!-- vibe-standards-review inputs="diff+CODING-STANDARDS.md" -->

- **violation** — a gate over text must catch evasions, but the assertion-step
  check accepted a step that could not fail the job (`if: false`,
  `continue-on-error: true`, `exit 0` before the assertion) — evidence:
  `test/NodeRuntimePins.ts:79` — reason: fixed in this diff (be997c0). The step
  is now refused unless it is unconditional and runs only the assertion, and a
  negative test covers each variant.
- **violation** — an existing helper was re-implemented instead of called (a
  local `workflowFiles()`) — evidence: `test/NodeRuntimePins.ts:8` — reason:
  fixed in this diff (be997c0). The test now imports `loadWorkflowDocs` from
  `test/ActionPins.ts`.
- **clean** — The pin is exact and the assertion matches it and runs before
  `npm install`. No action SHA, permission or `persist-credentials` setting
  changed. There is no secret use, new trigger or forbidden path. Australian
  English is used (cspell is clean). Review-enforced rules checked: no dummy or
  "how" tests, refusal tests assert the rule they name, no named-but-absent
  tests, and no docs statement became false. The repository has no
  `CODING-STANDARDS.md`, so the reviewer used `CONTRIBUTING.md` and the fleet
  standard.

## Test Plan

- Added `test/NodeRuntimePins.ts`:
  - **Live scan of every workflow.** A positive control requires at least one
    `setup-node` step, so the scan cannot pass with nothing to check.
  - **Live check of `markdown-lint.yml`.** The assertion runs before
    `npm install`, and the `setup-node` SHA is unchanged.
  - **Accepted fixtures:**
    - a valid single-line or multi-line assertion;
    - newer patched releases, and the floors of the 24 and 22 lines.
  - **Refused fixtures.** Each asserts exactly one problem, with the rule's
    message:
    - `lts/*`, `26.x`, `"26"`, the number 26 and `v26.15.1`;
    - versions below the floor on lines 26, 24 and 22;
    - Node 20;
    - `node-version-file`;
    - a missing, wrong-version, commented-out, `|| true` or misplaced assertion;
    - an assertion step with `if`, `continue-on-error`, `shell`, `exit 0`, or an
      `if false; then … fi` wrapper.
- No existing test was edited.
- Red run: on the unfixed workflow,
  `deno test --allow-read
  test/NodeRuntimePins.ts < /dev/null` gave 12 passed,
  2 failed (the two live tests).
- `./quality.sh < /dev/null` on head be997c0: `ok | 247 passed | 0 failed`.
- cspell with `.github/workflows/cspell.json` on `test/NodeRuntimePins.ts` found
  0 issues.

## Not done

- CI on the PR has not been observed. It runs after the push.
- The cited nodejs.org advisory pages could not be read (HTTP 403 from the
  container proxy). The patched floors come from the issue. The 26.15.1 release
  was confirmed through GitHub.
- No other risk remains.
