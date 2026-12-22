// Verifies the read-only `pr-quality` workflow that gives the Develop-2 ruleset
// a test gate which reports on every pull request, forks included. The
// privileged auto-fix job in quality.yml only runs on `push`. Tracked in
// issue #89.
import { assert, assertEquals } from "@std/assert";
import { parse } from "@std/yaml";
import { DRAFT_SKIP_IF, reportsOnPullRequestsInto } from "./RequiredChecks.ts";

const WORKFLOW_PATH = ".github/workflows/pr-quality.yml";

// deno-lint-ignore no-explicit-any
type Any = any;

async function readWorkflow(): Promise<Any> {
  return parse(await Deno.readTextFile(WORKFLOW_PATH));
}

function steps(doc: Any): Array<Record<string, Any>> {
  return doc.jobs["pr-quality"].steps;
}

Deno.test("pr-quality workflow runs on pull requests with the repository's draft skip", async () => {
  const doc = await readWorkflow();
  const job = doc.jobs["pr-quality"];
  assert(job, "jobs.pr-quality must be defined");
  assertEquals(job.if, DRAFT_SKIP_IF);
  assertEquals(
    doc.on.pull_request.types,
    ["opened", "synchronize", "reopened", "ready_for_review"],
  );
  assert(!("push" in doc.on), "pr-quality must not depend on a push trigger");
  assert(reportsOnPullRequestsInto(doc, "Develop", job));
  assert(Number.isInteger(job["timeout-minutes"]));
});

Deno.test("pr-quality workflow is read-only and holds no secret", async () => {
  const doc = await readWorkflow();
  assertEquals(doc.permissions, { contents: "read" });
  assertEquals(doc.jobs["pr-quality"].permissions, { contents: "read" });
  const text = await Deno.readTextFile(WORKFLOW_PATH);
  assert(!/secrets\./.test(text), "pr-quality must not reference a secret");
  const checkouts = steps(doc).filter((s) =>
    String(s.uses ?? "").startsWith("actions/checkout@")
  );
  assertEquals(checkouts.length, 1);
  assertEquals(checkouts[0].with?.["persist-credentials"], false);
  assert(!("token" in (checkouts[0].with ?? {})), "no checkout token");
  const scripts = steps(doc).map((s) => String(s.run ?? "")).join("\n");
  assert(!/\bgit\s+(commit|push)\b/.test(scripts), "must never commit or push");
  assert(!/\bdeno\s+outdated\b/.test(scripts), "must not adopt new versions");
});

Deno.test("pr-quality workflow pins every action to a commit SHA", async () => {
  for (const step of steps(await readWorkflow())) {
    if (typeof step.uses === "string") {
      assert(
        /@[0-9a-f]{40}$/.test(step.uses),
        `${step.uses} must be pinned to a full commit SHA`,
      );
    }
  }
});

Deno.test("pr-quality workflow checks format, lint, types and tests least-privilege", async () => {
  const scripts = steps(await readWorkflow()).map((s) => String(s.run ?? ""))
    .join("\n");
  assert(/\bdeno fmt --check\b/.test(scripts));
  assert(/\bdeno lint\b(?! --fix)/.test(scripts) && !/--fix/.test(scripts));
  assert(/\bdeno check\b/.test(scripts));
  const testLines = scripts.split("\n").filter((l) => /\bdeno test\b/.test(l));
  assertEquals(testLines.length, 1);
  assert(
    !/(-A\b|--allow-all|--allow-(net|run|env|ffi|import))/.test(
      testLines[0],
    ),
  );
  assert(testLines[0].includes('--allow-write="$RUNNER_TEMP"'));
});
