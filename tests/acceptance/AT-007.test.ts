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
  const root = mkdtempSync(join(tmpdir(), "ralphd-at007-"));
  roots.push(root);

  const projectDir = join(root, "project");
  const presetDir = join(root, "test-preset");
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
          { id: "setup", type: "script", command: "echo setup" },
          { id: "execute", type: "agent", prompt: "return PASS" },
        ],
        routes: [
          { from: "setup", field: "exit_code", equals: 0, goto: "execute" },
          { from: "execute", field: "status", equals: "PASS", goto: "complete" },
        ],
      },
      null,
      2,
    ),
  );

  writeFileSync(
    join(binDir, "opencode"),
    "#!/usr/bin/env bash\nset -euo pipefail\nif [[ \"$1\" == \"session\" && \"$2\" == \"create\" ]]; then\n  printf '{\"session_id\":\"sid-at007\"}\\n'\n  exit 0\nfi\nif [[ \"$1\" == \"prompt\" ]]; then\n  cat <<'EOF'\n```json\n{\"status\":\"PASS\",\"reason\":\"ok\"}\n```\nEOF\n  exit 0\nfi\nexit 1\n",
  );
  chmodSync(join(binDir, "opencode"), 0o755);

  return { projectDir, presetDir, binDir };
}

test("AT-007: merges project pipeline override with preset pipeline", async () => {
  const { projectDir, presetDir, binDir } = setupWorkspace();
  const runner = join(process.cwd(), "ralphd.sh");

  const firstRun = Bun.spawnSync([runner, "--project-dir", projectDir, "--plan", "plan.md", "--preset", presetDir, "--plain"], {
    cwd: process.cwd(),
    env: { ...process.env, PATH: `${binDir}:${process.env.PATH ?? ""}` },
    stdout: "pipe",
    stderr: "pipe",
  });
  expect(firstRun.exitCode).toBe(0);

  const stateRoot = join(projectDir, ".ralphd");
  const planDir = readdirSync(stateRoot)[0];
  if (!planDir) {
    throw new Error("plan state directory not found");
  }

  const overrideDir = join(stateRoot, planDir, "overrides");
  mkdirSync(overrideDir, { recursive: true });
  writeFileSync(
    join(overrideDir, "pipeline.json"),
    JSON.stringify(
      {
        steps: [{ id: "extra", type: "script", command: "echo extra" }],
        routes: [
          { from: "execute", field: "status", equals: "PASS", goto: "extra" },
          { from: "extra", field: "exit_code", equals: 0, goto: "complete" },
        ],
      },
      null,
      2,
    ),
  );

  const secondRun = Bun.spawnSync([runner, "--project-dir", projectDir, "--plan", "plan.md", "--preset", presetDir, "--plain"], {
    cwd: process.cwd(),
    env: { ...process.env, PATH: `${binDir}:${process.env.PATH ?? ""}` },
    stdout: "pipe",
    stderr: "pipe",
  });
  expect(secondRun.exitCode).toBe(0);

  const runsPath = join(stateRoot, planDir, "state", "slices", "S1", "runs.json");
  const runs = (await Bun.file(runsPath).json()) as Array<{ stepId: string }>;
  expect(runs.map((run) => run.stepId)).toEqual(["setup", "execute", "setup", "execute", "extra"]);
});
