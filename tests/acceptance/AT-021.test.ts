import { afterEach, expect, test } from "bun:test";
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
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
  const root = mkdtempSync(join(tmpdir(), "ralphd-at021-"));
  roots.push(root);

  const stateDir = join(root, "state");
  mkdirSync(join(stateDir, "slices", "S1"), { recursive: true });

  writeFileSync(
    join(stateDir, "run.json"),
    JSON.stringify(
      {
        planId: "plan-at021",
        phase: "running",
        status: "running",
        currentSliceId: "S1",
        currentStepId: "execute",
        sessionId: "sess-at021",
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
          stepId: "setup",
          attempt: 1,
          startedAt: "2026-01-01T00:00:00Z",
          finishedAt: "2026-01-01T00:00:01Z",
          route: "execute",
          output: { status: "PASS", exit_code: 0 },
          sessionId: "sess-at021",
        },
        {
          stepId: "execute",
          attempt: 2,
          startedAt: "2026-01-01T00:00:02Z",
          finishedAt: "2026-01-01T00:00:04Z",
          route: "complete",
          output: { status: "PASS" },
          sessionId: "sess-at021",
        },
      ],
      null,
      2,
    ),
  );

  writeFileSync(join(stateDir, "slices", "S1", "latest-output.json"), JSON.stringify({ status: "PASS" }, null, 2));

  const eventsPath = join(stateDir, "events.log");
  writeFileSync(eventsPath, "12:00:00  pipeline step started: setup\n12:00:01  pipeline step finished: setup -> execute\n");

  return { stateDir, eventsPath };
}

async function startUiServer(stateDir: string, port: number): Promise<void> {
  const server = Bun.spawn({
    cmd: ["bun", "run", "./tools/ui-server.ts", "--port", String(port), "--state-dir", stateDir],
    cwd: process.cwd(),
    stdout: "pipe",
    stderr: "pipe",
  });
  servers.push(server);

  await waitForHealth(port);
}

test("AT-021: serves live dashboard graph and exposes polling + SSE updates", async () => {
  const { stateDir, eventsPath } = makeState();
  const port = 3211;
  await startUiServer(stateDir, port);

  const html = await (await fetch(`http://127.0.0.1:${port}/dashboard`)).text();
  expect(html).toContain('id="pipeline-graph"');
  expect(html).toContain('setInterval(refresh, 500)');
  expect(html).toContain('new EventSource("/events")');

  const state = (await (await fetch(`http://127.0.0.1:${port}/api/dashboard-state`)).json()) as {
    steps: Array<{ id: string }>;
    routes: Array<{ from: string; to: string }>;
  };
  expect(state.steps.map((step) => step.id)).toEqual(["setup", "execute"]);
  expect(state.routes).toContainEqual({ from: "setup", to: "execute" });

  const response = await fetch(`http://127.0.0.1:${port}/events`);
  expect(response.headers.get("content-type")).toContain("text/event-stream");
  appendFileSync(eventsPath, "12:00:02  pipeline step started: execute\n");

  const reader = response.body?.getReader();
  if (!reader) throw new Error("missing SSE body");
  const firstChunk = await Promise.race([
    reader.read(),
    Bun.sleep(2500).then(() => {
      throw new Error("timed out waiting for SSE chunk");
    }),
  ]);

  const payload = new TextDecoder().decode(firstChunk.value ?? new Uint8Array());
  expect(payload).toContain("data:");
});
