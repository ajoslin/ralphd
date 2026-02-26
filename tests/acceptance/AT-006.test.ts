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
  const root = mkdtempSync(join(tmpdir(), "ralphd-at006-"));
  roots.push(root);

  const projectDir = join(root, "project");
  const presetDir = join(root, "test-preset");
  const promptDir = join(presetDir, "prompts");
  const binDir = join(root, "bin");

  mkdirSync(projectDir, { recursive: true });
  mkdirSync(promptDir, { recursive: true });
  mkdirSync(binDir, { recursive: true });

  writeFileSync(join(projectDir, "plan.md"), "# plan\n");
  writeFileSync(
    join(presetDir, "pipeline.json"),
    JSON.stringify(
      {
        steps: [{ id: "execute", type: "agent", promptFile: "prompts/hello.md" }],
        routes: [{ from: "execute", field: "status", equals: "PASS", goto: "complete" }],
      },
      null,
      2,
    ),
  );
  writeFileSync(join(promptDir, "hello.md"), "BASE_PROMPT");

  writeFileSync(
    join(binDir, "opencode"),
    "#!/usr/bin/env bash\nset -euo pipefail\nif [[ \"$1\" == \"session\" && \"$2\" == \"create\" ]]; then\n  printf '{\"session_id\":\"sid-at006\"}\\n'\n  exit 0\nfi\nif [[ \"$1\" == \"prompt\" ]]; then\n  prompt=\"\"\n  for ((i=1; i<=$#; i++)); do\n    if [[ \"${!i}\" == \"--prompt\" ]]; then\n      j=$((i+1))\n      prompt=\"${!j}\"\n      break\n    fi\n  done\n  escaped=$(printf '%s' \"$prompt\" | jq -Rs .)\n  printf '{\"status\":\"PASS\",\"seenPrompt\":%s}\\n' \"$escaped\"\n  exit 0\nfi\nexit 1\n",
  );
  chmodSync(join(binDir, "opencode"), 0o755);

  return { projectDir, presetDir, binDir };
}

function runPipeline(projectDir: string, presetDir: string, binDir: string) {
  const runner = join(process.cwd(), "ralphd.sh");
  return Bun.spawnSync([runner, "--project-dir", projectDir, "--plan", "plan.md", "--preset", presetDir, "--plain"], {
    cwd: process.cwd(),
    env: { ...process.env, PATH: `${binDir}:${process.env.PATH ?? ""}` },
    stdout: "pipe",
    stderr: "pipe",
  });
}

test("AT-006: loads preset prompts and applies project prompt overrides", async () => {
  const { projectDir, presetDir, binDir } = setupWorkspace();

  const firstRun = runPipeline(projectDir, presetDir, binDir);
  expect(firstRun.exitCode).toBe(0);

  const stateRoot = join(projectDir, ".ralphd");
  const planDir = readdirSync(stateRoot)[0];
  if (!planDir) {
    throw new Error("plan state directory not found");
  }

  const latestOutputPath = join(stateRoot, planDir, "state", "slices", "S1", "latest-output.json");
  const firstOutput = (await Bun.file(latestOutputPath).json()) as { seenPrompt?: string };
  expect(firstOutput.seenPrompt).toBe("BASE_PROMPT");

  const overridePromptPath = join(stateRoot, planDir, "overrides", "prompts", "hello.md");
  mkdirSync(join(stateRoot, planDir, "overrides", "prompts"), { recursive: true });
  writeFileSync(overridePromptPath, "OVERRIDE_PROMPT");

  const secondRun = runPipeline(projectDir, presetDir, binDir);
  expect(secondRun.exitCode).toBe(0);

  const secondOutput = (await Bun.file(latestOutputPath).json()) as { seenPrompt?: string };
  expect(secondOutput.seenPrompt).toBe("OVERRIDE_PROMPT");
});
