#!/usr/bin/env bun

import * as fs from "node:fs";
import * as path from "node:path";

function arg(name: string): string {
  const idx = process.argv.indexOf(name);
  if (idx === -1 || idx + 1 >= process.argv.length) {
    return "";
  }
  return process.argv[idx + 1] ?? "";
}

const portRaw = arg("--port");
const stateDirRaw = arg("--state-dir");
const port = Number.parseInt(portRaw || "3000", 10);
const stateDir = stateDirRaw ? path.resolve(stateDirRaw) : "";

if (!Number.isInteger(port) || port <= 0 || port > 65535) {
  console.error(`[ui-server] invalid --port: ${portRaw}`);
  process.exit(2);
}

type RunState = {
  planId?: string;
  phase?: string;
  currentSliceId?: string;
  currentStepId?: string;
  status?: string;
  lastFailureReason?: string;
  sessionId?: string;
  session_id?: string;
};

type SliceState = {
  id: string;
  title?: string;
  status?: string;
};

type DashboardSlice = {
  id: string;
  status: string;
};

type StepRun = {
  sliceId: string;
  stepId: string;
  stepType?: string;
  sessionId?: string;
  attempt?: number;
  startedAt?: string;
  finishedAt?: string;
  route?: string;
  output?: Record<string, unknown>;
};

type StepDetailEntry = {
  sliceId: string;
  attempt: number;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  route: string;
  output: Record<string, unknown>;
};

type DashboardState = {
  run: RunState;
  slices: DashboardSlice[];
  stepIds: string[];
  steps: Array<{ id: string; status: string; color: string }>;
  routes: Array<{ from: string; to: string }>;
  events: string[];
  steeringQueue: string[];
  blockedReason: string;
  session: { id: string; command: string };
  stepDetails: Record<
    string,
    {
      history: StepDetailEntry[];
      latestOutput: Record<string, unknown>;
      matchedRoute: string;
      logs: string[];
    }
  >;
};

type ControlAction = "pause" | "abort" | "retry" | "resume";

type PipelineRoute = {
  from: string;
  field: string;
  equals: string | number | boolean | null;
  goto: string;
};

type PipelineStep = {
  id: string;
  type: "script" | "agent";
  command?: string;
  prompt?: string;
  promptFile?: string;
  model?: string;
  agent?: string;
  outputSchema?: unknown;
  maxRetries?: number;
  routes?: PipelineRoute[];
};

type PresetEditorState = {
  steps: PipelineStep[];
  routes: PipelineRoute[];
  prompts: Record<string, string>;
  schemas: Record<string, string>;
  loadedPreset: string;
  dirty: boolean;
};

const presetsDirRaw = arg("--presets-dir");
const presetsDir = presetsDirRaw ? path.resolve(presetsDirRaw) : path.resolve(process.cwd(), "presets");
const editorState: PresetEditorState = {
  steps: [],
  routes: [],
  prompts: {},
  schemas: {},
  loadedPreset: "",
  dirty: false,
};

function safeReadJson<T>(filePath: string, fallback: T): T {
  if (!fs.existsSync(filePath)) {
    return fallback;
  }
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8")) as T;
  } catch {
    return fallback;
  }
}

function readRunState(): RunState {
  if (!stateDir) return {};
  return safeReadJson<RunState>(path.join(stateDir, "run.json"), {});
}

function runSessionId(run: RunState): string {
  return String(run.sessionId ?? run.session_id ?? "").trim();
}

function readEventsLines(): string[] {
  if (!stateDir) return [];
  const eventsPath = path.join(stateDir, "events.log");
  if (!fs.existsSync(eventsPath)) return [];
  try {
    return fs
      .readFileSync(eventsPath, "utf8")
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
  } catch {
    return [];
  }
}

function readSteeringQueue(): string[] {
  if (!stateDir) return [];
  const steeringPath = path.join(stateDir, "STEERING.md");
  if (!fs.existsSync(steeringPath)) return [];
  try {
    return fs
      .readFileSync(steeringPath, "utf8")
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .slice(-20);
  } catch {
    return [];
  }
}

function appendSteeringMessage(message: string): void {
  if (!stateDir) {
    throw new Error("missing state directory");
  }
  const steeringPath = path.join(stateDir, "STEERING.md");
  fs.mkdirSync(path.dirname(steeringPath), { recursive: true });
  fs.appendFileSync(steeringPath, `${message}\n`, "utf8");

  const eventsPath = path.join(stateDir, "events.log");
  const ts = new Date().toISOString().slice(11, 19);
  fs.appendFileSync(eventsPath, `${ts}  steering queued: ${message}\n`, "utf8");
}

function resolveOcCli(): string {
  const envPath = process.env.RALPHD_OC_CLI;
  if (envPath?.trim()) {
    return path.resolve(envPath);
  }
  return path.resolve(import.meta.dir, "..", "oc");
}

function runOcSessionAction(action: ControlAction, sessionId: string): { ok: boolean; output: string; error: string } {
  const ocCli = resolveOcCli();
  const args = [ocCli, "session", action, "--id", sessionId];
  try {
    const proc = Bun.spawnSync({
      cmd: args,
      cwd: process.cwd(),
      env: process.env,
      stdout: "pipe",
      stderr: "pipe",
    });
    const output = proc.stdout.toString().trim();
    const error = proc.stderr.toString().trim();
    return {
      ok: proc.exitCode === 0,
      output,
      error,
    };
  } catch (error) {
    return {
      ok: false,
      output: "",
      error: String(error),
    };
  }
}

function runOcInject(sessionId: string, message: string): { ok: boolean; output: string; error: string } {
  const ocCli = resolveOcCli();
  const args = [ocCli, "inject", "--session", sessionId, "--prompt", message];
  try {
    const proc = Bun.spawnSync({
      cmd: args,
      cwd: process.cwd(),
      env: process.env,
      stdout: "pipe",
      stderr: "pipe",
    });
    const output = proc.stdout.toString().trim();
    const error = proc.stderr.toString().trim();
    return {
      ok: proc.exitCode === 0,
      output,
      error,
    };
  } catch (error) {
    return {
      ok: false,
      output: "",
      error: String(error),
    };
  }
}

