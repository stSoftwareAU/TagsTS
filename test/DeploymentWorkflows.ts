// Checks the release and JSR jobs against the production deployment contract.
import { assertEquals, assertThrows } from "@std/assert";
import { parse, stringify } from "@std/yaml";
import { matchesBranchFilter } from "../tools/BranchFilter.ts";

const TARGETS = [
  { path: ".github/workflows/github-release.yml", job: "release" },
  { path: ".github/workflows/publish.yml", job: "publish" },
];

function assertProductionDeployment(text: string, jobName: string): void {
  // deno-lint-ignore no-explicit-any
  const doc = parse(text) as any;
  assertEquals(
    doc?.on,
    { push: { branches: ["Develop"] } },
    "deployment must run on Develop pushes only",
  );
  const environment = doc?.jobs?.[jobName]?.environment;
  assertEquals(
    typeof environment === "string" ? environment : environment?.name,
    "production",
    `${jobName} must bind the production Environment at job level`,
  );
}

for (const { path, job } of TARGETS) {
  Deno.test(`${job} binds production and runs on Develop pushes only`, async () => {
    const text = await Deno.readTextFile(path);
    assertProductionDeployment(text, job);
    // deno-lint-ignore no-explicit-any
    const doc = parse(text) as any;
    for (
      const branch of [
        "Develop",
        "develop",
        "Develop-extra",
        "feature/fix",
        "milestone/release",
      ]
    ) {
      assertEquals(
        matchesBranchFilter(branch, doc.on.push.branches),
        branch === "Develop",
        `${path}: branch ${branch}`,
      );
    }
    assertEquals(
      doc.jobs[job].permissions,
      job === "publish"
        ? { contents: "read", "id-token": "write" }
        : { contents: "write" },
    );
  });

  Deno.test(`${job} validation accepts scalar and mapped production bindings`, () => {
    for (
      const environment of [
        '"production"',
        "\n      name: production\n      url: https://example.com",
      ]
    ) {
      assertProductionDeployment(
        `
on:
  push:
    branches: [Develop]
jobs:
  ${job}:
    # Comments and wrapped YAML must preserve the binding.
    # Step-level content must not be mistaken for job configuration.
    environment: ${environment}
    steps:
      - name: Example
        run: |
          echo production
`,
        job,
      );
    }
  });

  Deno.test(`${job} validation refuses absent, misplaced and different environments`, () => {
    const doc = {
      on: { push: { branches: ["Develop"] } },
      env: { environment: "production" },
      jobs: {
        [job]: {
          environment: "production" as unknown,
          steps: [{ run: "echo production", environment: "production" }],
        },
        other: { environment: "production" },
      },
    };
    assertProductionDeployment(stringify(doc), job);
    for (
      const environment of [null, {}, "staging", "production-copy", {
        name: "staging",
      }]
    ) {
      doc.jobs[job].environment = environment;
      assertThrows(
        () => assertProductionDeployment(stringify(doc), job),
        Error,
        `${job} must bind the production Environment at job level`,
      );
    }
    delete (doc.jobs[job] as { environment?: unknown }).environment;
    assertThrows(
      () => assertProductionDeployment(stringify(doc), job),
      Error,
      `${job} must bind the production Environment at job level`,
    );
  });

  Deno.test(`${job} validation refuses broadened, tag and missing triggers`, () => {
    const valid = { push: { branches: ["Develop"] } };
    const doc = {
      on: valid as unknown,
      jobs: { [job]: { environment: "production" } },
    };
    assertProductionDeployment(stringify(doc), job);
    for (
      const trigger of [
        null,
        "push",
        { push: {} },
        { push: { branches: ["*"] } },
        { push: { branches: ["Develop", "feature/*"] } },
        { push: { branches: ["develop"] } },
        { push: { tags: ["v*"] } },
        { push: { branches: ["Develop"], tags: ["v*"] } },
        { ...valid, pull_request: {} },
        { ...valid, workflow_dispatch: {} },
      ]
    ) {
      doc.on = trigger;
      assertThrows(
        () => assertProductionDeployment(stringify(doc), job),
        Error,
        "deployment must run on Develop pushes only",
      );
    }
  });
}

Deno.test("deployment validation fails closed on unreadable or missing YAML", () => {
  assertThrows(() => assertProductionDeployment("on: [", "publish"), Error);
  for (const text of ["", "null", "{}", "# environment: production"]) {
    assertThrows(
      () => assertProductionDeployment(text, "publish"),
      Error,
      "deployment must run on Develop pushes only",
    );
  }
});
