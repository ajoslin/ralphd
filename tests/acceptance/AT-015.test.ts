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

test("AT-015: retains the same session id across sequential steps", async () => {
  const root = mkdtempSync(join(tmpdir(), "ralphd-at015-"));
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
          { id: "step1", type: "agent", prompt: "first" },
          { id: "step2", type: "agent", prompt: "second" },
        ],
        routes: [
          { from: "step1", field: "status", equals: "NEXT", goto: "step2" },
          { from: "step2", field: "status", equals: "PASS", goto: "complete" },
        ],
      },
      null,
      2,
    ),
  );

  writeFileSync(
    join(binDir, "opencode"),
    "#!/usr/bin/env bash\nset -euo pipefail\nif [[ \"$1\" == \"session\" && \"$2\" == \"create\" ]]; then\n  printf '{\"session_id\":\"sid-continuity\"}\\n'\n  exit 0\nfi\nif [[ \"$1\" == \"prompt\" ]]; then\n  if [[ \"$*\" == *\"first\"* ]]; then\n    printf '{\"status\":\"NEXT\"}\\n'\n  else\n    printf '{\"status\":\"PASS\"}\\n'\n  fi\n  exit 0\nfi\nprintf '{\"ok\":true}'\n",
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
  const runs = (await Bun.file(runsJsonPath).json()) as Array<{ stepId: string; session_id?: string; sessionId?: string }>;

  expect(runs.map((entry) => entry.stepId)).toEqual(["step1", "step2"]);
  expect(runs[0]?.session_id).toBe("sid-continuity");
  expect(runs[1]?.session_id).toBe("sid-continuity");
  expect(runs[0]?.sessionId).toBe("sid-continuity");
  expect(runs[1]?.sessionId).toBe("sid-continuity");
});
