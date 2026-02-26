import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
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

async function postJson<T>(port: number, pathname: string, body: unknown, method = "POST"): Promise<T> {
  const response = await fetch(`http://127.0.0.1:${port}${pathname}`, {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return (await response.json()) as T;
}

test("AT-027: adds and reorders steps visually", async () => {
  const root = mkdtempSync(join(tmpdir(), "ralphd-at027-"));
  roots.push(root);
  const presetsDir = join(root, "presets");
  const port = 3227;

  const server = Bun.spawn({
    cmd: ["bun", "run", "./tools/ui-server.ts", "--port", String(port), "--presets-dir", presetsDir],
    cwd: process.cwd(),
    stdout: "pipe",
    stderr: "pipe",
  });
  servers.push(server);
  await waitForHealth(port);

  const html = await (await fetch(`http://127.0.0.1:${port}/preset-editor`)).text();
  expect(html).toContain('id="step-list"');
  expect(html).toContain('id="prompt-editor"');
  expect(html).toContain('id="model-select"');
  expect(html).toContain('id="agent-select"');
  expect(html).toContain('id="route-from-step"');
  expect(html).toContain('id="route-goto-step"');

  const addSetup = await postJson<{ ok: boolean }>(port, "/api/preset-editor/steps", { id: "setup", type: "script" });
  expect(addSetup.ok).toBe(true);
  const addExecute = await postJson<{ ok: boolean }>(port, "/api/preset-editor/steps", { id: "execute", type: "agent" });
  expect(addExecute.ok).toBe(true);

  const updateExecute = await postJson<{ ok: boolean }>(
    port,
    "/api/preset-editor/steps/execute",
    {
      model: "anthropic/claude-sonnet-4",
      agent: "default",
      prompt: "Implement the feature.",
    },
    "PUT",
  );
  expect(updateExecute.ok).toBe(true);

  const addRoute = await postJson<{ ok: boolean }>(port, "/api/preset-editor/routes", {
    from: "execute",
    field: "status",
    equals: "PASS",
    goto: "complete",
  });
  expect(addRoute.ok).toBe(true);

  const reorder = await postJson<{ ok: boolean }>(
    port,
    "/api/preset-editor/reorder-steps",
    { ids: ["execute", "setup"] },
    "PUT",
  );
  expect(reorder.ok).toBe(true);

  const state = (await (await fetch(`http://127.0.0.1:${port}/api/preset-editor/state`)).json()) as {
    steps: Array<{ id: string; type: string; model?: string; agent?: string }>;
    prompts: Record<string, string>;
    routes: Array<{ from: string; field: string; equals: string; goto: string }>;
  };

  expect(state.steps.map((step) => step.id)).toEqual(["execute", "setup"]);
  expect(state.steps[0]?.model).toBe("anthropic/claude-sonnet-4");
  expect(state.steps[0]?.agent).toBe("default");
  expect(state.prompts.execute).toBe("Implement the feature.");
  expect(state.routes).toContainEqual({ from: "execute", field: "status", equals: "PASS", goto: "complete" });
});
