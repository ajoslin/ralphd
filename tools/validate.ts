#!/usr/bin/env bun

import { z } from "zod";

const requiredPlanHeadings = [
  "# PRD:",
  "## 1. Overview",
  "## 2. Users and Context",
  "## 3. Scope",
  "## 4. Shaped Solution",
  "## 5. Requirements",
  "## 7. Vertical Slices",
  "## 8. Acceptance Test Matrix",
  "## 9. Phase Timeline",
  "## 10. Phase Acceptance Conditions",
  "## 13. Implementation Readiness Checklist",
];

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const sliceSchema = z
  .object({
    id: z.string().regex(/^S\d+$/),
    title: z.string().min(3),
    intent: z.string().min(8),
    status: z.enum(["pending", "in_progress", "passed", "failed", "blocked"]),
    validationCommands: z.array(z.string().min(3)).min(1),
    testFiles: z.array(z.string().min(1)).default([]),
    expectedTestCases: z.array(z.string().min(1)).default([]),
    dependsOn: z.array(z.string().regex(/^S\d+$/)).default([]),
    failureClass: z
      .enum([
        "none",
        "contract",
        "validation",
        "review",
        "counterexample",
        "adaptation",
        "setup",
        "unknown",
      ])
      .optional(),
    lastFailureReason: z.string().optional(),
    attempts: z.number().int().nonnegative().optional(),
    stagnationCount: z.number().int().nonnegative().optional(),
    progressScore: z.number().int().nonnegative().optional(),
    lastDecision: z.enum(["pending", "in_progress", "repair", "passed", "failed"]).optional(),
  })
  .strict();

const slicesSchema = z
  .object({
    version: z.literal(1),
    generatedBy: z.string().regex(/^ralphd-setup@/),
    planId: z.string().min(3),
    slices: z.array(sliceSchema).min(1),
    adaptations: z
      .array(
        z
          .object({
            timestamp: z.string().min(10),
            reason: z.string().min(5),
            changes: z.array(z.string().min(3)).min(1),
            approvedBy: z.literal("parent"),
          })
          .strict(),
      )
      .default([]),
  })
  .strict();

const validatorOutputSchema = z
  .object({
    status: z.enum(["PASS", "FAIL"]),
    reason: z.string().min(3),
  })
  .strict();

function arg(name: string): string {
  const idx = process.argv.indexOf(name);
  if (idx === -1 || idx + 1 >= process.argv.length) {
    console.error(JSON.stringify({ ok: false, error: `missing argument ${name}` }, null, 2));
    process.exit(2);
  }
  return process.argv[idx + 1]!;
}

function fail(error: string, details: string[] = []): never {
  console.error(JSON.stringify({ ok: false, error, details }, null, 2));
  process.exit(1);
}

async function validatePlan(): Promise<void> {
  const planPath = arg("--plan");
  const planText = await Bun.file(planPath).text();

  const missing = requiredPlanHeadings.filter((h) => {
    if (h === "# PRD:") {
      return !/^# PRD:\s+.+$/m.test(planText);
    }
    return !new RegExp(`^${escapeRegex(h)}$`, "m").test(planText);
  });
  if (missing.length > 0) {
    fail("plan heading validation failed", [
      ...missing.map((m) => `missing heading: ${m}`),
      "This plan does not match prd-creator format.",
      "Please regenerate with ~/.config/opencode/skills/prd-creator.",
    ]);
  }

  const requirementIds = planText.match(/\bR-\d{3}\b/g) ?? [];
  const sliceIds = planText.match(/\bS-\d{2}\b/g) ?? [];
  const acceptanceIds = planText.match(/\bAT-\d{3}\b/g) ?? [];
  const phaseIds = planText.match(/\bP-\d+\b/g) ?? [];

  const idErrors: string[] = [];
  if (requirementIds.length === 0) {
    idErrors.push("missing requirement IDs (expected R-001 style entries in section 5)");
  }
  if (sliceIds.length === 0) {
    idErrors.push("missing slice IDs (expected S-01 style entries in section 7)");
  }
  if (acceptanceIds.length === 0) {
    idErrors.push("missing acceptance test IDs (expected AT-001 style entries in section 8)");
  }
  if (phaseIds.length === 0) {
    idErrors.push("missing phase IDs (expected P-1 style entries in sections 9 and 10)");
  }

  if (idErrors.length > 0) {
    fail("plan ID anchor validation failed", [
      ...idErrors,
      "This plan does not match prd-creator format.",
      "Please regenerate with ~/.config/opencode/skills/prd-creator.",
    ]);
  }

  console.log(JSON.stringify({ ok: true, kind: "plan" }, null, 2));
}

async function validateSlices(): Promise<void> {
  const slicesPath = arg("--slices");
  let json: unknown;
  try {
    json = JSON.parse(await Bun.file(slicesPath).text());
  } catch {
    fail("invalid slices JSON", [slicesPath]);
  }

  const parsed = slicesSchema.safeParse(json);
  if (!parsed.success) {
    fail(
      "slices schema validation failed",
      parsed.error.issues.map((i) => `${i.path.join(".") || "root"}: ${i.message}`),
    );
  }

  const ids = new Set<string>();
  for (const slice of parsed.data.slices) {
    if (ids.has(slice.id)) {
      fail("duplicate slice id", [slice.id]);
    }
    ids.add(slice.id);
  }

  console.log(JSON.stringify({ ok: true, kind: "slices", slices: parsed.data.slices.length }, null, 2));
}

async function validateValidatorOutput(): Promise<void> {
  const inputPath = arg("--input");
  const raw = (await Bun.file(inputPath).text()).trim();

  const firstBrace = raw.indexOf("{");
  const lastBrace = raw.lastIndexOf("}");
  if (firstBrace === -1 || lastBrace === -1 || lastBrace < firstBrace) {
    fail("validator output did not contain JSON object", ["expected: {\"status\":\"PASS|FAIL\",\"reason\":\"...\"}"]);
  }

  const candidate = raw.slice(firstBrace, lastBrace + 1);
  let json: unknown;
  try {
    json = JSON.parse(candidate);
  } catch {
    fail("validator output JSON parse failed", [candidate.slice(0, 500)]);
  }

  const parsed = validatorOutputSchema.safeParse(json);
  if (!parsed.success) {
    fail(
      "validator output contract failed",
      parsed.error.issues.map((i) => `${i.path.join(".") || "root"}: ${i.message}`),
    );
  }

  console.log(JSON.stringify({ ok: true, ...parsed.data }, null, 2));
}

const command = process.argv[2];

if (command === "validate-plan") {
  await validatePlan();
} else if (command === "validate-slices") {
  await validateSlices();
} else if (command === "validate-validator-output") {
  await validateValidatorOutput();
} else {
  fail("unknown command", ["use: validate-plan | validate-slices | validate-validator-output"]);
}
