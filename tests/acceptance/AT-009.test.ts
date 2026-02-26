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

test("AT-009: creates sessions and runs prompts via wrapper", () => {
  const root = mkdtempSync(join(tmpdir(), "ralphd-at009-"));
  roots.push(root);

  const binDir = join(root, "bin");
  mkdirSync(binDir, { recursive: true });

  writeFileSync(
    join(binDir, "opencode"),
    "#!/usr/bin/env bash\nset -euo pipefail\nif [[ \"$1\" == \"session\" && \"$2\" == \"create\" ]]; then\n  printf '{\"session_id\":\"sid-test-123\"}\\n'\n  exit 0\nfi\nif [[ \"$1\" == \"prompt\" ]]; then\n  printf '{\"status\":\"PASS\",\"reason\":\"ok\",\"text\":\"hello\"}\\n'\n  exit 0\nfi\nprintf '{\"ok\":true}'\n",
  );
  chmodSync(join(binDir, "opencode"), 0o755);

  const oc = join(process.cwd(), "oc");

  const create = Bun.spawnSync([oc, "session", "create", "--title", "test"], {
    cwd: process.cwd(),
    env: { ...process.env, PATH: `${binDir}:${process.env.PATH ?? ""}` },
    stdout: "pipe",
    stderr: "pipe",
  });
  expect(create.exitCode).toBe(0);
  const created = JSON.parse(new TextDecoder().decode(create.stdout)) as { session_id?: string };
  expect(created.session_id).toBe("sid-test-123");

  const prompt = Bun.spawnSync([oc, "prompt", "--session", "sid-test-123", "--prompt", "hello"], {
    cwd: process.cwd(),
    env: { ...process.env, PATH: `${binDir}:${process.env.PATH ?? ""}` },
    stdout: "pipe",
    stderr: "pipe",
  });
  expect(prompt.exitCode).toBe(0);
  const response = JSON.parse(new TextDecoder().decode(prompt.stdout)) as { status?: string };
  expect(response.status).toBe("PASS");
});
