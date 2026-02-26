import { afterEach, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

async function waitFor<T>(fn: () => T | null, timeoutMs = 8000): Promise<T> {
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

function setupWorkspace() {
  const root = mkdtempSync(join(tmpdir(), "ralphd-at020-"));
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
        steps: [{ id: "setup", type: "script", command: "sleep 2; echo setup" }],
        routes: [{ from: "setup", field: "exit_code", equals: 0, goto: "complete" }],
      },
      null,
      2,
    ),
  );

  writeFileSync(
    join(binDir, "opencode"),
    "#!/usr/bin/env bash\nset -euo pipefail\nif [[ \"$1\" == \"session\" && \"$2\" == \"create\" ]]; then\n  printf '{\"session_id\":\"sid-at020\"}\\n'\n  exit 0\nfi\nprintf '{\"ok\":true}\\n'\n",
  );
  chmodSync(join(binDir, "opencode"), 0o755);

  return { projectDir, presetDir, binDir };
}

test("AT-020: steering input queues message and records event", async () => {
  const { projectDir, presetDir, binDir } = setupWorkspace();
  const runner = join(process.cwd(), "ralphd.sh");
  const steeringMessage = "hello from tui steering";

  const child = Bun.spawn({
    cmd: [runner, "--project-dir", projectDir, "--plan", "plan.md", "--preset", presetDir],
    cwd: process.cwd(),
    env: { ...process.env, RALPHD_FORCE_UI: "1", PATH: `${binDir}:${process.env.PATH ?? ""}` },
    stdout: "pipe",
    stderr: "pipe",
    stdin: "pipe",
  });

  const stateDir = await waitFor<string>(() => {
    const root = join(projectDir, ".ralphd");
    let matches: string[];
    try {
      matches = Array.from(new Bun.Glob("*/state/events.log").scanSync({ cwd: root }));
    } catch {
      return null;
    }
    if (matches.length === 0) {
      return null;
    }
    return join(root, (matches[0] as string).replace(/\/events\.log$/, ""));
  });

  const steeringPath = join(stateDir, "STEERING.md");
  const eventsPath = join(stateDir, "events.log");

  child.stdin.write(`s${steeringMessage}\n`);

  const queuedMessage = await waitFor<string>(() => {
    try {
      const steering = readFileSync(steeringPath, "utf8");
      return steering.includes(steeringMessage) ? steeringMessage : null;
    } catch {
      return null;
    }
  });
  expect(queuedMessage).toBe(steeringMessage);

  const eventMessage = await waitFor<string>(() => {
    try {
      const events = readFileSync(eventsPath, "utf8");
      return events.includes(`steering queued: ${steeringMessage}`) ? steeringMessage : null;
    } catch {
      return null;
    }
  });
  expect(eventMessage).toBe(steeringMessage);

  const exitCode = await child.exited;
  expect(exitCode).toBe(0);
}, 15000);
