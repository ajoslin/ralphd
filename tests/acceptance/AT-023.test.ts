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
  const root = mkdtempSync(join(tmpdir(), "ralphd-at023-"));
  roots.push(root);

  const stateDir = join(root, "state");
  mkdirSync(join(stateDir, "slices", "S1"), { recursive: true });
  writeFileSync(
    join(stateDir, "run.json"),
    JSON.stringify(
      {
        planId: "plan-at023",
        phase: "running",
        status: "running",
        currentSliceId: "S2",
        currentStepId: "execute",
      },
      null,
      2,
    ),
  );
  writeFileSync(
    join(stateDir, "slices.json"),
    JSON.stringify(
      {
        slices: [
          { id: "S1", title: "Prep", status: "passed" },
          { id: "S2", title: "Dashboard", status: "in_progress" },
          { id: "S3", title: "Wrap", status: "blocked" },
        ],
      },
      null,
      2,
    ),
  );
  writeFileSync(join(stateDir, "slices", "S1", "runs.json"), "[]");
  writeFileSync(join(stateDir, "events.log"), "12:00:00  run active\n");
  return stateDir;
}

test("AT-023: shows all slices with status indicators in sidebar", async () => {
  const stateDir = makeState();
  const port = 3213;
  const server = Bun.spawn({
    cmd: ["bun", "run", "./tools/ui-server.ts", "--port", String(port), "--state-dir", stateDir],
    cwd: process.cwd(),
    stdout: "pipe",
    stderr: "pipe",
  });
  servers.push(server);
  await waitForHealth(port);

  const html = await (await fetch(`http://127.0.0.1:${port}/dashboard`)).text();
  expect(html).toContain('id="slice-sidebar"');
  expect(html).toContain('id="slice-list"');

  const state = (await (await fetch(`http://127.0.0.1:${port}/api/dashboard-state`)).json()) as {
    slices: Array<{ id: string; status: string }>;
  };
  expect(state.slices).toEqual([
    { id: "S1", status: "passed" },
    { id: "S2", status: "in_progress" },
    { id: "S3", status: "blocked" },
  ]);
});
