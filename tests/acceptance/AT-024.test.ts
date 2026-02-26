import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const roots: string[] = [];
const servers: Bun.Subprocess[] = [];

afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.kill();
    await server.exited;
  }
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

async function waitForHealth(port: number, timeoutMs = 8000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const response = await fetch(`http://127.0.0.1:${port}/health`).catch(() => null);
    if (response?.ok) return;
    await Bun.sleep(50);
  }
  throw new Error("timed out waiting for ui-server health");
}

function makeState() {
  const root = mkdtempSync(join(tmpdir(), "ralphd-at024-"));
  roots.push(root);

  const stateDir = join(root, "state");
  mkdirSync(join(stateDir, "slices", "S1"), { recursive: true });
  writeFileSync(
    join(stateDir, "run.json"),
    JSON.stringify(
      {
        planId: "plan-at024",
        phase: "running",
        status: "running",
        currentSliceId: "S1",
        currentStepId: "execute",
        sessionId: "sess-024",
      },
      null,
      2,
    ),
  );
  writeFileSync(join(stateDir, "slices.json"), JSON.stringify({ slices: [{ id: "S1", status: "in_progress" }] }, null, 2));
  writeFileSync(join(stateDir, "slices", "S1", "runs.json"), "[]");
  writeFileSync(join(stateDir, "events.log"), "12:00:00  dashboard active\n");
  return stateDir;
}

test("AT-024: exposes copyable opencode session command in session panel", async () => {
  const stateDir = makeState();
  const port = 3214;
  const server = Bun.spawn({
    cmd: ["bun", "run", "./tools/ui-server.ts", "--port", String(port), "--state-dir", stateDir],
    cwd: process.cwd(),
    stdout: "pipe",
    stderr: "pipe",
  });
  servers.push(server);
  await waitForHealth(port);

  const html = await (await fetch(`http://127.0.0.1:${port}/dashboard`)).text();
  expect(html).toContain('id="session-info"');
  expect(html).toContain('id="session-copy"');
  expect(html).toContain("Copy session command");

  const state = (await (await fetch(`http://127.0.0.1:${port}/api/dashboard-state`)).json()) as {
    session: { id: string; command: string };
  };
  expect(state.session.id).toBe("sess-024");
  expect(state.session.command).toBe("opencode session -s sess-024");
});
