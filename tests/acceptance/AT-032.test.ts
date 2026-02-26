import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

test("AT-032: rejects invalid pipeline.json with path-aware errors", async () => {
  const root = mkdtempSync(join(tmpdir(), "ralphd-at032-"));

  try {
    const pipelinePath = join(root, "pipeline.json");
    writeFileSync(
      pipelinePath,
      JSON.stringify(
        {
          steps: [{ id: "setup", type: "invalid-step-type", command: "echo bad" }],
          routes: [],
        },
        null,
        2,
      ),
    );

    const run = Bun.spawnSync(
      ["bun", "run", "./tools/validate.ts", "validate-pipeline", "--pipeline", pipelinePath],
      {
        cwd: process.cwd(),
        stdout: "pipe",
        stderr: "pipe",
      },
    );

    expect(run.exitCode).toBe(1);

    const stderr = new TextDecoder().decode(run.stderr);
    expect(stderr).toContain("pipeline schema validation failed");
    expect(stderr).toContain("steps[0].type");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
