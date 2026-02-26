import { afterEach, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function setupWorkspace() {
  const root = mkdtempSync(join(tmpdir(), "ralphd-at001-"));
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
        steps: [
          { id: "setup", type: "script", command: "echo setup" },
          { id: "execute", type: "agent", prompt: "Return PASS JSON" },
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
    "#!/usr/bin/env bash\nset -euo pipefail\nif [[ \"$1\" == \"session\" && \"$2\" == \"create\" ]]; then\n  printf '{\"session_id\":\"sid-at001\"}\\n'\n  exit 0\nfi\nif [[ \"$1\" == \"prompt\" ]]; then\n  cat <<'EOF'\n```json\n{\"status\":\"PASS\",\"reason\":\"ok\"}\n```\nEOF\n  exit 0\nfi\nexit 1\n",
  );
  chmodSync(join(binDir, "opencode"), 0o755);

  return { root, projectDir, presetDir, binDir };
}

test("AT-001: runs a 2-step pipeline end-to-end", async () => {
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

  const stateDir = join(projectDir, ".ralphd");
  const planState = (await Array.fromAsync(new Bun.Glob("*/*/run.json").scan({ cwd: stateDir })))[0];
  expect(planState).toBeDefined();

  if (!planState) {
    throw new Error("run.json not found in state directory");
  }

  const runJsonPath = join(stateDir, planState);
  const runsJsonPath = join(runJsonPath.replace(/run\.json$/, "slices/S1/runs.json"));

  const runJson = await Bun.file(runJsonPath).json();
  const runsJson = (await Bun.file(runsJsonPath).json()) as Array<{ stepId: string }>;

  expect(runJson.status).toBe("completed");
  expect(runsJson.map((item) => item.stepId)).toEqual(["setup", "execute"]);
});
