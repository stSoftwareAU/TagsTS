// Verifies the committed `Develop-2` branch ruleset requires every CI gate and
// that each required check is a real job that reports on pull requests into
// `Develop`. Tracked in issue #89.
import { assert, assertEquals, assertThrows } from "@std/assert";
import { parse } from "@std/yaml";

export const RULESET_FILE = ".github/rulesets/Develop-2.json";
export const GITHUB_ACTIONS_APP_ID = 15368;

const WORKFLOW_DIR = ".github/workflows";

type RequiredCheck = { context: string; integration_id?: number };

// deno-lint-ignore no-explicit-any
type Any = any;

/** The `required_status_checks` entries of the ruleset; throws if absent. */
export function requiredContexts(ruleset: unknown): RequiredCheck[] {
  const rules = (ruleset as Any)?.rules;
  if (!Array.isArray(rules)) {
    throw new Error("ruleset has no rules array");
  }
  const rule = rules.find((r: Any) => r?.type === "required_status_checks");
  if (!rule) {
    throw new Error("ruleset has no required_status_checks rule");
  }
  const checks = rule.parameters?.required_status_checks;
  if (!Array.isArray(checks)) {
    throw new Error(
      "required_status_checks rule has no parameters.required_status_checks array",
    );
  }
  return checks;
}

/** Check-run names GitHub reports for each job: `name` if a string, else id. */
export function jobCheckNames(doc: unknown): string[] {
  const jobs = (doc as Any)?.jobs ?? {};
  return Object.entries(jobs as Record<string, Any>).map(([id, job]) =>
    typeof job?.name === "string" ? job.name : id
  );
}

/**
 * Conservative stand-in for GitHub's trigger semantics; fails closed.
 * A `pull_request` or `push` trigger with a `paths` or `paths-ignore` filter
 * does not count, as it does not fire for every pull request and a required
 * check behind it could stay pending forever. `branches-ignore` on
 * `pull_request` also fails closed.
 */
export function reportsOnPullRequestsInto(
  doc: unknown,
  base: string,
): boolean {
  // SIMPLE-ON-PURPOSE: accepts only literal branch filters and rejects other globs; upgrade when a required workflow needs a glob filter.
  const on = (doc as Any)?.on;
  if (typeof on === "string") return on === "pull_request" || on === "push";
  if (Array.isArray(on)) {
    return on.includes("pull_request") || on.includes("push");
  }
  if (on === null || typeof on !== "object") return false;

  if ("pull_request" in on) {
    const pr = on.pull_request;
    const filtered = pr !== null && typeof pr === "object" &&
      ("paths" in pr || "paths-ignore" in pr || "branches-ignore" in pr);
    if (!filtered) {
      if (pr === null || typeof pr !== "object" || !("branches" in pr)) {
        return true;
      }
      const branches = pr.branches;
      if (
        Array.isArray(branches) &&
        branches.some((b: unknown) => b === base || b === "*" || b === "**")
      ) {
        return true;
      }
    }
  }
  if ("push" in on) {
    const push = on.push;
    if (push === null || typeof push !== "object") return true;
    if (!("branches" in push) && !("paths" in push || "paths-ignore" in push)) {
      const ignore = push["branches-ignore"];
      if (ignore === undefined || ignore === null) return true;
      if (Array.isArray(ignore) && ignore.every((b: unknown) => b === base)) {
        return true;
      }
    }
  }
  return false;
}

Deno.test("requiredContexts throws when the rule is missing", () => {
  assertThrows(
    () => requiredContexts({ rules: [{ type: "required_linear_history" }] }),
    Error,
    "no required_status_checks rule",
  );
  assertThrows(() => requiredContexts({}), Error, "no rules array");
  assertThrows(
    () =>
      requiredContexts({
        rules: [{ type: "required_status_checks", parameters: {} }],
      }),
    Error,
    "parameters.required_status_checks",
  );
});

Deno.test("requiredContexts returns the contexts of a valid ruleset", () => {
  const checks = [{ context: "quality", integration_id: 15368 }];
  const ruleset = {
    rules: [
      { type: "required_linear_history" },
      {
        type: "required_status_checks",
        parameters: { required_status_checks: checks },
      },
    ],
  };
  assertEquals(requiredContexts(ruleset), checks);
});

Deno.test("jobCheckNames prefers name over id and falls back to id", () => {
  const doc = parse(`
jobs:
  semgrep:
    name: Semgrep SAST scan
  quality:
    steps: []
  numeric:
    name: 5
`);
  assertEquals(jobCheckNames(doc), ["Semgrep SAST scan", "quality", "numeric"]);
  assertEquals(jobCheckNames({}), []);
});

Deno.test("reportsOnPullRequestsInto handles string and array triggers", () => {
  assert(reportsOnPullRequestsInto({ on: "pull_request" }, "Develop"));
  assert(reportsOnPullRequestsInto({ on: "push" }, "Develop"));
  assert(!reportsOnPullRequestsInto({ on: "workflow_dispatch" }, "Develop"));
  assert(
    reportsOnPullRequestsInto(
      { on: ["workflow_dispatch", "pull_request"] },
      "Develop",
    ),
  );
  assert(!reportsOnPullRequestsInto({ on: ["workflow_dispatch"] }, "Develop"));
});

