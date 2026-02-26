import { afterEach, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

test("AT-025: queues steering messages from GUI and executes pause, abort, and retry controls correctly", async () => {
  const root = mkdtempSync(join(tmpdir(), "ralphd-at025-"));
  roots.push(root);

  const stateDir = join(root, "state");
  mkdirSync(join(stateDir, "slices", "S1"), { recursive: true });

  writeFileSync(
    join(stateDir, "run.json"),
    JSON.stringify(
      {
        planId: "plan-at025",
        phase: "running",
        status: "running",
        currentSliceId: "S1",
        currentStepId: "execute",
        sessionId: "sid-at025",
      },
      null,
      2,
    ),
  );
  writeFileSync(join(stateDir, "slices.json"), JSON.stringify({ slices: [{ id: "S1", status: "in_progress" }] }, null, 2));
  writeFileSync(join(stateDir, "slices", "S1", "runs.json"), "[]");
  writeFileSync(join(stateDir, "events.log"), "12:00:00  started\n");

  const callLog = join(root, "oc-calls.log");
  const ocMock = join(root, "oc-mock.sh");
  writeFileSync(
    ocMock,
    `#!/usr/bin/env bash
set -euo pipefail
printf '%s\n' "$*" >> "${callLog}"
if [[ "$1" == "session" ]]; then
  printf '{"ok":true}\n'
  exit 0
fi
printf '{"ok":true}\n'
`,
  );
  chmodSync(ocMock, 0o755);

  const port = 3221;
  const server = Bun.spawn({
    cmd: ["bun", "run", "./tools/ui-server.ts", "--port", String(port), "--state-dir", stateDir],
    cwd: process.cwd(),
    env: { ...process.env, RALPHD_OC_CLI: ocMock },
    stdout: "pipe",
    stderr: "pipe",
  });
  servers.push(server);
  await waitForHealth(port);

  const queuedMessage = "steering from dashboard";
  const queueResponse = await fetch(`http://127.0.0.1:${port}/api/steering`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ message: queuedMessage }),
  });
  expect(queueResponse.ok).toBe(true);
  const queuePayload = (await queueResponse.json()) as {
    ok: boolean;
    injected?: boolean;
    sessionId?: string;
    fallbackQueued?: boolean;
  };
  expect(queuePayload.ok).toBe(true);
  expect(queuePayload.injected).toBe(true);
  expect(queuePayload.sessionId).toBe("sid-at025");
  expect(queuePayload.fallbackQueued).toBe(true);

  const steeringFile = readFileSync(join(stateDir, "STEERING.md"), "utf8");
  expect(steeringFile).toContain(queuedMessage);

  const dashboardState = (await (await fetch(`http://127.0.0.1:${port}/api/dashboard-state`)).json()) as {
    steeringQueue: string[];
  };
  expect(dashboardState.steeringQueue).toContain(queuedMessage);

  const mismatchResponse = await fetch(`http://127.0.0.1:${port}/api/controls/pause`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ sessionId: "sid-wrong" }),
  });
  expect(mismatchResponse.status).toBe(409);
  const mismatchPayload = (await mismatchResponse.json()) as { ok: boolean; activeSessionId?: string };
  expect(mismatchPayload.ok).toBe(false);
  expect(mismatchPayload.activeSessionId).toBe("sid-at025");

  const runAfterMismatch = JSON.parse(readFileSync(join(stateDir, "run.json"), "utf8")) as {
    status?: string;
    phase?: string;
  };
  expect(runAfterMismatch.status).toBe("running");
  expect(runAfterMismatch.phase).toBe("running");

  for (const action of ["pause", "abort", "retry"] as const) {
    const response = await fetch(`http://127.0.0.1:${port}/api/controls/${action}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sessionId: "sid-at025" }),
    });
    expect(response.ok).toBe(true);
    const payload = (await response.json()) as { ok: boolean; action?: string };
    expect(payload.ok).toBe(true);
    expect(payload.action).toBe(action);
  }

  const ocCalls = readFileSync(callLog, "utf8");
  expect(ocCalls).toContain("inject --session sid-at025 --prompt steering from dashboard");
  expect(ocCalls).not.toContain("session pause --id sid-wrong");
  expect(ocCalls).toContain("session pause --id sid-at025");
  expect(ocCalls).toContain("session abort --id sid-at025");
  expect(ocCalls).toContain("session retry --id sid-at025");
});
