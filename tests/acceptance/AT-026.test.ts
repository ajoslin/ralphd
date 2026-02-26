import { afterEach, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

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

test("AT-026: shows blocked reason and resumes blocked slices", async () => {
  const root = mkdtempSync(join(tmpdir(), "ralphd-at026-"));
  roots.push(root);

  const stateDir = join(root, "state");
  mkdirSync(join(stateDir, "slices", "S1"), { recursive: true });

  writeFileSync(
    join(stateDir, "run.json"),
    JSON.stringify(
      {
        planId: "plan-at026",
        phase: "blocked",
        status: "blocked",
        currentSliceId: "S1",
        currentStepId: "execute",
        sessionId: "sid-at026",
        message: "pipeline blocked for verification",
      },
      null,
      2,
    ),
  );
  writeFileSync(join(stateDir, "slices.json"), JSON.stringify({ slices: [{ id: "S1", status: "blocked" }] }, null, 2));
  writeFileSync(join(stateDir, "slices", "S1", "runs.json"), "[]");
  writeFileSync(join(stateDir, "events.log"), "12:00:00  blocked\n");

  const ocMock = join(root, "oc-mock.sh");
  writeFileSync(
    ocMock,
    "#!/usr/bin/env bash\nset -euo pipefail\nprintf '{\"ok\":true}\\n'\n",
  );
  chmodSync(ocMock, 0o755);

  const port = 3222;
  const server = Bun.spawn({
    cmd: ["bun", "run", "./tools/ui-server.ts", "--port", String(port), "--state-dir", stateDir],
    cwd: process.cwd(),
    env: { ...process.env, RALPHD_OC_CLI: ocMock },
    stdout: "pipe",
    stderr: "pipe",
  });
  servers.push(server);
  await waitForHealth(port);

  const html = await (await fetch(`http://127.0.0.1:${port}/dashboard`)).text();
  expect(html).toContain('id="control-resume"');
  expect(html).toContain('id="blocked-reason"');

  const blockedState = (await (await fetch(`http://127.0.0.1:${port}/api/dashboard-state`)).json()) as {
    blockedReason: string;
  };
  expect(blockedState.blockedReason).toBe("pipeline blocked for verification");

  const response = await fetch(`http://127.0.0.1:${port}/api/controls/resume`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ sessionId: "sid-at026" }),
  });
  expect(response.ok).toBe(true);

  const resumedState = (await (await fetch(`http://127.0.0.1:${port}/api/dashboard-state`)).json()) as {
    run: { status?: string; phase?: string };
    blockedReason: string;
  };
  expect(resumedState.run.status).toBe("running");
  expect(resumedState.run.phase).toBe("running");
  expect(resumedState.blockedReason).toBe("");
});
