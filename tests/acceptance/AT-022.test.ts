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
  const root = mkdtempSync(join(tmpdir(), "ralphd-at022-"));
  roots.push(root);

  const stateDir = join(root, "state");
  mkdirSync(join(stateDir, "slices", "S1"), { recursive: true });

  writeFileSync(
    join(stateDir, "run.json"),
    JSON.stringify(
      {
        planId: "plan-at022",
        phase: "running",
        status: "running",
        currentSliceId: "S1",
        currentStepId: "execute",
        sessionId: "sess-at022",
      },
      null,
      2,
    ),
  );

  writeFileSync(
    join(stateDir, "slices.json"),
    JSON.stringify(
      {
        slices: [{ id: "S1", title: "Live Dashboard", status: "in_progress" }],
      },
      null,
      2,
    ),
  );

  writeFileSync(
    join(stateDir, "slices", "S1", "runs.json"),
    JSON.stringify(
      [
        {
          stepId: "execute",
          attempt: 3,
          startedAt: "2026-01-01T00:00:00Z",
          finishedAt: "2026-01-01T00:00:02Z",
          route: "complete",
          output: { status: "PASS", detail: "ok" },
          sessionId: "sess-at022",
        },
      ],
      null,
      2,
    ),
  );
  writeFileSync(join(stateDir, "events.log"), "12:00:00  pipeline step started: execute\n");

  return stateDir;
}

test("AT-022: exposes step drill-down history, output, route, and logs", async () => {
  const stateDir = makeState();
  const port = 3212;
  const server = Bun.spawn({
    cmd: ["bun", "run", "./tools/ui-server.ts", "--port", String(port), "--state-dir", stateDir],
    cwd: process.cwd(),
    stdout: "pipe",
    stderr: "pipe",
  });
  servers.push(server);
  await waitForHealth(port);

  const html = await (await fetch(`http://127.0.0.1:${port}/dashboard`)).text();
  expect(html).toContain('id="step-detail"');
  expect(html).toContain('id="detail-history"');
  expect(html).toContain('id="detail-output"');

  const state = (await (await fetch(`http://127.0.0.1:${port}/api/dashboard-state`)).json()) as {
    stepDetails: Record<
      string,
      {
        history: Array<{ durationMs: number; route: string }>;
        latestOutput: { status?: string };
        matchedRoute: string;
        logs: string[];
      }
    >;
  };

  const execute = state.stepDetails.execute;
  expect(execute).toBeDefined();
  expect(execute.history.length).toBe(1);
  expect(execute.history[0]?.durationMs).toBe(2000);
  expect(execute.history[0]?.route).toBe("complete");
  expect(execute.latestOutput.status).toBe("PASS");
  expect(execute.matchedRoute).toBe("complete");
  expect(execute.logs.some((line) => line.includes("execute"))).toBe(true);
});
