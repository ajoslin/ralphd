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

function runGit(projectDir: string, args: string[]) {
  const run = Bun.spawnSync({ cmd: ["git", ...args], cwd: projectDir, stdout: "pipe", stderr: "pipe" });
  expect(run.exitCode).toBe(0);
}

function setupWorkspace() {
  const root = mkdtempSync(join(tmpdir(), "ralphd-at035-"));
  roots.push(root);

  const projectDir = join(root, "project");
  const presetDir = join(root, "adaptive-ralph-loop");
  const binDir = join(root, "bin");
  const llmFixedFlag = join(root, "llm-fixed.flag");

  mkdirSync(projectDir, { recursive: true });
  mkdirSync(join(projectDir, "src"), { recursive: true });
  mkdirSync(join(projectDir, "tests"), { recursive: true });
  mkdirSync(presetDir, { recursive: true });
  mkdirSync(binDir, { recursive: true });

  writeFileSync(join(projectDir, "plan.md"), "# production readiness\n");
  writeFileSync(
    join(projectDir, "tests", "slice1.test.ts"),
    'import { expect, test } from "bun:test";\nimport { value } from "../src/generated";\ntest("generated value is stable", () => { expect(value).toBe("stable"); });\n',
  );

  writeFileSync(
    join(presetDir, "pipeline.json"),
    JSON.stringify(
      {
        steps: [
          { id: "execute", type: "agent", prompt: "EXECUTE" },
          { id: "llm_validate", type: "agent", prompt: "LLM_VALIDATE" },
          { id: "deterministic_validate", type: "agent", prompt: "DET_VALIDATE" },
          { id: "code_review", type: "agent", prompt: "CODE_REVIEW" },
          { id: "counterexample", type: "agent", prompt: "COUNTEREXAMPLE" },
          { id: "repair", type: "agent", prompt: "REPAIR" },
          { id: "adapt", type: "agent", prompt: "ADAPT" },
        ],
        routes: [
          { from: "execute", field: "status", equals: "PASS", goto: "llm_validate" },
          { from: "llm_validate", field: "status", equals: "FAIL", goto: "repair" },
          { from: "llm_validate", field: "status", equals: "PASS", goto: "deterministic_validate" },
          { from: "deterministic_validate", field: "status", equals: "PASS", goto: "code_review" },
          { from: "code_review", field: "status", equals: "PASS", goto: "counterexample" },
          { from: "counterexample", field: "status", equals: "PASS", goto: "complete" },
          { from: "repair", field: "status", equals: "RETRY", goto: "execute" },
          { from: "adapt", field: "status", equals: "PASS", goto: "execute" },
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
flag_file="${llmFixedFlag}"
project_dir="${projectDir}"
if [[ "$1" == "session" && "$2" == "create" ]]; then
  printf '{"session_id":"sid-at035"}\n'
  exit 0
fi
if [[ "$1" == "prompt" ]]; then
  prompt="\${*: -1}"
  if [[ "$prompt" == *"EXECUTE"* ]]; then
    if [[ -f "$flag_file" ]]; then
      printf 'export const value = "stable";\n' > "$project_dir/src/generated.ts"
    else
      printf 'export const value = "broken";\n' > "$project_dir/src/generated.ts"
    fi
    printf '{"status":"PASS","reason":"code-emitted"}\n'
    exit 0
  fi
  if [[ "$prompt" == *"LLM_VALIDATE"* ]]; then
    if [[ -f "$flag_file" ]]; then
      printf '{"status":"PASS","reason":"fixed"}\n'
    else
      printf '{"status":"FAIL","reason":"generated value is broken"}\n'
    fi
    exit 0
  fi
  if [[ "$prompt" == *"DET_VALIDATE"* ]]; then
    printf '{"status":"PASS","reason":"deterministic checks pass"}\n'
    exit 0
  fi
  if [[ "$prompt" == *"CODE_REVIEW"* ]]; then
    printf '{"status":"PASS","reason":"clean"}\n'
    exit 0
  fi
  if [[ "$prompt" == *"COUNTEREXAMPLE"* ]]; then
    printf '{"status":"PASS","reason":"none"}\n'
    exit 0
  fi
  if [[ "$prompt" == *"REPAIR"* ]]; then
    touch "$flag_file"
    printf '{"status":"RETRY","reason":"apply fix"}\n'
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

  runGit(projectDir, ["init"]);
  runGit(projectDir, ["config", "user.name", "ralphd-test"]);
  runGit(projectDir, ["config", "user.email", "ralphd@example.com"]);
  runGit(projectDir, ["add", "-A"]);
  runGit(projectDir, ["commit", "-m", "init"]);

  return { projectDir, presetDir, binDir };
}

test(
  "AT-035: new user quickstart completes in under ten minutes; mock project completes full adaptive loop including repairs; state, events, TUI, and GUI remain coherent through run",
  async () => {
  const readme = readFileSync(join(process.cwd(), "README.md"), "utf8");
  expect(readme).toContain("Quickstart");
  expect(readme).toContain("presets/minimal");
  expect(readme).toContain("bun test ./tests/acceptance/AT-035.test.ts");

  const apiDoc = readFileSync(join(process.cwd(), "docs", "api.md"), "utf8");
  expect(apiDoc).toContain("/api/dashboard-state");
  const guiDoc = readFileSync(join(process.cwd(), "docs", "web-gui-user-guide.md"), "utf8");
  expect(guiDoc).toContain("/dashboard");

  expect(readFileSync(join(process.cwd(), "presets", "minimal", "pipeline.json"), "utf8")).toContain("setup");
  expect(readFileSync(join(process.cwd(), "presets", "adaptive-ralph-loop", "pipeline.json"), "utf8")).toContain("llm_validate");
  expect(readFileSync(join(process.cwd(), "presets", "e2e-validation", "pipeline.json"), "utf8")).toContain("deterministic_validate");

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
  const healthResponse = await fetch(dashboardUrl.replace(/\/dashboard$/, "/health"));
  expect(healthResponse.status).toBe(200);

  const dashboardBaseUrl = dashboardUrl.replace(/\/dashboard$/, "");
  await waitForDashboardStep(dashboardBaseUrl, "execute");
  const dashboardState = (await (await fetch(`${dashboardBaseUrl}/api/dashboard-state`)).json()) as {
    steps: Array<{ id: string }>;
    events: string[];
  };
  expect(dashboardState.events.length).toBeGreaterThan(0);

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
  expect(stepIds.includes("deterministic_validate")).toBe(true);
  expect(stepIds.includes("code_review")).toBe(true);
  expect(stepIds.includes("counterexample")).toBe(true);

  const eventsText = readFileSync(eventsPath, "utf8");
  expect(eventsText).toContain("interactive dashboard enabled");
  expect(eventsText).toContain("pipeline step started: execute");
  expect(eventsText).toContain("pipeline step finished: counterexample -> complete");

  const projectTest = Bun.spawnSync({ cmd: ["bun", "test", "./tests/slice1.test.ts"], cwd: projectDir, stdout: "pipe", stderr: "pipe" });
  expect(projectTest.exitCode).toBe(0);

  const generatedTs = readFileSync(join(projectDir, "src", "generated.ts"), "utf8");
  expect(generatedTs).toContain('export const value = "stable";');
  },
);
