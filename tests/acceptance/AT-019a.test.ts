import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, expect, test } from "bun:test";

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
  const root = mkdtempSync(join(tmpdir(), "ralphd-at019a-"));
  roots.push(root);

  const projectDir = join(root, "project");
  const presetDir = join(root, "preset");
  const binDir = join(root, "bin");
  const openedFile = join(root, "opened.log");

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

  const openCapture = join(binDir, "open-capture");
  writeFileSync(openCapture, `#!/usr/bin/env bash\nprintf '%s\\n' "$1" >> ${JSON.stringify(openedFile)}\n`);
  chmodSync(openCapture, 0o755);

  writeFileSync(
    join(binDir, "opencode"),
    "#!/usr/bin/env bash\nset -euo pipefail\nif [[ \"$1\" == \"session\" && \"$2\" == \"create\" ]]; then\n  printf '{\"session_id\":\"sid-at019a\"}\\n'\n  exit 0\nfi\nprintf '{\"ok\":true}\\n'\n",
  );
  chmodSync(join(binDir, "opencode"), 0o755);

  return { projectDir, presetDir, openCapture, openedFile, binDir };
}

test("AT-019a: opens the dashboard in browser via hotkey", async () => {
  const { projectDir, presetDir, openCapture, openedFile, binDir } = setupWorkspace();
  const runner = join(process.cwd(), "ralphd.sh");

  const child = Bun.spawn({
    cmd: [runner, "--project-dir", projectDir, "--plan", "plan.md", "--preset", presetDir],
    cwd: process.cwd(),
    env: {
      ...process.env,
      RALPHD_FORCE_UI: "1",
      RALPHD_OPEN_COMMAND: openCapture,
      PATH: `${binDir}:${process.env.PATH ?? ""}`,
    },
    stdout: "pipe",
    stderr: "pipe",
    stdin: "pipe",
  });

  const eventsPath = await waitFor<string>(() => {
    const stateRoot = join(projectDir, ".ralphd");
    let matches: string[];
    try {
      matches = Array.from(new Bun.Glob("*/state/events.log").scanSync({ cwd: stateRoot }));
    } catch {
      return null;
    }
    if (matches.length === 0) {
      return null;
    }
    return join(stateRoot, matches[0] as string);
  });

  await waitFor<string>(() => {
    const text = readFileSync(eventsPath, "utf8");
    const match = text.match(/dashboard hosted at (http:\/\/127\.0\.0\.1:\d+\/dashboard)/);
    return match?.[1] ?? null;
  });

  child.stdin.write("o");

  const openedUrl = await waitFor<string>(() => {
    try {
      const text = readFileSync(openedFile, "utf8").trim();
      if (text.length === 0) {
        return null;
      }
      const parts = text.split(/\r?\n/);
      return parts[parts.length - 1] ?? null;
    } catch {
      return null;
    }
  });

  expect(openedUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/dashboard$/);

  const exitCode = await child.exited;
  expect(exitCode).toBe(0);
}, 15000);
