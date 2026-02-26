import { afterEach, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

test("AT-033: detects repeated error signatures and triggers adapt", async () => {
  const root = mkdtempSync(join(tmpdir(), "ralphd-at033-"));
  roots.push(root);

  const projectDir = join(root, "project");
  const presetDir = join(root, "preset");
  const binDir = join(root, "bin");

  mkdirSync(projectDir, { recursive: true });
  mkdirSync(presetDir, { recursive: true });
  mkdirSync(binDir, { recursive: true });

  writeFileSync(join(projectDir, "plan.md"), "# plan\n");
  writeFileSync(
    join(presetDir, "pipeline.json"),
    JSON.stringify(
      {
        steps: [
          { id: "execute", type: "agent", prompt: "EXECUTE" },
          { id: "repair", type: "agent", prompt: "REPAIR" },
          { id: "adapt", type: "agent", prompt: "ADAPT" },
        ],
        routes: [
          { from: "execute", field: "status", equals: "FAIL", goto: "repair" },
          { from: "repair", field: "status", equals: "RETRY", goto: "execute" },
          { from: "adapt", field: "status", equals: "PASS", goto: "complete" },
        ],
      },
      null,
      2,
    ),
  );

  writeFileSync(
    join(binDir, "opencode"),
    `#!/usr/bin/env bash
set -euo pipefail
if [[ "$1" == "session" && "$2" == "create" ]]; then
  printf '{"session_id":"sid-at033"}\n'
  exit 0
fi
if [[ "$1" == "prompt" ]]; then
  prompt="\${*: -1}"
  if [[ "$prompt" == *"EXECUTE"* ]]; then
    printf '{"status":"FAIL","reason":"same-error"}\n'
    exit 0
  fi
  if [[ "$prompt" == *"REPAIR"* ]]; then
    printf '{"status":"RETRY","reason":"retry"}\n'
    exit 0
  fi
  if [[ "$prompt" == *"ADAPT"* ]]; then
    printf '{"status":"PASS","reason":"adapted"}\n'
    exit 0
  fi
fi
printf '{"status":"FAIL","reason":"unexpected"}\n'
`,
  );
  chmodSync(join(binDir, "opencode"), 0o755);

  const runner = join(process.cwd(), "ralphd.sh");
  const run = Bun.spawnSync([runner, "--project-dir", projectDir, "--plan", "plan.md", "--preset", presetDir, "--plain"], {
    cwd: process.cwd(),
    env: { ...process.env, PATH: `${binDir}:${process.env.PATH ?? ""}` },
    stdout: "pipe",
    stderr: "pipe",
  });

  expect(run.exitCode).toBe(0);

  const stateRoot = join(projectDir, ".ralphd");
  const planDir = readdirSync(stateRoot)[0];
  if (!planDir) {
    throw new Error("plan state directory not found");
  }

  const runsJsonPath = join(stateRoot, planDir, "state", "slices", "S1", "runs.json");
  const runs = (await Bun.file(runsJsonPath).json()) as Array<{ stepId: string; route: string }>;
  const stepIds = runs.map((runEntry) => runEntry.stepId);

  expect(stepIds.filter((id) => id === "execute").length).toBe(3);
  expect(stepIds.includes("adapt")).toBe(true);

  const executeRoutes = runs.filter((runEntry) => runEntry.stepId === "execute").map((runEntry) => runEntry.route);
  expect(executeRoutes[2]).toBe("adapt");
});
