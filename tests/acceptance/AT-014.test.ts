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

test("AT-014: streams events as JSONL through wrapper", () => {
  const root = mkdtempSync(join(tmpdir(), "ralphd-at014-"));
  roots.push(root);

  const binDir = join(root, "bin");
  mkdirSync(binDir, { recursive: true });

  writeFileSync(
    join(binDir, "opencode"),
    "#!/usr/bin/env bash\nset -euo pipefail\nif [[ \"$1\" == \"events\" ]]; then\n  printf '{\"type\":\"session.started\"}\\n'\n  printf '{\"type\":\"step.completed\"}\\n'\n  exit 0\nfi\nprintf '{\"ok\":true}'\n",
  );
  chmodSync(join(binDir, "opencode"), 0o755);

  const oc = join(process.cwd(), "oc");
  const events = Bun.spawnSync([oc, "events"], {
    cwd: process.cwd(),
    env: { ...process.env, PATH: `${binDir}:${process.env.PATH ?? ""}` },
    stdout: "pipe",
    stderr: "pipe",
  });

  expect(events.exitCode).toBe(0);
  const text = new TextDecoder().decode(events.stdout).trim();
  const lines = text.split("\n").filter((line) => line.length > 0);
  expect(lines.length).toBeGreaterThanOrEqual(2);
  const first = JSON.parse(lines[0] ?? "{}") as { type?: string };
  expect(first.type).toBe("session.started");
});
