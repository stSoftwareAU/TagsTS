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

/** The job object whose check-run name (see `jobCheckNames`) is `name`. */
export function findJob(doc: unknown, name: string): Any {
  const jobs = (doc as Any)?.jobs ?? {};
  for (const [id, job] of Object.entries(jobs as Record<string, Any>)) {
    if ((typeof job?.name === "string" ? job.name : id) === name) return job;
  }
  return undefined;
}

/** The one job `if:` the checker understands: skip draft pull requests. */
export const DRAFT_SKIP_IF =
  "github.event_name != 'pull_request' || !github.event.pull_request.draft";

/** True when the job's `if:` is exactly `DRAFT_SKIP_IF`. */
export function skipsDrafts(job: unknown): boolean {
  const cond = (job as Any)?.if;
  return typeof cond === "string" && cond.trim() === DRAFT_SKIP_IF;
}

/**
 * True when nothing in the job itself can skip it or rename its check run:
 * no `needs`, no `if:` other than `DRAFT_SKIP_IF`, no `strategy.matrix` and no
 * reusable-workflow `uses`. A skipped required job reports as passing, so any
 * other condition fails closed.
 */
export function jobAlwaysReports(job: unknown): boolean {
  if (job === null || typeof job !== "object") return false;
  const j = job as Any;
  if ("needs" in j || "uses" in j || j.strategy?.matrix !== undefined) {
    return false;
  }
  return !("if" in j) || skipsDrafts(j);
}

// Activity types GitHub uses when `pull_request.types` is omitted.
const DEFAULT_PR_TYPES = ["opened", "synchronize", "reopened"];

/**
 * Conservative stand-in for GitHub's trigger semantics; fails closed.
 * Returns true only when the trigger runs for every ordinary pull request head
 * into `base`, so a required check behind it cannot stay pending forever:
 * - `pull_request` counts with no filter, or with `branches` listing a literal
 *   `base`, `*` or `**` and no `!` pattern. `paths`, `paths-ignore` and
 *   `branches-ignore` fail closed. A `types` list must include `opened`,
 *   `synchronize` and `reopened`, plus `ready_for_review` when `job` skips
 *   drafts (the string/array/null forms use only the default types, so they
 *   fail closed for such a job).
 * - `push` counts with no filter, or with `branches-ignore` listing only
 *   `base`. `branches`, `paths` and `paths-ignore` fail closed, as do `tags`
 *   and `tags-ignore` without `branches-ignore` (a tags-only push never runs
 *   for branch pushes).
 * - An event value that is neither null nor an object fails closed.
 * - When `job` is given it must pass `jobAlwaysReports`.
 */
export function reportsOnPullRequestsInto(
  doc: unknown,
  base: string,
  job?: unknown,
): boolean {
  // SIMPLE-ON-PURPOSE: accepts only literal branch filters and rejects other globs; upgrade when a required workflow needs a glob filter.
  if (job !== undefined && !jobAlwaysReports(job)) return false;
  const drafts = skipsDrafts(job);
  const on = (doc as Any)?.on;
  const events: string[] = typeof on === "string"
    ? [on]
    : Array.isArray(on)
    ? on
    : [];
  if (events.length > 0) {
    return events.includes("push") ||
      (events.includes("pull_request") && !drafts);
  }
  if (on === null || typeof on !== "object") return false;
  return ("pull_request" in on &&
    pullRequestCovers(on.pull_request, base, drafts)) ||
    ("push" in on && pushCovers(on.push, base));
}

function pullRequestCovers(pr: Any, base: string, drafts: boolean): boolean {
  if (pr === null) return !drafts;
  if (typeof pr !== "object" || Array.isArray(pr)) return false;
  if ("paths" in pr || "paths-ignore" in pr || "branches-ignore" in pr) {
    return false;
  }
  const needed = drafts
    ? [...DEFAULT_PR_TYPES, "ready_for_review"]
    : DEFAULT_PR_TYPES;
  if ("types" in pr) {
    const types = pr.types;
    if (!Array.isArray(types) || !needed.every((t) => types.includes(t))) {
      return false;
    }
  } else if (drafts) {
    return false;
  }
  if (!("branches" in pr)) return true;
  const branches = pr.branches;
  return Array.isArray(branches) &&
    !branches.some((b: unknown) =>
      typeof b !== "string" || b.startsWith("!")
    ) &&
    branches.some((b: unknown) => b === base || b === "*" || b === "**");
}

