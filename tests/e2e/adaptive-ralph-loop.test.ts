import { afterEach, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

async function waitFor<T>(fn: () => T | null, timeoutMs = 12000): Promise<T> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const value = fn();
    if (value !== null) {
      return value;
    }
    await Bun.sleep(50);
  }
  throw new Error("timed out waiting for condition");
}

async function waitForDashboardStep(baseUrl: string, stepId: string, timeoutMs = 12000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const response = await fetch(`${baseUrl}/api/dashboard-state`).catch(() => null);
    if (response?.ok) {
      const state = (await response.json()) as { steps?: Array<{ id?: string }> };
      const ids = (state.steps ?? []).map((step) => String(step.id ?? ""));
      if (ids.includes(stepId)) {
        return;
      }
    }
    await Bun.sleep(75);
  }
  throw new Error(`timed out waiting for dashboard step ${stepId}`);
}

function setupWorkspace() {
  const root = mkdtempSync(join(tmpdir(), "ralphd-e2e-adaptive-"));
  roots.push(root);

  const projectDir = join(root, "project");
  const presetDir = join(root, "adaptive-ralph-loop");
  const binDir = join(root, "bin");
  const repairFlag = join(root, "repair-applied.flag");

  mkdirSync(projectDir, { recursive: true });
  mkdirSync(join(projectDir, "src"), { recursive: true });
  mkdirSync(join(projectDir, "tests"), { recursive: true });
  mkdirSync(presetDir, { recursive: true });
  mkdirSync(binDir, { recursive: true });

  writeFileSync(join(projectDir, "plan.md"), "# adaptive loop e2e\n");
  writeFileSync(
    join(projectDir, "tests", "slice1.test.ts"),
    'import { expect, test } from "bun:test";\nimport { value } from "../src/generated";\ntest("adaptive value converges", () => { expect(value).toBe("stable"); });\n',
  );

  writeFileSync(
    join(presetDir, "pipeline.json"),
    readFileSync(join(process.cwd(), "presets", "adaptive-ralph-loop", "pipeline.json"), "utf8"),
  );

  writeFileSync(
    join(binDir, "opencode"),
    `#!/usr/bin/env bash
set -euo pipefail
flag_file="${repairFlag}"
project_dir="${projectDir}"
if [[ "$1" == "session" && "$2" == "create" ]]; then
  printf '{"session_id":"sid-e2e-adaptive"}\n'
  exit 0
fi
if [[ "$1" == "prompt" ]]; then
  prompt="\${*: -1}"
  if [[ "$prompt" == *"EXECUTE"* ]]; then
    if [[ -f "$flag_file" ]]; then
      printf 'export const value = "stable";\n' > "$project_dir/src/generated.ts"
    else
      printf 'export const value = "unstable";\n' > "$project_dir/src/generated.ts"
    fi
    printf '{"status":"PASS","reason":"execute"}\n'
    exit 0
  fi
  if [[ "$prompt" == *"LLM_VALIDATE"* ]]; then
    if [[ -f "$flag_file" ]]; then
      printf '{"status":"PASS","reason":"fixed"}\n'
    else
      printf '{"status":"FAIL","reason":"needs repair"}\n'
    fi
    exit 0
  fi
  if [[ "$prompt" == *"DET_VALIDATE"* ]]; then
    printf '{"status":"PASS","reason":"deterministic pass"}\n'
    exit 0
  fi
  if [[ "$prompt" == *"CODE_REVIEW"* ]]; then
    printf '{"status":"PASS","reason":"review pass"}\n'
    exit 0
  fi
  if [[ "$prompt" == *"COUNTEREXAMPLE"* ]]; then
    printf '{"status":"PASS","reason":"none"}\n'
    exit 0
  fi
  if [[ "$prompt" == *"REPAIR"* ]]; then
    touch "$flag_file"
    printf '{"status":"RETRY","reason":"retry"}\n'
    exit 0
  fi
  if [[ "$prompt" == *"ADAPT"* ]]; then
    printf '{"status":"PASS","reason":"adapt"}\n'
    exit 0
  fi
fi
printf '{"status":"FAIL","reason":"unexpected"}\n'
`,
  );
  chmodSync(join(binDir, "opencode"), 0o755);

  const init = Bun.spawnSync({ cmd: ["git", "init"], cwd: projectDir, stdout: "pipe", stderr: "pipe" });
  expect(init.exitCode).toBe(0);
  expect(Bun.spawnSync({ cmd: ["git", "config", "user.name", "ralphd-e2e"], cwd: projectDir, stdout: "pipe", stderr: "pipe" }).exitCode).toBe(0);
  expect(Bun.spawnSync({ cmd: ["git", "config", "user.email", "ralphd-e2e@example.com"], cwd: projectDir, stdout: "pipe", stderr: "pipe" }).exitCode).toBe(0);
  expect(Bun.spawnSync({ cmd: ["git", "add", "-A"], cwd: projectDir, stdout: "pipe", stderr: "pipe" }).exitCode).toBe(0);
  expect(Bun.spawnSync({ cmd: ["git", "commit", "-m", "init"], cwd: projectDir, stdout: "pipe", stderr: "pipe" }).exitCode).toBe(0);

  return { projectDir, presetDir, binDir };
}

