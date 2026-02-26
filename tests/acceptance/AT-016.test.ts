import { afterEach, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function setupWorkspace() {
  const root = mkdtempSync(join(tmpdir(), "ralphd-at016-"));
  roots.push(root);

  const projectDir = join(root, "project");
  const presetDir = join(root, "preset");
  const binDir = join(root, "bin");

  mkdirSync(projectDir, { recursive: true });
  mkdirSync(presetDir, { recursive: true });
  mkdirSync(binDir, { recursive: true });

  writeFileSync(join(projectDir, "plan.md"), "# minimal plan\n");
  writeFileSync(
    join(presetDir, "pipeline.json"),
    JSON.stringify(
      {
        steps: [{ id: "setup", type: "script", command: "echo setup" }],
        routes: [{ from: "setup", field: "exit_code", equals: 0, goto: "complete" }],
      },
      null,
      2,
    ),
  );

  writeFileSync(
    join(binDir, "opencode"),
    "#!/usr/bin/env bash\nset -euo pipefail\nif [[ \"$1\" == \"session\" && \"$2\" == \"create\" ]]; then\n  printf '{\"session_id\":\"sid-at016\"}\\n'\n  exit 0\nfi\nif [[ \"$1\" == \"prompt\" ]]; then\n  printf '{\"status\":\"PASS\",\"reason\":\"ok\"}\\n'\n  exit 0\nfi\nexit 0\n",
  );
  chmodSync(join(binDir, "opencode"), 0o755);

  return { projectDir, presetDir, binDir };
}

test("AT-016: writes run and slice state atomically", async () => {
  const { projectDir, presetDir, binDir } = setupWorkspace();
  const runner = join(process.cwd(), "ralphd.sh");

  const run = Bun.spawnSync(
    [runner, "--project-dir", projectDir, "--plan", "plan.md", "--preset", presetDir, "--plain"],
    {
      cwd: process.cwd(),
      env: { ...process.env, PATH: `${binDir}:${process.env.PATH ?? ""}` },
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  expect(run.exitCode).toBe(0);

  const stateRoot = join(projectDir, ".ralphd");
  const planDir = readdirSync(stateRoot)[0];
  if (!planDir) {
    throw new Error("plan state directory not found");
  }

  const runJsonPath = join(stateRoot, planDir, "state", "run.json");
  const runsJsonPath = join(stateRoot, planDir, "state", "slices", "S1", "runs.json");
  const latestOutputPath = join(stateRoot, planDir, "state", "slices", "S1", "latest-output.json");

  const runJson = await Bun.file(runJsonPath).json();
  const runsJson = await Bun.file(runsJsonPath).json();
  const latestJson = await Bun.file(latestOutputPath).json();

  expect(runJson.status).toBe("completed");
  expect(Array.isArray(runsJson)).toBe(true);
  expect((runsJson as unknown[]).length).toBe(1);
  expect(typeof latestJson).toBe("object");
});