function pushCovers(push: Any, base: string): boolean {
  if (push === null) return true;
  if (typeof push !== "object" || Array.isArray(push)) return false;
  if ("branches" in push || "paths" in push || "paths-ignore" in push) {
    return false;
  }
  const ignore = push["branches-ignore"];
  if (ignore === undefined || ignore === null) {
    return !("tags" in push || "tags-ignore" in push);
  }
  return Array.isArray(ignore) && ignore.every((b: unknown) => b === base);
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
      {
        on: { pull_request: { types: ["opened", "synchronize", "reopened"] } },
      },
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
      {
        on: { pull_request: { types: ["opened", "synchronize", "reopened"] } },
      },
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

Deno.test("reportsOnPullRequestsInto fails closed on pull_request types", () => {
  const types = (t: unknown) => ({ on: { pull_request: { types: t } } });
  const all = ["opened", "synchronize", "reopened"];
  assert(reportsOnPullRequestsInto(types(all), "Develop"));
  assert(!reportsOnPullRequestsInto(types(["closed"]), "Develop"));
  assert(!reportsOnPullRequestsInto(types(["opened"]), "Develop"));
  assert(!reportsOnPullRequestsInto(types(["opened", "reopened"]), "Develop"));
  assert(!reportsOnPullRequestsInto(types("opened"), "Develop"));
  assert(
    reportsOnPullRequestsInto(types([...all, "ready_for_review"]), "Develop"),
  );
});

Deno.test("reportsOnPullRequestsInto needs ready_for_review for a draft-skipping job", () => {
  const job = {
    if:
      "github.event_name != 'pull_request' || !github.event.pull_request.draft",
  };
  const all = ["opened", "synchronize", "reopened"];
  const doc = (t: string[]) => ({ on: { pull_request: { types: t } } });
  assert(skipsDrafts(job));
  assert(!skipsDrafts({ if: "always()" }));
  assert(!skipsDrafts({}));
  assert(!skipsDrafts({ if: "!github.event.pull_request['draft']" }));
  assert(
    reportsOnPullRequestsInto(
      doc([...all, "ready_for_review"]),
      "Develop",
      job,
    ),
  );
  assert(!reportsOnPullRequestsInto(doc(all), "Develop", job));
  assert(reportsOnPullRequestsInto(doc(all), "Develop", {}));
  assert(
    !reportsOnPullRequestsInto({ on: { pull_request: null } }, "Develop", job),
  );
  assert(!reportsOnPullRequestsInto({ on: "pull_request" }, "Develop", job));
  assert(!reportsOnPullRequestsInto({ on: ["pull_request"] }, "Develop", job));
  assert(
    !reportsOnPullRequestsInto(
      { on: { pull_request: { branches: ["Develop"] } } },
      "Develop",
      job,
    ),
  );
  // A push trigger has no drafts, so draft skipping does not matter there.
  assert(reportsOnPullRequestsInto({ on: "push" }, "Develop", job));
  assert(
    reportsOnPullRequestsInto(
      { on: { push: { "branches-ignore": ["Develop"] } } },
      "Develop",
      job,
    ),
  );
});

Deno.test("reportsOnPullRequestsInto fails closed on jobs that can be skipped", () => {
  const pr = { on: { pull_request: null } };
  const push = { on: "push" };
  assert(jobAlwaysReports({}));
  assert(jobAlwaysReports({ if: DRAFT_SKIP_IF }));
  assert(reportsOnPullRequestsInto(push, "Develop", {}));
  assert(reportsOnPullRequestsInto(push, "Develop", { if: DRAFT_SKIP_IF }));
  assert(
    !reportsOnPullRequestsInto(push, "Develop", {
      if: "github.event_name == 'pull_request'",
    }),
  );
  assert(!reportsOnPullRequestsInto(pr, "Develop", { if: false }));
  assert(
    !reportsOnPullRequestsInto(
      {
        on: { pull_request: { types: ["opened", "synchronize", "reopened"] } },
      },
      "Develop",
      { if: "!github.event.pull_request['draft']" },
    ),
  );
  assert(!reportsOnPullRequestsInto(pr, "Develop", { needs: ["x"] }));
  assert(!reportsOnPullRequestsInto(pr, "Develop", { needs: "x" }));
  assert(
    !reportsOnPullRequestsInto(pr, "Develop", {
      strategy: { matrix: { os: ["a"] } },
    }),
  );
  assert(
    reportsOnPullRequestsInto(pr, "Develop", {
      strategy: { "fail-fast": false },
    }),
  );
  assert(
    !reportsOnPullRequestsInto(pr, "Develop", {
      uses: "./.github/workflows/x.yml",
    }),
  );
  assert(!reportsOnPullRequestsInto(pr, "Develop", null));
});

Deno.test("reportsOnPullRequestsInto fails closed on malformed event values", () => {
  assert(reportsOnPullRequestsInto({ on: { push: null } }, "Develop"));
  assert(!reportsOnPullRequestsInto({ on: { push: "x" } }, "Develop"));
  assert(!reportsOnPullRequestsInto({ on: { push: ["Develop"] } }, "Develop"));
  assert(reportsOnPullRequestsInto({ on: { pull_request: {} } }, "Develop"));
  assert(!reportsOnPullRequestsInto({ on: { pull_request: true } }, "Develop"));
  assert(!reportsOnPullRequestsInto({ on: { pull_request: [] } }, "Develop"));
});

Deno.test("reportsOnPullRequestsInto fails closed on negated branch patterns", () => {
  const on = (branches: unknown) => ({ on: { pull_request: { branches } } });
  assert(reportsOnPullRequestsInto(on(["**", "milestone/*"]), "Develop"));
  assert(!reportsOnPullRequestsInto(on(["**", "!Develop"]), "Develop"));
  assert(!reportsOnPullRequestsInto(on(["Develop", "!Dev*"]), "Develop"));
  assert(!reportsOnPullRequestsInto(on(["Develop", 5]), "Develop"));
  assert(!reportsOnPullRequestsInto(on("Develop"), "Develop"));
});

Deno.test("reportsOnPullRequestsInto fails closed on tag-only push triggers", () => {
  const push = (p: unknown) => ({ on: { push: p } });
  assert(!reportsOnPullRequestsInto(push({ tags: ["v*"] }), "Develop"));
  assert(
    !reportsOnPullRequestsInto(push({ "tags-ignore": ["v*"] }), "Develop"),
  );
  assert(
    reportsOnPullRequestsInto(
      push({ tags: ["v*"], "branches-ignore": ["Develop"] }),
      "Develop",
    ),
  );
  assert(
    reportsOnPullRequestsInto(
      push({ "tags-ignore": ["v*"], "branches-ignore": ["Develop"] }),
      "Develop",
    ),
  );
  assert(
    !reportsOnPullRequestsInto(
      push({ tags: ["v*"], branches: ["Develop"] }),
      "Develop",
    ),
  );
});

Deno.test("findJob returns the job behind a check-run name", () => {
  const doc = {
    jobs: { semgrep: { name: "Semgrep SAST scan", if: "x" }, quality: {} },
  };
  assertEquals(findJob(doc, "Semgrep SAST scan"), {
    name: "Semgrep SAST scan",
    if: "x",
  });
  assertEquals(findJob(doc, "quality"), {});
  assertEquals(findJob(doc, "semgrep"), undefined);
  assertEquals(findJob({}, "quality"), undefined);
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
    const job = findJob(matches[0].doc, context);
    if (!reportsOnPullRequestsInto(matches[0].doc, "Develop", job)) {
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
