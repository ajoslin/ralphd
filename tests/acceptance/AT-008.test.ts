import { afterEach, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

async function waitForHealth(binDir: string, timeoutMs = 5000): Promise<void> {
  const oc = join(process.cwd(), "oc");
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const health = Bun.spawnSync([oc, "health"], {
      cwd: process.cwd(),
      env: { ...process.env, PATH: `${binDir}:${process.env.PATH ?? ""}` },
      stdout: "pipe",
      stderr: "pipe",
    });

    if (health.exitCode === 0) {
      const json = JSON.parse(new TextDecoder().decode(health.stdout)) as { status?: string };
      expect(json.status).toBe("ok");
      return;
    }

    await Bun.sleep(50);
  }

  throw new Error("timed out waiting for oc health endpoint");
}

test("AT-008: starts and health-checks opencode serve", async () => {
  const root = mkdtempSync(join(tmpdir(), "ralphd-at008-"));
  roots.push(root);

  const binDir = join(root, "bin");
  mkdirSync(binDir, { recursive: true });

  writeFileSync(
    join(binDir, "opencode"),
    "#!/usr/bin/env bash\nset -euo pipefail\nif [[ \"$1\" == \"serve\" ]]; then\n  shift\n  port=4096\n  while [[ $# -gt 0 ]]; do\n    if [[ \"$1\" == \"--port\" ]]; then\n      port=\"$2\"\n      shift 2\n      continue\n    fi\n    shift\n  done\n  bun -e 'const port = Number(process.argv[1]); Bun.serve({port, fetch() { return new Response(JSON.stringify({ status: \"ok\" }), { headers: { \"content-type\": \"application/json\" } }); }}); await new Promise(() => {});' \"$port\"\n  exit 0\nfi\nprintf '{\"ok\":true}'\n",
  );
  chmodSync(join(binDir, "opencode"), 0o755);

  const oc = join(process.cwd(), "oc");
  const server = Bun.spawn([oc, "serve", "--port", "4096"], {
    cwd: process.cwd(),
    env: { ...process.env, PATH: `${binDir}:${process.env.PATH ?? ""}` },
    stdout: "ignore",
    stderr: "pipe",
  });

  try {
    await waitForHealth(binDir);
  } finally {
    server.kill();
    await server.exited;
  }
});