function updateRunForControl(action: ControlAction): RunState {
  if (!stateDir) {
    throw new Error("missing state directory");
  }
  const runPath = path.join(stateDir, "run.json");
  const run = safeReadJson<RunState>(runPath, {});
  const next: RunState = { ...run };
  if (action === "pause") {
    next.status = "blocked";
    next.phase = "blocked";
    next.lastFailureReason = "paused_by_dashboard";
    (next as Record<string, unknown>).message = "paused by dashboard control";
  } else if (action === "abort") {
    next.status = "blocked";
    next.phase = "blocked";
    next.lastFailureReason = "aborted_by_dashboard";
    (next as Record<string, unknown>).message = "aborted by dashboard control";
  } else if (action === "retry") {
    next.status = "running";
    next.phase = "running";
    (next as Record<string, unknown>).message = "retry requested by dashboard control";
    if (next.lastFailureReason === "paused_by_dashboard" || next.lastFailureReason === "aborted_by_dashboard") {
      next.lastFailureReason = "";
    }
  } else if (action === "resume") {
    next.status = "running";
    next.phase = "running";
    (next as Record<string, unknown>).message = "resumed by dashboard control";
    if (next.lastFailureReason === "paused_by_dashboard" || next.lastFailureReason === "aborted_by_dashboard") {
      next.lastFailureReason = "";
    }
  }
  (next as Record<string, unknown>).updatedAt = new Date().toISOString();
  atomicWriteFile(runPath, `${JSON.stringify(next, null, 2)}\n`);

  const eventsPath = path.join(stateDir, "events.log");
  const ts = new Date().toISOString().slice(11, 19);
  fs.appendFileSync(eventsPath, `${ts}  control ${action} requested from dashboard\n`, "utf8");
  return next;
}

function parseDurationMs(startedAt?: string, finishedAt?: string): number {
  if (!startedAt || !finishedAt) return 0;
  const startMs = Date.parse(startedAt);
  const finishMs = Date.parse(finishedAt);
  if (Number.isNaN(startMs) || Number.isNaN(finishMs)) return 0;
  return Math.max(0, finishMs - startMs);
}

function stepStatusColor(status: string): string {
  if (status === "passed") return "#16a34a";
  if (status === "failed") return "#dc2626";
  if (status === "running") return "#d97706";
  return "#6b7280";
}

function isValidPresetName(name: string): boolean {
  return /^[A-Za-z0-9._-]+$/.test(name);
}

function isValidStepId(stepId: string): boolean {
  return /^[A-Za-z0-9._-]+$/.test(stepId);
}

function ensureEditorStateValid(): string[] {
  const errors: string[] = [];
  const seen = new Set<string>();
  for (const step of editorState.steps) {
    if (!step.id || !isValidStepId(step.id)) {
      errors.push(`invalid step id: ${step.id || "<empty>"}`);
    }
    if (seen.has(step.id)) {
      errors.push(`duplicate step id: ${step.id}`);
    }
    seen.add(step.id);
  }

  for (const route of editorState.routes) {
    if (!route.from || !seen.has(route.from)) {
      errors.push(`route.from does not exist: ${route.from || "<empty>"}`);
    }
    const isSpecial = route.goto === "next" || route.goto === "repair" || route.goto === "complete" || route.goto === "blocked";
    if (!isSpecial && !seen.has(route.goto)) {
      errors.push(`route.goto does not exist: ${route.goto}`);
    }
  }

  return errors;
}

function atomicWriteFile(filePath: string, content: string): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  const fd = fs.openSync(tmp, "w", 0o644);
  try {
    fs.writeFileSync(fd, content, "utf8");
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, filePath);
}

function normalizeSchemaText(value: unknown): string {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return "";
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      return JSON.stringify(parsed, null, 2);
    } catch {
      throw new Error("invalid schema JSON");
    }
  }

  if (value === null || value === undefined) {
    return "";
  }

  return JSON.stringify(value, null, 2);
}

function buildFlowPreview() {
  const nodeIds = new Set(editorState.steps.map((step) => step.id));
  const nodes = editorState.steps.map((step) => ({ id: step.id, type: step.type }));
  const edges = editorState.routes.map((route, index) => {
    const toKnown = nodeIds.has(route.goto) || route.goto === "next" || route.goto === "repair" || route.goto === "complete" || route.goto === "blocked";
    return {
      id: `r${index}`,
      from: route.from,
      to: route.goto,
      label: `${route.field}=${String(route.equals)}`,
      valid: nodeIds.has(route.from) && toKnown,
    };
  });

  return { nodes, edges };
}

function parseRouteLike(input: unknown): PipelineRoute {
  const source = (input as Record<string, unknown> | null) ?? {};
  const from = String(source.from ?? "").trim();
  const field = String(source.field ?? "").trim();
  const goto = String(source.goto ?? "").trim();
  const equals = source.equals as string | number | boolean | null;

  if (!from || !field || !goto) {
    throw new Error("route requires from, field, and goto");
  }

  return { from, field, equals: equals ?? null, goto };
}

function setStepInState(stepId: string, patch: Partial<PipelineStep>): void {
  const idx = editorState.steps.findIndex((step) => step.id === stepId);
  if (idx === -1) throw new Error(`step not found: ${stepId}`);
  const next = { ...editorState.steps[idx], ...patch };
  editorState.steps[idx] = next;
}