Deno.test("reportsOnPullRequestsInto handles pull_request filters", () => {
  const on = (branches: unknown) => ({ on: { pull_request: { branches } } });
  assert(reportsOnPullRequestsInto({ on: { pull_request: null } }, "Develop"));
  assert(
    reportsOnPullRequestsInto(
      { on: { pull_request: { types: ["opened"] } } },
      "Develop",
    ),
  );
  assert(
    !reportsOnPullRequestsInto(
      { on: { pull_request: { "branches-ignore": ["Develop"] } } },
      "Develop",
    ),
  );
  assert(
    reportsOnPullRequestsInto(on(["Develop", "milestone/*"]), "Develop"),
  );
  assert(!reportsOnPullRequestsInto(on(["main"]), "Develop"));
  assert(reportsOnPullRequestsInto(on(["**"]), "Develop"));
  assert(reportsOnPullRequestsInto(on(["*"]), "Develop"));
  assert(
    !reportsOnPullRequestsInto({ on: { workflow_dispatch: null } }, "Develop"),
  );
});

Deno.test("reportsOnPullRequestsInto handles push filters", () => {
  const push = (p: unknown) => ({ on: { push: p } });
  assert(reportsOnPullRequestsInto(push(null), "Develop"));
  assert(reportsOnPullRequestsInto(push({}), "Develop"));
  assert(
    reportsOnPullRequestsInto(
      push({ "branches-ignore": ["Develop"] }),
      "Develop",
    ),
  );
  assert(
    !reportsOnPullRequestsInto(push({ "branches-ignore": ["**"] }), "Develop"),
  );
  assert(
    !reportsOnPullRequestsInto(push({ branches: ["Develop"] }), "Develop"),
  );
  assert(
    reportsOnPullRequestsInto(
      { on: { push: { branches: ["Develop"] }, pull_request: null } },
      "Develop",
    ),
  );
});

Deno.test("reportsOnPullRequestsInto fails closed on path filters", () => {
  assert(
    !reportsOnPullRequestsInto(
      { on: { pull_request: { paths: ["src/**"] } } },
      "Develop",
    ),
  );
  assert(
    !reportsOnPullRequestsInto(
      { on: { pull_request: { "paths-ignore": ["docs/**"] } } },
      "Develop",
    ),
  );
  assert(
    reportsOnPullRequestsInto(
      { on: { pull_request: { types: ["opened"] } } },
      "Develop",
    ),
  );
  assert(
    !reportsOnPullRequestsInto(
      {
        on: {
          push: {
            "branches-ignore": ["Develop"],
            "paths-ignore": ["docs/**"],
          },
        },
      },
      "Develop",
    ),
  );
  assert(
    reportsOnPullRequestsInto(
      { on: { push: { "branches-ignore": ["Develop"] } } },
      "Develop",
    ),
  );
});

async function readRuleset(): Promise<Any> {
  return JSON.parse(await Deno.readTextFile(RULESET_FILE));
}

Deno.test("ruleset requires every CI gate", async () => {
  const contexts = requiredContexts(await readRuleset());
  assertEquals(
    contexts.map((c) => c.context).sort(),
    [
      "Semgrep SAST scan",
      "actionlint",
      "dependency-review",
      "gitleaks",
      "markdownlint",
      "quality",
      "shellcheck",
      "spellcheck",
    ].sort(),
  );
  for (const c of contexts) {
    assertEquals(
      c.integration_id,
      GITHUB_ACTIONS_APP_ID,
      `${c.context} must be pinned to the GitHub Actions app`,
    );
  }
});

Deno.test("ruleset keeps Develop protection", async () => {
  const ruleset = await readRuleset();
  assertEquals(ruleset.target, "branch");
  assertEquals(ruleset.enforcement, "active");
  assertEquals(ruleset.conditions?.ref_name?.include, ["refs/heads/Develop"]);
  const rule = ruleset.rules.find((r: Any) =>
    r.type === "required_status_checks"
  );
  assertEquals(rule?.parameters?.strict_required_status_checks_policy, true);
  const types = ruleset.rules.map((r: Any) => r.type);
  assert(types.includes("required_linear_history"));
  assert(types.includes("pull_request"));
});

Deno.test("every required check is a job that reports on pull requests into Develop", async () => {
  const contexts = requiredContexts(await readRuleset()).map((c) => c.context);
  const docs: { file: string; doc: unknown }[] = [];
  for await (const entry of Deno.readDir(WORKFLOW_DIR)) {
    if (entry.isFile && /\.ya?ml$/.test(entry.name)) {
      const file = `${WORKFLOW_DIR}/${entry.name}`;
      docs.push({ file, doc: parse(await Deno.readTextFile(file)) });
    }
  }
  docs.sort((a, b) => a.file.localeCompare(b.file));

  let jobsScanned = 0;
  for (const { doc } of docs) jobsScanned += jobCheckNames(doc).length;
  assert(jobsScanned > 0, "no jobs found; the scan is vacuous");

  const offenders: string[] = [];
  for (const context of contexts) {
    const matches = docs.filter(({ doc }) =>
      jobCheckNames(doc).includes(context)
    );
    if (matches.length !== 1) {
      offenders.push(
        `${context}: expected exactly one workflow job, found ${matches.length}`,
      );
      continue;
    }
    if (!reportsOnPullRequestsInto(matches[0].doc, "Develop")) {
      offenders.push(
        `${context}: ${
          matches[0].file
        } does not report on pull requests into Develop`,
      );
    }
  }
  assertEquals(
    offenders,
    [],
    "every required check must be a job that runs on pull requests into Develop",
  );
});
