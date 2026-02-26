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

test("AT-034: executes all seven adaptive loop steps and routes through repair loop on failed validation", async () => {
  const root = mkdtempSync(join(tmpdir(), "ralphd-at034-"));
  roots.push(root);

  const projectDir = join(root, "project");
  const presetDir = join(root, "adaptive-ralph-loop");
  const binDir = join(root, "bin");
  const adaptedFlag = join(root, "adapted.flag");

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
flag_file="${adaptedFlag}"
if [[ "$1" == "session" && "$2" == "create" ]]; then
  printf '{"session_id":"sid-at034"}\n'
  exit 0
fi
if [[ "$1" == "prompt" ]]; then
  prompt="\${*: -1}"
  if [[ "$prompt" == *"EXECUTE"* ]]; then
    printf '{"status":"PASS","reason":"implemented"}\n'
    exit 0
  fi
  if [[ "$prompt" == *"LLM_VALIDATE"* ]]; then
    if [[ -f "$flag_file" ]]; then
      printf '{"status":"PASS","reason":"fixed"}\n'
    else
      printf '{"status":"FAIL","reason":"same-loop"}\n'
    fi
    exit 0
  fi
  if [[ "$prompt" == *"DET_VALIDATE"* ]]; then
    printf '{"status":"PASS","reason":"tests-pass"}\n'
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
    printf '{"status":"RETRY","reason":"try-again"}\n'
    exit 0
  fi
  if [[ "$prompt" == *"ADAPT"* ]]; then
    touch "$flag_file"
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

  const runJsonPath = join(stateRoot, planDir, "state", "run.json");
  const runsJsonPath = join(stateRoot, planDir, "state", "slices", "S1", "runs.json");
  const runJson = (await Bun.file(runJsonPath).json()) as { status: string };
  const runs = (await Bun.file(runsJsonPath).json()) as Array<{ stepId: string }>;
  const stepIds = runs.map((entry) => entry.stepId);

  expect(runJson.status).toBe("completed");
  expect(stepIds.filter((id) => id === "llm_validate").length).toBeGreaterThanOrEqual(3);
  expect(stepIds.includes("repair")).toBe(true);
  expect(stepIds.includes("adapt")).toBe(true);
  expect(stepIds.includes("execute")).toBe(true);
  expect(stepIds.includes("deterministic_validate")).toBe(true);
  expect(stepIds.includes("code_review")).toBe(true);
  expect(stepIds.includes("counterexample")).toBe(true);
});