function loadPresetFromDisk(presetName: string): void {
  const presetPath = path.join(presetsDir, presetName);
  const pipelinePath = path.join(presetPath, "pipeline.json");
  if (!fs.existsSync(pipelinePath)) {
    throw new Error(`preset not found: ${presetName}`);
  }

  const raw = JSON.parse(fs.readFileSync(pipelinePath, "utf8")) as {
    steps?: PipelineStep[];
    routes?: PipelineRoute[];
  };

  const steps = Array.isArray(raw.steps) ? raw.steps : [];
  const routes = Array.isArray(raw.routes) ? raw.routes : [];
  const prompts: Record<string, string> = {};
  const schemas: Record<string, string> = {};

  for (const step of steps) {
    const promptPath = typeof step.promptFile === "string" ? path.join(presetPath, step.promptFile) : "";
    if (promptPath && fs.existsSync(promptPath)) {
      prompts[step.id] = fs.readFileSync(promptPath, "utf8");
    } else if (typeof step.prompt === "string" && step.prompt) {
      prompts[step.id] = step.prompt;
    }

    if (step.outputSchema !== undefined) {
      if (typeof step.outputSchema === "string") {
        const schemaPath = path.join(presetPath, step.outputSchema);
        if (fs.existsSync(schemaPath)) {
          schemas[step.id] = normalizeSchemaText(fs.readFileSync(schemaPath, "utf8"));
        }
      } else {
        schemas[step.id] = normalizeSchemaText(step.outputSchema);
      }
    }
  }

  editorState.steps = steps.map((step) => ({ ...step }));
  editorState.routes = routes.map((route) => ({ ...route }));
  editorState.prompts = prompts;
  editorState.schemas = schemas;
  editorState.loadedPreset = presetName;
  editorState.dirty = false;
}

function savePresetToDisk(presetName: string): void {
  if (!isValidPresetName(presetName)) {
    throw new Error("invalid preset name");
  }

  const errors = ensureEditorStateValid();
  if (errors.length > 0) {
    throw new Error(errors.join("; "));
  }

  const presetPath = path.join(presetsDir, presetName);
  const promptsDir = path.join(presetPath, "prompts");
  const schemasDir = path.join(presetPath, "schemas");
  fs.mkdirSync(promptsDir, { recursive: true });
  fs.mkdirSync(schemasDir, { recursive: true });

  const steps = editorState.steps.map((step) => {
    let next: PipelineStep = { ...step };
    if (next.type === "agent") {
      const promptText = editorState.prompts[next.id] ?? "";
      if (promptText) {
        const withoutPrompt = { ...next, prompt: undefined };
        next = withoutPrompt;
        next.promptFile = `prompts/${next.id}.md`;
      }

      const schemaText = (editorState.schemas[next.id] ?? "").trim();
      if (schemaText) {
        const parsed = JSON.parse(schemaText) as unknown;
        next.outputSchema = parsed;
      }
    }
    return next;
  });

  const pipelineJson = JSON.stringify({ steps, routes: editorState.routes }, null, 2);
  atomicWriteFile(path.join(presetPath, "pipeline.json"), `${pipelineJson}\n`);

  for (const step of steps) {
    if (step.type !== "agent") continue;
    const promptText = editorState.prompts[step.id] ?? "";
    if (promptText) {
      atomicWriteFile(path.join(promptsDir, `${step.id}.md`), promptText.endsWith("\n") ? promptText : `${promptText}\n`);
    }
    const schemaText = (editorState.schemas[step.id] ?? "").trim();
    if (schemaText) {
      const pretty = `${JSON.stringify(JSON.parse(schemaText), null, 2)}\n`;
      atomicWriteFile(path.join(schemasDir, `${step.id}.json`), pretty);
    }
  }

  editorState.loadedPreset = presetName;
  editorState.dirty = false;
}

async function readRequestJson(req: Request): Promise<Record<string, unknown>> {
  const text = await req.text();
  if (!text.trim()) return {};
  const parsed = JSON.parse(text) as unknown;
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("request body must be an object");
  }
  return parsed as Record<string, unknown>;
}

