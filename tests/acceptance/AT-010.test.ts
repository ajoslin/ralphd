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

test("AT-010: abort control requests session abort and moves run to blocked state", async () => {
  const root = mkdtempSync(join(tmpdir(), "ralphd-at010-"));
  roots.push(root);

  const stateDir = join(root, "state");
  mkdirSync(join(stateDir, "slices", "S1"), { recursive: true });

  writeFileSync(
    join(stateDir, "run.json"),
    JSON.stringify(
      {
        planId: "plan-at010",
        phase: "running",
        status: "running",
        currentSliceId: "S1",
        currentStepId: "execute",
        sessionId: "sid-at010",
      },
      null,
      2,
    ),
  );
  writeFileSync(join(stateDir, "slices.json"), JSON.stringify({ slices: [{ id: "S1", status: "in_progress" }] }, null, 2));
  writeFileSync(join(stateDir, "slices", "S1", "runs.json"), "[]");
  writeFileSync(join(stateDir, "events.log"), "12:00:00  started\n");

  const ocMock = join(root, "oc-mock.sh");
  writeFileSync(
    ocMock,
    "#!/usr/bin/env bash\nset -euo pipefail\nif [[ \"$1\" == \"session\" && \"$2\" == \"abort\" ]]; then\n  printf '{\"ok\":true,\"aborted\":true}\\n'\n  exit 0\nfi\nprintf '{\"ok\":true}\\n'\n",
  );
  chmodSync(ocMock, 0o755);

  const port = 3220;
  const server = Bun.spawn({
    cmd: ["bun", "run", "./tools/ui-server.ts", "--port", String(port), "--state-dir", stateDir],
    cwd: process.cwd(),
    env: { ...process.env, RALPHD_OC_CLI: ocMock },
    stdout: "pipe",
    stderr: "pipe",
  });
  servers.push(server);
  await waitForHealth(port);

  const response = await fetch(`http://127.0.0.1:${port}/api/controls/abort`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ sessionId: "sid-at010" }),
  });
  expect(response.ok).toBe(true);
  const payload = (await response.json()) as { ok: boolean; oc?: { ok?: boolean } };
  expect(payload.ok).toBe(true);
  expect(payload.oc?.ok).toBe(true);

  const run = JSON.parse(readFileSync(join(stateDir, "run.json"), "utf8")) as {
    status?: string;
    phase?: string;
    message?: string;
  };
  expect(run.status).toBe("blocked");
  expect(run.phase).toBe("blocked");
  expect(run.message).toContain("aborted");
});