test("adaptive ralph loop e2e remains stable through one repair cycle", async () => {
  const { projectDir, presetDir, binDir } = setupWorkspace();
  const runner = join(process.cwd(), "ralphd.sh");

  const child = Bun.spawn({
    cmd: [runner, "--project-dir", projectDir, "--plan", "plan.md", "--preset", presetDir],
    cwd: process.cwd(),
    env: { ...process.env, PATH: `${binDir}:${process.env.PATH ?? ""}`, RALPHD_FORCE_UI: "1" },
    stdout: "pipe",
    stderr: "pipe",
    stdin: "pipe",
  });

  const eventsPath = await waitFor<string>(() => {
    const stateRoot = join(projectDir, ".ralphd");
    try {
      const matches = Array.from(new Bun.Glob("*/state/events.log").scanSync({ cwd: stateRoot }));
      return matches.length > 0 ? join(stateRoot, matches[0] as string) : null;
    } catch {
      return null;
    }
  });

  const dashboardUrl = await waitFor<string>(() => {
    const text = readFileSync(eventsPath, "utf8");
    const match = text.match(/dashboard hosted at (http:\/\/127\.0\.0\.1:\d+\/dashboard)/);
    return match?.[1] ?? null;
  });

  const dashboardBaseUrl = dashboardUrl.replace(/\/dashboard$/, "");
  await waitForDashboardStep(dashboardBaseUrl, "execute");

  const exitCode = await child.exited;
  expect(exitCode).toBe(0);

  const stateRoot = join(projectDir, ".ralphd");
  const planDir = readdirSync(stateRoot)[0];
  if (!planDir) {
    throw new Error("plan state directory not found");
  }

  const runJsonPath = join(stateRoot, planDir, "state", "run.json");
  const runsJsonPath = join(stateRoot, planDir, "state", "slices", "S1", "runs.json");
  const runJson = (await Bun.file(runJsonPath).json()) as { status: string };
  const runs = (await Bun.file(runsJsonPath).json()) as Array<{ stepId: string }>;
  const stepIds = runs.map((entry) => entry.stepId);

  expect(runJson.status).toBe("completed");
  expect(stepIds.filter((id) => id === "llm_validate").length).toBeGreaterThanOrEqual(2);
  expect(stepIds.includes("repair")).toBe(true);

  const events = readFileSync(eventsPath, "utf8");
  expect(events).toContain("pipeline step started: execute");
  expect(events).toContain("pipeline step finished: counterexample -> complete");

  const testRun = Bun.spawnSync({ cmd: ["bun", "test", "./tests/slice1.test.ts"], cwd: projectDir, stdout: "pipe", stderr: "pipe" });
  expect(testRun.exitCode).toBe(0);
});