function buildDashboardState(): DashboardState {
  const run = readRunState();
  const slicesJson = safeReadJson<{ slices?: SliceState[] }>(path.join(stateDir, "slices.json"), {});
  const slices = Array.isArray(slicesJson.slices)
    ? slicesJson.slices.map((slice) => ({
        id: String(slice.id ?? "").trim(),
        status: String(slice.status ?? "unknown"),
      }))
    : [];
  const events = readEventsLines();
  const steeringQueue = readSteeringQueue();

  const stepRunsByStep = new Map<string, StepRun[]>();
  const orderedStepIds: string[] = [];
  const routes: Array<{ from: string; to: string }> = [];
  let fallbackSessionId = "";

  const slicesRoot = path.join(stateDir, "slices");
  if (fs.existsSync(slicesRoot)) {
    for (const entry of fs.readdirSync(slicesRoot, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const sliceId = entry.name;
      const sliceDir = path.join(slicesRoot, sliceId);
      const runs = safeReadJson<Array<Record<string, unknown>>>(path.join(sliceDir, "runs.json"), []);
      for (const rawRun of runs) {
        const stepId = String(rawRun.stepId ?? "").trim();
        if (!stepId) continue;

        if (!orderedStepIds.includes(stepId)) {
          orderedStepIds.push(stepId);
        }

        const sessionId = String(rawRun.sessionId ?? rawRun.session_id ?? "").trim();
        if (!fallbackSessionId && sessionId) {
          fallbackSessionId = sessionId;
        }

        const mapped: StepRun = {
          sliceId,
          stepId,
          stepType: String(rawRun.stepType ?? ""),
          sessionId,
          attempt: Number(rawRun.attempt ?? 0),
          startedAt: String(rawRun.startedAt ?? ""),
          finishedAt: String(rawRun.finishedAt ?? ""),
          route: String(rawRun.route ?? ""),
          output: (rawRun.output as Record<string, unknown> | undefined) ?? {},
        };

        const bucket = stepRunsByStep.get(stepId) ?? [];
        bucket.push(mapped);
        stepRunsByStep.set(stepId, bucket);

        if (mapped.route) {
          routes.push({ from: stepId, to: mapped.route });
        }
      }
    }
  }

  const currentSessionId = String(run.sessionId ?? run.session_id ?? fallbackSessionId ?? "").trim();
  const blockedReason = run.status === "blocked"
    ? String((run as Record<string, unknown>).message ?? run.lastFailureReason ?? "pipeline blocked")
    : "";
  const stepIds = orderedStepIds.length > 0 ? orderedStepIds : [String(run.currentStepId ?? "")].filter(Boolean);
  const stepDetails: DashboardState["stepDetails"] = {};

  const steps = stepIds.map((stepId) => {
    const history = stepRunsByStep.get(stepId) ?? [];
    const latest = history[history.length - 1];
    const output = latest?.output ?? {};
    const outputStatus = String(output.status ?? "").toUpperCase();
    const outputExit = Number(output.exit_code ?? output.exitCode ?? 0);

    let status = "pending";
    if (run.status === "running" && run.currentStepId === stepId) {
      status = "running";
    } else if (outputStatus === "PASS" || outputExit === 0) {
      status = "passed";
    } else if (outputStatus === "FAIL" || outputExit !== 0) {
      status = "failed";
    }

    stepDetails[stepId] = {
      history: history.map((item) => ({
        sliceId: item.sliceId,
        attempt: item.attempt ?? 0,
        startedAt: item.startedAt ?? "",
        finishedAt: item.finishedAt ?? "",
        durationMs: parseDurationMs(item.startedAt, item.finishedAt),
        route: item.route ?? "",
        output: item.output ?? {},
      })),
      latestOutput: output,
      matchedRoute: latest?.route ?? "",
      logs: events.filter((line) => line.includes(` ${stepId}`)).slice(-20),
    };

    return {
      id: stepId,
      status,
      color: stepStatusColor(status),
    };
  });

  return {
    run,
    slices,
    stepIds,
    steps,
    routes,
    events: events.slice(-40),
    steeringQueue,
    blockedReason,
    session: {
      id: currentSessionId,
      command: currentSessionId ? `opencode session -s ${currentSessionId}` : "",
    },
    stepDetails,
  };
}

function dashboardHtml(): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>ralphd dashboard</title>
  <style>
    :root {
      --bg: #0b1220;
      --panel: #111827;
      --border: #1f2937;
      --text: #dbeafe;
      --muted: #93c5fd;
      --accent: #7dd3fc;
    }
    body { margin: 0; font-family: ui-sans-serif, system-ui, -apple-system, sans-serif; background: radial-gradient(circle at top, #111827, #0b1220); color: var(--text); }
    main { max-width: 1160px; margin: 24px auto; padding: 0 16px; }
    h1 { margin: 0 0 16px; font-size: 28px; }
    .grid { display: grid; gap: 14px; grid-template-columns: 280px 1fr 340px; align-items: start; }
    .card { background: var(--panel); border: 1px solid var(--border); border-radius: 10px; padding: 12px; }
    .title { margin: 0 0 8px; color: var(--muted); font-size: 13px; text-transform: uppercase; letter-spacing: 0.05em; }
    .row { display: flex; justify-content: space-between; gap: 8px; margin: 6px 0; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, monospace; }
    .pipeline { display: flex; flex-wrap: wrap; gap: 8px; }
    .node { border: 1px solid var(--border); border-left-width: 6px; border-radius: 8px; background: #0f172a; color: var(--text); padding: 8px 10px; cursor: pointer; }
    .node:hover { border-color: var(--accent); }
    .edge-list, .slice-list, .log-list, .history-list { margin: 0; padding: 0; list-style: none; }
    .edge-list li, .slice-list li, .log-list li, .history-list li { border-bottom: 1px dashed #233047; padding: 6px 0; }
    .slice-status { display: inline-block; min-width: 88px; text-align: center; padding: 2px 8px; border-radius: 999px; background: #1e293b; }
    pre { margin: 8px 0 0; max-height: 260px; overflow: auto; background: #0f172a; border: 1px solid #1f2937; border-radius: 8px; padding: 10px; }
    button.copy { border: 1px solid var(--border); background: #0f172a; color: var(--text); border-radius: 8px; padding: 6px 10px; cursor: pointer; }
    @media (max-width: 980px) { .grid { grid-template-columns: 1fr; } }
  </style>
</head>
<body>
  <main>
    <h1>ralphd live dashboard</h1>
    <div class="grid">
      <section class="card" id="slice-sidebar">
        <h2 class="title">Slices</h2>
        <ul class="slice-list" id="slice-list"></ul>
      </section>

      <section class="card">
        <h2 class="title">Pipeline Graph</h2>
        <div class="row mono"><span>plan</span><span id="run-plan">-</span></div>
        <div class="row mono"><span>phase</span><span id="run-phase">-</span></div>
        <div class="row mono"><span>active</span><span id="run-current">-</span></div>
        <div class="pipeline" id="pipeline-graph"></div>
        <h3 class="title" style="margin-top: 12px;">Routes</h3>
        <ul class="edge-list mono" id="edge-list"></ul>
      </section>

      <section class="card" id="step-detail">
        <h2 class="title">Step Drill-Down</h2>
        <div class="row mono"><span>step</span><span id="detail-step">-</span></div>
        <div class="row mono"><span>matched route</span><span id="detail-route">-</span></div>
        <h3 class="title">Run History</h3>
        <ul class="history-list mono" id="detail-history"></ul>
        <h3 class="title">Latest Output</h3>
        <pre class="mono" id="detail-output">{}</pre>
        <h3 class="title">Logs</h3>
        <ul class="log-list mono" id="detail-logs"></ul>
      </section>
    </div>

    <section class="card" id="session-info" style="margin-top: 14px;">
      <h2 class="title">Session Info</h2>
      <div class="row mono"><span>session id</span><span id="session-id">-</span></div>
      <div class="row mono"><span>command</span><span id="session-command">-</span></div>
      <button class="copy" id="session-copy" type="button">Copy session command</button>
    </section>

    <section class="card" id="steering-panel" style="margin-top: 14px;">
      <h2 class="title">Steering Panel</h2>
      <textarea id="steering-input" rows="3" class="mono" placeholder="Type steering message"></textarea>
      <div class="row" style="margin-top: 8px;">
        <button class="copy" id="steering-queue" type="button">Queue Message</button>
        <span id="steering-status" class="mono">-</span>
      </div>
      <h3 class="title" style="margin-top: 12px;">Queued Messages</h3>
      <ul class="log-list mono" id="steering-list"></ul>
    </section>

    <section class="card" id="controls-panel" style="margin-top: 14px;">
      <h2 class="title">Controls</h2>
      <div class="row">
        <button class="copy" id="control-pause" type="button">Pause</button>
        <button class="copy" id="control-abort" type="button">Abort</button>
      </div>
      <div class="row" style="margin-top: 8px;">
        <button class="copy" id="control-retry" type="button">Retry</button>
        <button class="copy" id="control-resume" type="button">Resume</button>
      </div>
      <div class="row mono" style="margin-top: 10px;"><span>blocked reason</span><span id="blocked-reason">-</span></div>
      <div class="row mono"><span>control status</span><span id="control-status">-</span></div>
    </section>
  </main>

  <script>
    let selectedStep = "";

    function byId(id) {
      return document.getElementById(id);
    }

    function renderStepDetail(state, stepId) {
      const detail = (state.stepDetails && state.stepDetails[stepId]) || { history: [], latestOutput: {}, matchedRoute: "", logs: [] };
      byId("detail-step").textContent = stepId || "-";
      byId("detail-route").textContent = detail.matchedRoute || "-";

      const historyList = byId("detail-history");
      historyList.innerHTML = "";
      if (!detail.history || detail.history.length === 0) {
        const li = document.createElement("li");
        li.textContent = "no runs";
        historyList.appendChild(li);
      } else {
        for (const item of detail.history) {
          const li = document.createElement("li");
          li.textContent = "slice " + item.sliceId + " attempt " + item.attempt + " duration " + item.durationMs + "ms route " + (item.route || "-");
          historyList.appendChild(li);
        }
      }

      byId("detail-output").textContent = JSON.stringify(detail.latestOutput || {}, null, 2);

      const logs = byId("detail-logs");
      logs.innerHTML = "";
      const lines = (detail.logs || []).slice(-12);
      if (lines.length === 0) {
        const li = document.createElement("li");
        li.textContent = "no logs";
        logs.appendChild(li);
      } else {
        for (const line of lines) {
          const li = document.createElement("li");
          li.textContent = line;
          logs.appendChild(li);
        }
      }
    }

    function render(state) {
      byId("run-plan").textContent = (state.run && state.run.planId) || "-";
      byId("run-phase").textContent = (state.run && state.run.phase) || "-";
      const current = ((state.run && state.run.currentSliceId) || "-") + " / " + ((state.run && state.run.currentStepId) || "-");
      byId("run-current").textContent = current;

      const graph = byId("pipeline-graph");
      graph.innerHTML = "";
      for (const step of state.steps || []) {
        const button = document.createElement("button");
        button.className = "node mono";
        button.type = "button";
        button.dataset.stepId = step.id;
        button.style.borderLeftColor = step.color;
        button.textContent = step.id + " [" + step.status + "]";
        graph.appendChild(button);
      }

      const edgeList = byId("edge-list");
      edgeList.innerHTML = "";
      for (const route of state.routes || []) {
        const li = document.createElement("li");
        li.textContent = route.from + " -> " + route.to;
        edgeList.appendChild(li);
      }
      if ((state.routes || []).length === 0) {
        const li = document.createElement("li");
        li.textContent = "no routes yet";
        edgeList.appendChild(li);
      }

      const slices = byId("slice-list");
      slices.innerHTML = "";
      for (const slice of state.slices || []) {
        const li = document.createElement("li");
        const left = document.createElement("span");
        left.textContent = slice.id + (slice.title ? " - " + slice.title : "");
        const right = document.createElement("span");
        right.className = "slice-status mono";
        right.textContent = slice.status || "unknown";
        li.appendChild(left);
        li.appendChild(right);
        slices.appendChild(li);
      }

      byId("session-id").textContent = (state.session && state.session.id) || "-";
      byId("session-command").textContent = (state.session && state.session.command) || "-";
      byId("blocked-reason").textContent = (state.blockedReason && state.blockedReason.trim()) || "-";

      const steeringList = byId("steering-list");
      steeringList.innerHTML = "";
      const queue = Array.isArray(state.steeringQueue) ? state.steeringQueue : [];
      if (queue.length === 0) {
        const li = document.createElement("li");
        li.textContent = "<empty>";
        steeringList.appendChild(li);
      } else {
        for (const line of queue.slice(-8)) {
          const li = document.createElement("li");
          li.textContent = line;
          steeringList.appendChild(li);
        }
      }

      if (!selectedStep) {
        selectedStep = (state.stepIds && state.stepIds[0]) || "";
      }
      if (selectedStep && (!state.stepDetails || !state.stepDetails[selectedStep])) {
        selectedStep = (state.stepIds && state.stepIds[0]) || "";
      }
      renderStepDetail(state, selectedStep);
    }

    async function refresh() {
      const response = await fetch("/api/dashboard-state", { cache: "no-store" });
      if (!response.ok) return;
      const state = await response.json();
      render(state);
    }

    byId("pipeline-graph").addEventListener("click", (event) => {
      const target = event.target;
      if (!target || !target.dataset || !target.dataset.stepId) return;
      selectedStep = target.dataset.stepId;
      refresh();
    });

    byId("session-copy").addEventListener("click", async () => {
      const command = byId("session-command").textContent || "";
      if (!command || command === "-") return;
      try {
        await navigator.clipboard.writeText(command);
      } catch {
        const input = document.createElement("input");
        input.value = command;
        document.body.appendChild(input);
        input.select();
        document.execCommand("copy");
        input.remove();
      }
    });

    async function runControl(action) {
      const sessionId = (byId("session-id").textContent || "").trim();
      if (!sessionId || sessionId === "-") {
        byId("control-status").textContent = "missing session id";
        return;
      }
      const response = await fetch("/api/controls/" + action, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ sessionId: sessionId }),
      });
      const payload = await response.json();
      byId("control-status").textContent = payload.ok ? (action + " requested") : ("control failed: " + (payload.error || "unknown"));
      refresh();
    }

    async function queueSteering() {
      const input = byId("steering-input");
      const message = (input.value || "").trim();
      if (!message) {
        byId("steering-status").textContent = "message required";
        return;
      }
      const response = await fetch("/api/steering", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message: message }),
      });
      const payload = await response.json();
      byId("steering-status").textContent = payload.ok ? "queued" : ("queue failed: " + (payload.error || "unknown"));
      if (payload.ok) {
        input.value = "";
      }
      refresh();
    }

    byId("control-pause").addEventListener("click", () => runControl("pause"));
    byId("control-abort").addEventListener("click", () => runControl("abort"));
    byId("control-retry").addEventListener("click", () => runControl("retry"));
    byId("control-resume").addEventListener("click", () => runControl("resume"));
    byId("steering-queue").addEventListener("click", queueSteering);

    setInterval(refresh, 500);
    const stream = new EventSource("/events");
    stream.onmessage = () => {
      refresh();
    };

    refresh();
  </script>
</body>
</html>`;
}

function presetEditorHtml(): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>ralphd preset editor</title>
  <style>
    :root { --bg: #0f172a; --panel: #111827; --border: #243247; --text: #e2e8f0; --muted: #9fb3c8; }
    body { margin: 0; background: radial-gradient(circle at top, #132238, #0f172a); color: var(--text); font-family: ui-sans-serif, system-ui, sans-serif; }
    main { max-width: 1200px; margin: 24px auto; padding: 0 16px; }
    .grid { display: grid; gap: 12px; grid-template-columns: 1fr 1fr 1fr; }
    .card { border: 1px solid var(--border); border-radius: 10px; background: var(--panel); padding: 12px; }
    h1 { margin: 0 0 12px; }
    h2 { margin: 0 0 8px; color: var(--muted); font-size: 13px; text-transform: uppercase; }
    label { display: block; margin-top: 8px; color: var(--muted); font-size: 12px; }
    input, select, textarea, button { width: 100%; box-sizing: border-box; margin-top: 4px; border: 1px solid #304763; border-radius: 8px; background: #0b1220; color: var(--text); padding: 8px; }
    button { cursor: pointer; }
    ul { list-style: none; padding: 0; margin: 8px 0 0; }
    li { border-bottom: 1px dashed #304763; padding: 6px 0; }
    .row { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
    pre { background: #0b1220; border: 1px solid #304763; border-radius: 8px; padding: 10px; overflow: auto; }
    @media (max-width: 980px) { .grid { grid-template-columns: 1fr; } }
  </style>
</head>
<body>
  <main>
    <h1>ralphd preset editor</h1>
    <div class="grid">
      <section class="card">
        <h2>Visual Step Editor</h2>
        <div class="row">
          <div>
            <label for="step-id">Step id</label>
            <input id="step-id" />
          </div>
          <div>
            <label for="step-type">Step type</label>
            <select id="step-type"><option value="script">script</option><option value="agent">agent</option></select>
          </div>
        </div>
        <button id="add-step" type="button">Add Step</button>
        <ul id="step-list"></ul>
      </section>

      <section class="card">
        <h2>Prompt and Schema Editor</h2>
        <label for="step-select">Step</label>
        <select id="step-select"></select>
        <label for="model-select">Model</label>
        <select id="model-select"><option value="">default</option><option value="anthropic/claude-sonnet-4">anthropic/claude-sonnet-4</option><option value="anthropic/claude-opus-4">anthropic/claude-opus-4</option></select>
        <label for="agent-select">Agent</label>
        <select id="agent-select"><option value="">default</option><option value="default">default</option><option value="code-review">code-review</option></select>
        <label for="prompt-editor">Prompt</label>
        <textarea id="prompt-editor" rows="6"></textarea>
        <label for="schema-editor">Output Schema</label>
        <textarea id="schema-editor" rows="6"></textarea>
      </section>

      <section class="card">
        <h2>Route Editor</h2>
        <label for="route-from-step">From step</label>
        <select id="route-from-step"></select>
        <label for="route-field">Field</label>
        <input id="route-field" value="status" />
        <label for="route-equals">Equals</label>
        <input id="route-equals" value="PASS" />
        <label for="route-goto-step">Goto</label>
        <select id="route-goto-step"></select>
        <button id="add-route" type="button">Add Route</button>
        <ul id="route-list"></ul>
      </section>
    </div>

    <section class="card" style="margin-top: 12px;">
      <h2>Flow Preview</h2>
      <pre id="flow-preview">{}</pre>
    </section>

    <section class="card" style="margin-top: 12px;">
      <h2>Save and Load</h2>
      <div class="row">
        <div>
          <label for="preset-name">Preset name</label>
          <input id="preset-name" />
        </div>
        <div>
          <label for="load-name">Load preset</label>
          <input id="load-name" />
        </div>
      </div>
      <div class="row">
        <button id="save-preset" type="button">Save Preset</button>
        <button id="load-preset" type="button">Load Preset</button>
      </div>
      <pre id="save-status">idle</pre>
    </section>

    <script>
      async function refreshEditorState() {
        const state = await (await fetch('/api/preset-editor/state', { cache: 'no-store' })).json();
        const stepList = document.getElementById('step-list');
        const stepSelect = document.getElementById('step-select');
        const routeFrom = document.getElementById('route-from-step');
        const routeGoto = document.getElementById('route-goto-step');
        const routeList = document.getElementById('route-list');
        stepList.innerHTML = '';
        stepSelect.innerHTML = '';
        routeFrom.innerHTML = '';
        routeGoto.innerHTML = '';
        routeList.innerHTML = '';
        for (const step of state.steps || []) {
          const li = document.createElement('li');
          li.textContent = step.id + ' [' + step.type + ']';
          stepList.appendChild(li);
          const optA = document.createElement('option'); optA.value = step.id; optA.textContent = step.id; stepSelect.appendChild(optA);
          const optB = document.createElement('option'); optB.value = step.id; optB.textContent = step.id; routeFrom.appendChild(optB);
          const optC = document.createElement('option'); optC.value = step.id; optC.textContent = step.id; routeGoto.appendChild(optC);
        }
        for (const special of ['next','repair','complete','blocked']) {
          const opt = document.createElement('option'); opt.value = special; opt.textContent = special; routeGoto.appendChild(opt);
        }
        for (const route of state.routes || []) {
          const li = document.createElement('li');
          li.textContent = route.from + ' if ' + route.field + '=' + String(route.equals) + ' -> ' + route.goto;
          routeList.appendChild(li);
        }
        const flow = await (await fetch('/api/preset-editor/flow', { cache: 'no-store' })).json();
        document.getElementById('flow-preview').textContent = JSON.stringify(flow, null, 2);
      }

      document.getElementById('add-step').addEventListener('click', async () => {
        const id = document.getElementById('step-id').value;
        const type = document.getElementById('step-type').value;
        await fetch('/api/preset-editor/steps', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id, type }) });
        await refreshEditorState();
      });

      document.getElementById('add-route').addEventListener('click', async () => {
        const from = document.getElementById('route-from-step').value;
        const field = document.getElementById('route-field').value;
        const equals = document.getElementById('route-equals').value;
        const goto = document.getElementById('route-goto-step').value;
        await fetch('/api/preset-editor/routes', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ from, field, equals, goto }) });
        await refreshEditorState();
      });

      document.getElementById('step-select').addEventListener('change', async (event) => {
        const stepId = event.target.value;
        const state = await (await fetch('/api/preset-editor/state', { cache: 'no-store' })).json();
        document.getElementById('model-select').value = (state.steps.find((x) => x.id === stepId)?.model) || '';
        document.getElementById('agent-select').value = (state.steps.find((x) => x.id === stepId)?.agent) || '';
        document.getElementById('prompt-editor').value = state.prompts[stepId] || '';
        document.getElementById('schema-editor').value = state.schemas[stepId] || '';
      });

      async function persistStepEditors() {
        const stepId = document.getElementById('step-select').value;
        if (!stepId) return;
        await fetch('/api/preset-editor/steps/' + encodeURIComponent(stepId), {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            model: document.getElementById('model-select').value,
            agent: document.getElementById('agent-select').value,
            prompt: document.getElementById('prompt-editor').value,
            outputSchema: document.getElementById('schema-editor').value,
          })
        });
      }

      document.getElementById('model-select').addEventListener('change', persistStepEditors);
      document.getElementById('agent-select').addEventListener('change', persistStepEditors);
      document.getElementById('prompt-editor').addEventListener('input', persistStepEditors);
      document.getElementById('schema-editor').addEventListener('input', persistStepEditors);

      document.getElementById('save-preset').addEventListener('click', async () => {
        const presetName = document.getElementById('preset-name').value;
        const response = await fetch('/api/preset-editor/save', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ presetName }) });
        const payload = await response.json();
        document.getElementById('save-status').textContent = JSON.stringify(payload, null, 2);
      });

      document.getElementById('load-preset').addEventListener('click', async () => {
        const presetName = document.getElementById('load-name').value;
        const response = await fetch('/api/preset-editor/load', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ presetName }) });
        const payload = await response.json();
        document.getElementById('save-status').textContent = JSON.stringify(payload, null, 2);
        await refreshEditorState();
      });

      refreshEditorState();
    </script>
  </main>
</body>
</html>`;
}

const server = Bun.serve({
  port,
  async fetch(req) {
    const url = new URL(req.url);
    const pathname = url.pathname;

    if (pathname === "/api/preset-editor/state") {
      return Response.json({
        steps: editorState.steps,
        routes: editorState.routes,
        prompts: editorState.prompts,
        schemas: editorState.schemas,
        loadedPreset: editorState.loadedPreset,
        dirty: editorState.dirty,
      });
    }

    if (pathname === "/api/preset-editor/flow") {
      return Response.json(buildFlowPreview());
    }

    if (pathname === "/api/preset-editor/steps" && req.method === "POST") {
      try {
        const body = await readRequestJson(req);
        const id = String(body.id ?? "").trim();
        const typeRaw = String(body.type ?? "script").trim();
        const type: PipelineStep["type"] = typeRaw === "agent" ? "agent" : "script";
        if (!id || !isValidStepId(id)) {
          return Response.json({ ok: false, error: "invalid step id" }, { status: 400 });
        }
        if (editorState.steps.some((step) => step.id === id)) {
          return Response.json({ ok: false, error: `duplicate step id: ${id}` }, { status: 409 });
        }
        editorState.steps.push({ id, type, routes: [] });
        editorState.dirty = true;
        return Response.json({ ok: true, step: { id, type } });
      } catch (error) {
        return Response.json({ ok: false, error: String(error) }, { status: 400 });
      }
    }

    if (pathname.startsWith("/api/preset-editor/steps/") && req.method === "PUT") {
      try {
        const stepId = decodeURIComponent(pathname.slice("/api/preset-editor/steps/".length));
        const body = await readRequestJson(req);
        const patch: Partial<PipelineStep> = {};
        if (body.model !== undefined) patch.model = String(body.model || "");
        if (body.agent !== undefined) patch.agent = String(body.agent || "");
        setStepInState(stepId, patch);

        if (body.prompt !== undefined) {
          editorState.prompts[stepId] = String(body.prompt ?? "");
        }
        if (body.outputSchema !== undefined) {
          const normalized = normalizeSchemaText(body.outputSchema);
          editorState.schemas[stepId] = normalized;
        }

        editorState.dirty = true;
        return Response.json({ ok: true });
      } catch (error) {
        return Response.json({ ok: false, error: String(error) }, { status: 400 });
      }
    }

    if (pathname === "/api/preset-editor/reorder-steps" && req.method === "PUT") {
      try {
        const body = await readRequestJson(req);
        const ids = Array.isArray(body.ids) ? body.ids.map((id) => String(id)) : [];
        if (ids.length !== editorState.steps.length) {
          return Response.json({ ok: false, error: "ids length mismatch" }, { status: 400 });
        }
        const byId = new Map(editorState.steps.map((step) => [step.id, step]));
        const reordered: PipelineStep[] = [];
        for (const id of ids) {
          const step = byId.get(id);
          if (!step) {
            return Response.json({ ok: false, error: `unknown step id: ${id}` }, { status: 400 });
          }
          reordered.push(step);
        }
        editorState.steps = reordered;
        editorState.dirty = true;
        return Response.json({ ok: true });
      } catch (error) {
        return Response.json({ ok: false, error: String(error) }, { status: 400 });
      }
    }

    if (pathname === "/api/preset-editor/routes" && req.method === "POST") {
      try {
        const body = await readRequestJson(req);
        const route = parseRouteLike(body);
        editorState.routes.push(route);
        editorState.dirty = true;
        return Response.json({ ok: true, route });
      } catch (error) {
        return Response.json({ ok: false, error: String(error) }, { status: 400 });
      }
    }

    if (pathname === "/api/preset-editor/reorder-routes" && req.method === "PUT") {
      try {
        const body = await readRequestJson(req);
        const routes = Array.isArray(body.routes) ? body.routes.map((item) => parseRouteLike(item)) : [];
        if (routes.length !== editorState.routes.length) {
          return Response.json({ ok: false, error: "routes length mismatch" }, { status: 400 });
        }
        editorState.routes = routes;
        editorState.dirty = true;
        return Response.json({ ok: true });
      } catch (error) {
        return Response.json({ ok: false, error: String(error) }, { status: 400 });
      }
    }

    if (pathname === "/api/preset-editor/save" && req.method === "POST") {
      try {
        const body = await readRequestJson(req);
        const presetName = String(body.presetName ?? "").trim();
        savePresetToDisk(presetName);
        return Response.json({ ok: true, presetName, presetPath: path.join(presetsDir, presetName) });
      } catch (error) {
        return Response.json({ ok: false, error: String(error) }, { status: 400 });
      }
    }

    if (pathname === "/api/preset-editor/load" && req.method === "POST") {
      try {
        const body = await readRequestJson(req);
        const presetName = String(body.presetName ?? "").trim();
        loadPresetFromDisk(presetName);
        return Response.json({ ok: true, presetName });
      } catch (error) {
        return Response.json({ ok: false, error: String(error) }, { status: 400 });
      }
    }

    if (pathname === "/health") {
      return Response.json({ status: "ok", port });
    }

    if (pathname === "/api/steering" && req.method === "POST") {
      try {
        const body = await readRequestJson(req);
        const message = String(body.message ?? "").trim();
        if (!message) {
          return Response.json({ ok: false, error: "message is required" }, { status: 400 });
        }

        const run = readRunState();
        const sessionId = runSessionId(run);
        const injectResult = sessionId ? runOcInject(sessionId, message) : { ok: false, output: "", error: "no active session" };
        appendSteeringMessage(message);

        if (sessionId && !injectResult.ok) {
          return Response.json(
            {
              ok: false,
              error: injectResult.error || "failed to inject steering into active session",
              message,
              fallbackQueued: true,
              sessionId,
            },
            { status: 502 },
          );
        }

        return Response.json({
          ok: true,
          message,
          injected: Boolean(sessionId),
          fallbackQueued: true,
          sessionId,
        });
      } catch (error) {
        return Response.json({ ok: false, error: String(error) }, { status: 400 });
      }
    }

    if (pathname.startsWith("/api/controls/") && req.method === "POST") {
      try {
        const action = pathname.slice("/api/controls/".length);
        if (action !== "pause" && action !== "abort" && action !== "retry" && action !== "resume") {
          return Response.json({ ok: false, error: `unsupported control action: ${action}` }, { status: 404 });
        }
        const body = await readRequestJson(req);
        const sessionId = String(body.sessionId ?? "").trim();
        if (!sessionId) {
          return Response.json({ ok: false, error: "sessionId is required" }, { status: 400 });
        }

        const run = readRunState();
        const activeSessionId = runSessionId(run);
        if (activeSessionId && activeSessionId !== sessionId) {
          return Response.json(
            {
              ok: false,
              error: `sessionId mismatch: active session is ${activeSessionId}`,
              activeSessionId,
            },
            { status: 409 },
          );
        }

        const ocResult = runOcSessionAction(action, sessionId);
        if (!ocResult.ok) {
          return Response.json(
            {
              ok: false,
              error: ocResult.error || `failed to execute session ${action}`,
            },
            { status: 502 },
          );
        }

        const nextRun = updateRunForControl(action);

        return Response.json({
          ok: true,
          action,
          sessionId,
          run: nextRun,
          oc: {
            ok: ocResult.ok,
            output: ocResult.output,
            error: ocResult.error,
          },
        });
      } catch (error) {
        return Response.json({ ok: false, error: String(error) }, { status: 400 });
      }
    }

    if (pathname === "/api/dashboard-state") {
      return Response.json(buildDashboardState());
    }

    if (pathname === "/events") {
      let lastLength = 0;
      let timer: ReturnType<typeof setInterval> | undefined;

      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          const send = (payload: unknown) => {
            const line = `data: ${JSON.stringify(payload)}\n\n`;
            controller.enqueue(new TextEncoder().encode(line));
          };

          timer = setInterval(() => {
            const lines = readEventsLines();
            if (lines.length !== lastLength) {
              const fresh = lines.slice(lastLength);
              lastLength = lines.length;
              send({ type: "events", lines: fresh, ts: Date.now() });
            }
          }, 400);
        },
        cancel() {
          if (timer) clearInterval(timer);
        },
      });

      return new Response(stream, {
        headers: {
          "content-type": "text/event-stream",
          "cache-control": "no-cache",
          connection: "keep-alive",
        },
      });
    }

    if (pathname === "/preset-editor") {
      return new Response(presetEditorHtml(), {
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }

    if (pathname === "/dashboard" || pathname === "/") {
      return new Response(dashboardHtml(), {
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }

    return new Response("not found", { status: 404 });
  },
});

console.log(`[ui-server] listening on http://127.0.0.1:${server.port}`);
