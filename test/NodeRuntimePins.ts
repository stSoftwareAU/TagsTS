// Every `actions/setup-node` step in `.github/workflows/` must pin an exact
// Node release at or above its line's patched floor, and the next step must
// assert the runtime before anything is installed (Issue #122).
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { parse } from "@std/yaml";

// See https://nodejs.org/en/blog/vulnerability/december-2026-json-parse-vulnerability
// and https://nodejs.org/en/blog/vulnerability/december-2026-security-releases.
export const PATCHED_NODE_FLOORS: Readonly<Record<number, string>> = {
  26: "26.15.1",
  24: "24.24.0",
  22: "22.24.0",
};

const EXACT_VERSION = /^(\d+)\.(\d+)\.(\d+)$/;

function parseVersion(text: string): [number, number, number] | null {
  const match = EXACT_VERSION.exec(text);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function isBelow(a: number[], b: number[]): boolean {
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] < b[i];
  }
  return false;
}

export function nodeRuntimeProblems(
  steps: Array<Record<string, unknown>>,
): string[] {
  const problems: string[] = [];
  steps.forEach((step, i) => {
    const uses = step.uses;
    if (typeof uses !== "string" || !uses.startsWith("actions/setup-node@")) {
      return;
    }
    const prefix = `setup-node step ${i}:`;
    const withBlock = (step.with ?? {}) as Record<string, unknown>;
    if (withBlock["node-version-file"]) {
      problems.push(
        `${prefix} node-version-file cannot be verified; pin node-version`,
      );
      return;
    }
    const nodeVersion = withBlock["node-version"];
    const parsed = typeof nodeVersion === "string"
      ? parseVersion(nodeVersion)
      : null;
    if (typeof nodeVersion !== "string" || parsed === null) {
      problems.push(
        `${prefix} node-version ${
          JSON.stringify(nodeVersion)
        } is not an exact release`,
      );
      return;
    }
    const floorText = PATCHED_NODE_FLOORS[parsed[0]];
    if (floorText === undefined) {
      problems.push(`${prefix} Node ${parsed[0]} is not a supported line`);
      return;
    }
    const floor = parseVersion(floorText)!;
    if (isBelow(parsed, floor)) {
      problems.push(
        `${prefix} ${nodeVersion} is below the patched floor ${floorText}`,
      );
    }
    const expected = `test "$(node --version)" = "v${nodeVersion}"`;
    const next = steps[i + 1];
    const run = next?.run;
    const asserted = typeof run === "string" &&
      run.split(/\r?\n/).some((line) => line.trim() === expected);
    if (!asserted) {
      problems.push(`${prefix} the next step must run ${expected}`);
    }
  });
  return problems;
}

async function workflowFiles(): Promise<string[]> {
  const dir = ".github/workflows";
  const files: string[] = [];
  for await (const entry of Deno.readDir(dir)) {
    if (
      entry.isFile &&
      (entry.name.endsWith(".yml") || entry.name.endsWith(".yaml"))
    ) {
      files.push(`${dir}/${entry.name}`);
    }
  }
  return files.sort();
}

type Step = Record<string, unknown>;

function jobsOf(doc: unknown): Array<[string, Step[]]> {
  const jobs = ((doc as Record<string, unknown>)?.jobs ?? {}) as Record<
    string,
    { steps?: Step[] }
  >;
  return Object.entries(jobs).map(([name, job]) => [name, job.steps ?? []]);
}

Deno.test("workflows pin patched Node and assert the runtime", async () => {
  const all: string[] = [];
  let setupNodeSteps = 0;
  for (const file of await workflowFiles()) {
    const doc = parse(await Deno.readTextFile(file));
    for (const [jobName, steps] of jobsOf(doc)) {
      for (const step of steps) {
        if (
          typeof step.uses === "string" &&
          step.uses.startsWith("actions/setup-node@")
        ) setupNodeSteps++;
      }
      for (const problem of nodeRuntimeProblems(steps)) {
        all.push(`${file} [${jobName}]: ${problem}`);
      }
    }
  }
  assertEquals(all, []);
  assert(setupNodeSteps >= 1, "expected at least one setup-node step");
});

