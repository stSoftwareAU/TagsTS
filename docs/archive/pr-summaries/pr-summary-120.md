## Summary

Bound the GitHub Release `release` job and JSR `publish` job to the existing
`production` Environment so its Develop-only deployment policy governs them.

Closes #120.

- [x] Verify trigger and OIDC compatibility.
- [x] Bind both jobs and add YAML validation and contributor documentation.
- [x] Run targeted checks, actionlint and the full quality gate.

## Spec

### Intent and Rationale

- Both workflows already publish from Develop pushes. Adding their job-level
  Environment bindings applies the existing deployment policy without a trigger
  migration.

### Essential Design Decisions

- Preserve release `contents: write` and publish `contents: read` plus
  `id-token: write`. The workflow edits add only `environment: production`;
  action pins, timeouts, checkout settings, version-derived tags, SBOM
  generation and attachment, and `deno publish` stay intact.
- Keep OIDC authentication without storing a JSR token. The inspected registry
  implementation accepts an environment-based subject without a trust-policy
  change; no operational prerequisite or follow-up is required.
- Validate parsed YAML, including scalar and mapped Environment names. Reuse
  `tools/BranchFilter.ts` to check the allowed and refused branch examples.

### Undiscoverable Facts

- Intent revalidation: clear — reviewed Develop@9690b11d24f3 — since
  2026-12-21T06:30:12Z (issue opened) — 0 overlapping, 0 cited by an owner, 0
  delivered by this issue
- Classification: **actionable**. The supplied revalidation lists no conflicting
  commits; there is no tracked `INTENT.md` at the inspected base tip.
- OIDC compatibility was checked against JSR source at commit
  `4d2553c2cb13ec230553b2f3cf6df53cc3a8a7b1`, rather than by publishing a
  package.
- The existing Environment's Develop-only policy and absence of reviewers or a
  wait timer are supplied rollout facts. Production observations belong solely
  in stSoftwareAU/VibeCoder#6003.

## Evidence

This is a workflow change with no visual application surface.

GitHub documents that a job Environment changes the default subject to include
`environment:ENVIRONMENT-NAME` in its
[OIDC reference](https://docs.github.com/en/actions/reference/security/oidc#filtering-for-a-specific-environment).
JSR's pinned
[GitHub adapter](https://github.com/jsr-io/jsr/blob/4d2553c2cb13ec230553b2f3cf6df53cc3a8a7b1/api/src/external/github.rs)
decodes `repository_id`, `actor_id` and `aud` in `GitHubClaims` and uses them in
`build_iam_info`. Its
[OIDC verifier](https://github.com/jsr-io/jsr/blob/4d2553c2cb13ec230553b2f3cf6df53cc3a8a7b1/api/src/external/oidc.rs)
does not configure a subject restriction. Its
[publish authorisation](https://github.com/jsr-io/jsr/blob/4d2553c2cb13ec230553b2f3cf6df53cc3a8a7b1/api/src/iam.rs)
checks audience permissions, the linked repository ID, and scope membership when
configured. The Environment binding preserves those inputs and checks.

```mermaid
flowchart LR
    push[Push to Develop] --> release[release job]
    push --> publish[publish job]
    release --> releaseGate[production Environment policy]
    publish --> publishGate[production Environment policy]
    releaseGate --> sbom[Generate SBOM]
    sbom --> asset[Version tag and GitHub Release with SBOM]
    publishGate --> oidc[GitHub OIDC]
    oidc --> jsr[deno publish to JSR]
```

Issue provenance checked in this run:

- #120: Bind deployment jobs to the default-branch-only production Environment.
- stSoftwareAU/VibeCoder#6003: Verify and apply default-branch-only deployment
  Environments after #5860.

## Test Plan

- Added `test/DeploymentWorkflows.ts`: nine tests covering both real jobs,
  scalar/mapped bindings, comments and multiline YAML, missing/misplaced/wrong
  bindings, broadened/tag/additional/missing triggers, and unreadable input.
  Develop is accepted; `develop`, `Develop-extra`, `feature/fix` and
  `milestone/release` are refused. Exact job permission scopes are asserted.
- TDD: before workflow edits, the two real-job checks failed with
  `release must bind the production Environment at job level` and
  `publish must bind the production Environment at job level`; seven fixture
  checks passed. After the edits, all nine passed.
- Corpus: the validator targets the two named workflows. On base
  `9690b11d24f322a6390360da8cd4d541de5e9fdb`, both missing bindings were
  detected (two true positives, zero false positives/negatives). At head both
  pass (zero false positives/negatives). Markdown archives and test source are
  not inputs to this YAML validator.
- Existing tests and assertions were retained. `test/PublishWorkflow.ts`
  protects pinned tooling and `deno publish`; `test/ReleaseSbom.ts` protects
  generation, attachment and missing-asset failure. `test/BranchFilter.ts` and
  `test/ContributingDocs.ts` also ran.
- `deno test --allow-read test/DeploymentWorkflows.ts test/PublishWorkflow.ts
  test/ReleaseSbom.ts test/BranchFilter.ts test/ContributingDocs.ts`:
  **passed, 30 tests**.
- `deno check` on those five test files: **passed**.
- `deno lint test/DeploymentWorkflows.ts` and
  `deno fmt --check test/DeploymentWorkflows.ts`: **passed**.
- `actionlint -color`: **passed** across the repository's workflows.
- `timeout 180 ./quality.sh < /dev/null`: **passed, 218 tests**. Targeted checks
  also used bounded foreground commands and `/dev/null` stdin.
- Security check: no credentials read or staged, no permission expansion, and no
  new external calls or dependencies in the implementation. Workflow paths are
  within the permitted `.github/` staging allowlist.

## Deno regression avoided

Used the existing Deno YAML parser, branch matcher and test runner.

## Merge verification

The version workflow bumped the package from `1.0.41` to `1.0.42`. On
`a4a4bd7c126c`, 11 hosted checks passed and only spelling failed. Both flagged
passages now explain that OIDC requires no stored JSR token. Local CSpell,
Markdown lint and Deno formatting checks passed. Hosted verification of the
revised wording is pending.

## Not performed and remaining risk

No production publish, deployment-policy mutation or post-deployment observation
was performed. Hosted deployment behaviour was not exercised locally; production
observations remain solely in stSoftwareAU/VibeCoder#6003. Graft lookup returned
no matches and its freshness check reported `NO GRAPH`; repository reads
supplied the implementation context. Other skipped implementation checks: none.
