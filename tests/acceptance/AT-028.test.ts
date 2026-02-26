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

test("AT-028: edits prompts and output schemas", async () => {
  const root = mkdtempSync(join(tmpdir(), "ralphd-at028-"));
  roots.push(root);
  const presetsDir = join(root, "presets");
  const port = 3228;

  const server = Bun.spawn({
    cmd: ["bun", "run", "./tools/ui-server.ts", "--port", String(port), "--presets-dir", presetsDir],
    cwd: process.cwd(),
    stdout: "pipe",
    stderr: "pipe",
  });
  servers.push(server);
  await waitForHealth(port);

  const html = await (await fetch(`http://127.0.0.1:${port}/preset-editor`)).text();
  expect(html).toContain('id="schema-editor"');
  expect(html).toContain('id="flow-preview"');

  await postJson<{ ok: boolean }>(port, "/api/preset-editor/steps", { id: "execute", type: "agent" });
  await postJson<{ ok: boolean }>(port, "/api/preset-editor/steps", { id: "review", type: "agent" });
  await postJson<{ ok: boolean }>(port, "/api/preset-editor/routes", {
    from: "execute",
    field: "status",
    equals: "PASS",
    goto: "review",
  });

  const schemaUpdate = await postJson<{ ok: boolean }>(
    port,
    "/api/preset-editor/steps/execute",
    {
      outputSchema: JSON.stringify({
        type: "object",
        properties: { status: { type: "string" }, reason: { type: "string" } },
        required: ["status"],
      }),
    },
    "PUT",
  );
  expect(schemaUpdate.ok).toBe(true);

  const state = (await (await fetch(`http://127.0.0.1:${port}/api/preset-editor/state`)).json()) as {
    schemas: Record<string, string>;
  };
  expect(state.schemas.execute).toContain('"type": "object"');
  expect(state.schemas.execute).toContain('"required"');

  const flow = (await (await fetch(`http://127.0.0.1:${port}/api/preset-editor/flow`)).json()) as {
    nodes: Array<{ id: string }>;
    edges: Array<{ id: string; from: string; to: string; label: string; valid: boolean }>;
  };
  expect(flow.nodes.map((node) => node.id)).toEqual(["execute", "review"]);
  expect(flow.edges).toContainEqual({
    id: "r0",
    from: "execute",
    to: "review",
    label: "status=PASS",
    valid: true,
  });
});
