import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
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

test("AT-029: saves preset directory structure to disk", async () => {
  const root = mkdtempSync(join(tmpdir(), "ralphd-at029-"));
  roots.push(root);
  const presetsDir = join(root, "presets");
  const port = 3229;

  const server = Bun.spawn({
    cmd: ["bun", "run", "./tools/ui-server.ts", "--port", String(port), "--presets-dir", presetsDir],
    cwd: process.cwd(),
    stdout: "pipe",
    stderr: "pipe",
  });
  servers.push(server);
  await waitForHealth(port);

  await postJson<{ ok: boolean }>(port, "/api/preset-editor/steps", { id: "setup", type: "script" });
  await postJson<{ ok: boolean }>(port, "/api/preset-editor/steps", { id: "execute", type: "agent" });
  await postJson<{ ok: boolean }>(port, "/api/preset-editor/routes", {
    from: "setup",
    field: "exit_code",
    equals: 0,
    goto: "execute",
  });
  await postJson<{ ok: boolean }>(port, "/api/preset-editor/routes", {
    from: "execute",
    field: "status",
    equals: "PASS",
    goto: "complete",
  });

  await postJson<{ ok: boolean }>(
    port,
    "/api/preset-editor/steps/execute",
    {
      model: "anthropic/claude-sonnet-4",
      agent: "default",
      prompt: "Return JSON with PASS or FAIL.",
      outputSchema: JSON.stringify({
        type: "object",
        properties: { status: { type: "string" } },
        required: ["status"],
      }),
    },
    "PUT",
  );

  const save = await postJson<{ ok: boolean; presetPath?: string }>(port, "/api/preset-editor/save", {
    presetName: "my-flow",
  });
  expect(save.ok).toBe(true);

  const presetPath = join(presetsDir, "my-flow");
  const pipelinePath = join(presetPath, "pipeline.json");
  const promptPath = join(presetPath, "prompts", "execute.md");
  const schemaPath = join(presetPath, "schemas", "execute.json");

  expect(existsSync(pipelinePath)).toBe(true);
  expect(existsSync(promptPath)).toBe(true);
  expect(existsSync(schemaPath)).toBe(true);

  const pipeline = JSON.parse(readFileSync(pipelinePath, "utf8")) as {
    steps: Array<{ id: string; promptFile?: string; model?: string; agent?: string; outputSchema?: unknown }>;
    routes: Array<{ from: string; field: string; equals: string | number | boolean | null; goto: string }>;
  };

  expect(pipeline.steps.map((step) => step.id)).toEqual(["setup", "execute"]);
  expect(pipeline.steps.find((step) => step.id === "execute")?.promptFile).toBe("prompts/execute.md");
  expect(pipeline.steps.find((step) => step.id === "execute")?.model).toBe("anthropic/claude-sonnet-4");
  expect(pipeline.steps.find((step) => step.id === "execute")?.agent).toBe("default");
  expect(pipeline.steps.find((step) => step.id === "execute")?.outputSchema).toEqual({
    type: "object",
    properties: { status: { type: "string" } },
    required: ["status"],
  });
  expect(pipeline.routes).toContainEqual({ from: "execute", field: "status", equals: "PASS", goto: "complete" });

  expect(readFileSync(promptPath, "utf8")).toContain("Return JSON with PASS or FAIL.");
  expect(JSON.parse(readFileSync(schemaPath, "utf8"))).toEqual({
    type: "object",
    properties: { status: { type: "string" } },
    required: ["status"],
  });
});