Deno.test("markdown-lint asserts Node before installing anything", async () => {
  const doc = parse(
    await Deno.readTextFile(".github/workflows/markdown-lint.yml"),
  );
  const steps = jobsOf(doc).find(([name]) => name === "markdownlint")![1];
  const setupIndex = steps.findIndex((s) =>
    typeof s.uses === "string" && s.uses.startsWith("actions/setup-node@")
  );
  assert(setupIndex >= 0);
  assertEquals(
    steps[setupIndex].uses,
    "actions/setup-node@a0853c24544627f65ddf259abe73b1d18a591444",
  );
  const assertIndex = steps.findIndex((s) =>
    typeof s.run === "string" && s.run.includes("node --version")
  );
  const installIndex = steps.findIndex((s) =>
    typeof s.run === "string" && s.run.includes("npm install")
  );
  assert(assertIndex >= 0, "assertion step missing");
  assert(installIndex >= 0, "install step missing");
  assert(assertIndex < installIndex, "assertion must precede npm install");
});

function validSteps(version = "26.15.1"): Step[] {
  return [
    {
      uses: "actions/setup-node@a0853c24544627f65ddf259abe73b1d18a591444",
      with: { "node-version": version },
    },
    {
      name: "Assert pinned Node runtime",
      run: `test "$(node --version)" = "v${version}"`,
    },
    { run: "npm install -g markdownlint-cli2@0.23.3" },
  ];
}

function withVersion(version: unknown): Step[] {
  const steps = validSteps();
  steps[0] = { ...steps[0], with: { "node-version": version } };
  return steps;
}

function expectOne(steps: Step[], text: string) {
  const problems = nodeRuntimeProblems(steps);
  assertEquals(problems.length, 1, JSON.stringify(problems));
  assertStringIncludes(problems[0], text);
}

Deno.test("valid pinned steps have no problems", () => {
  assertEquals(nodeRuntimeProblems(validSteps()), []);
});

Deno.test("multi-line assertion run is accepted", () => {
  const steps = validSteps();
  steps[1] = {
    run: 'set -euo pipefail\ntest "$(node --version)" = "v26.15.1"\n',
  };
  assertEquals(nodeRuntimeProblems(steps), []);
});

Deno.test("newer patched releases on every line are accepted", () => {
  for (const version of ["26.16.0", "24.24.0", "22.24.0"]) {
    assertEquals(nodeRuntimeProblems(validSteps(version)), [], version);
  }
});

Deno.test("non-exact node-version values are rejected", () => {
  for (const version of ["lts/*", "26.x", "26", 26, "v26.15.1"]) {
    expectOne(withVersion(version), "is not an exact release");
  }
});

Deno.test("versions below the patched floor are rejected", () => {
  expectOne(validSteps("26.15.0"), "below the patched floor 26.15.1");
  expectOne(validSteps("24.23.9"), "below the patched floor 24.24.0");
});

Deno.test("unsupported Node lines are rejected", () => {
  expectOne(validSteps("20.19.0"), "is not a supported line");
});

Deno.test("node-version-file is rejected", () => {
  const steps = validSteps();
  steps[0] = { ...steps[0], with: { "node-version-file": ".nvmrc" } };
  expectOne(steps, "cannot be verified");
});

Deno.test("missing assertion step is rejected", () => {
  const steps = validSteps();
  steps.splice(1, 1);
  expectOne(steps, "next step must run");
});

Deno.test("assertion with the wrong version is rejected", () => {
  const steps = validSteps();
  steps[1] = { run: 'test "$(node --version)" = "v26.15.0"' };
  expectOne(steps, "next step must run");
});

Deno.test("commented-out assertion is rejected", () => {
  const steps = validSteps();
  steps[1] = { run: '# test "$(node --version)" = "v26.15.1"' };
  expectOne(steps, "next step must run");
});

Deno.test("assertion masked with || true is rejected", () => {
  const steps = validSteps();
  steps[1] = { run: 'test "$(node --version)" = "v26.15.1" || true' };
  expectOne(steps, "next step must run");
});

Deno.test("assertion placed after the install step is rejected", () => {
  const [setup, assertion, install] = validSteps();
  expectOne([setup, install, assertion], "next step must run");
});
