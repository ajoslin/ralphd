#!/usr/bin/env bun

import { createCliRenderer } from "@opentui/core";
import { createRoot, useKeyboard } from "@opentui/react";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

type RunState = {
  planId: string;
  phase: string;
  currentSliceId: string;
  attemptInSlice: number;
  stagnationCount: number;
  lastFailureClass: string;
  lastFailureReason: string;
  updatedAt: string;
  createdAt: string;
};

type GateStatus = "pending" | "pass" | "fail" | "skipped";

type LogEntry = {
  id: number;
  source: "engine" | "event" | "system";
  text: string;
};

type UiArgs = {
  projectDir: string;
  planInput: string;
  passthrough: string[];
};

function phaseFamily(phase: string): "cool" | "warm" {
  if (["code_review_gate", "counterexample_gate", "adapt", "done", "failed"].includes(phase)) {
    return "warm";
  }
  return "cool";
}

function playTransitionSound(fromPhase: string, toPhase: string): void {
  const fromFamily = phaseFamily(fromPhase);
  const toFamily = phaseFamily(toPhase);
  const pulses = fromFamily !== toFamily ? 3 : 1;
  for (let i = 0; i < pulses; i += 1) {
    process.stdout.write("\u0007");
  }
}

function fail(message: string): never {
  console.error(`[ralphd-ui][ERROR] ${message}`);
  process.exit(2);
}

function slugify(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+/, "")
    .replace(/-+$/, "")
    .replace(/-+/g, "-");
}

function parseArgs(argv: string[]): UiArgs {
  let projectDir = "";
  let planInput = "";
  const passthrough: string[] = [];

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--project-dir") {
      const next = argv[i + 1];
      if (!next) {
        fail("missing value for --project-dir");
      }
      projectDir = next;
      i += 1;
      continue;
    }
    if (arg === "--plan") {
      const next = argv[i + 1];
      if (!next) {
        fail("missing value for --plan");
      }
      planInput = next;
      i += 1;
      continue;
    }
    passthrough.push(arg);
  }

  if (!projectDir) {
    fail("missing --project-dir");
  }
  if (!planInput) {
    fail("missing --plan");
  }

  return { projectDir, planInput, passthrough };
}

function resolvePlanPath(projectDir: string, planInput: string): string {
  if (path.isAbsolute(planInput)) {
    return planInput;
  }
  return path.join(projectDir, planInput);
}

function computePlanId(projectDir: string, planPath: string): string {
  const basename = path.basename(planPath, ".md");
  const slug = slugify(basename);
  const planText = fs.readFileSync(planPath, "utf8");
  const hash = createHash("sha256")
    .update(`${projectDir}\n${planPath}\n${planText}`)
    .digest("hex")
    .slice(0, 10);
  return `${slug}--${hash}`;
}

function readJson<T>(filePath: string): T | null {
  if (!fs.existsSync(filePath)) {
    return null;
  }
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8")) as T;
  } catch {
    return null;
  }
}

function formatDuration(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  return `${hrs.toString().padStart(2, "0")}:${mins.toString().padStart(2, "0")}:${secs
    .toString()
    .padStart(2, "0")}`;
}

function parseEventGate(gates: Record<string, GateStatus>, event: string): Record<string, GateStatus> {
  const next = { ...gates };
  if (event.includes("attempt") && event.includes("started for")) {
    next.llm = "pending";
    next.det = "pending";
    next.review = "pending";
    next.counter = "pending";
    return next;
  }

  if (event.includes("llm validate passed")) next.llm = "pass";
  if (event.includes("llm validate failed")) next.llm = "fail";
  if (event.includes("deterministic validation passed")) next.det = "pass";
  if (event.includes("deterministic validation failed")) next.det = "fail";
  if (event.includes("code review gate passed")) next.review = "pass";
  if (event.includes("code review gate failed")) next.review = "fail";
  if (event.includes("counterexample gate passed")) next.counter = "pass";
  if (event.includes("counterexample gate failed") || event.includes("counterexample gate contract violation")) {
    next.counter = "fail";
  }
  return next;
}

function App(props: {
  projectDir: string;
  planInput: string;
  runJsonPath: string;
  eventsPath: string;
  steeringPath: string;
  repoRoot: string;
  passthroughArgs: string[];
}) {
  const [runState, setRunState] = useState<RunState | null>(null);
  const [gates, setGates] = useState<Record<string, GateStatus>>({
    llm: "pending",
    det: "pending",
    review: "pending",
    counter: "pending",
  });
  const [steeringDraft, setSteeringDraft] = useState("");
  const [steeringQueuePreview, setSteeringQueuePreview] = useState<string[]>([]);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [childExitCode, setChildExitCode] = useState<number | null>(null);
  const [phaseStartedAt, setPhaseStartedAt] = useState<number>(Date.now());
  const [animTick, setAnimTick] = useState<number>(0);
  const [compactMode, setCompactMode] = useState<boolean>(false);
  const startAtRef = useRef<number>(Date.now());
  const lastEventLineRef = useRef<number>(0);
  const logIdRef = useRef<number>(0);
  const childRef = useRef<Bun.Subprocess | null>(null);

  const pushLog = useCallback((source: LogEntry["source"], text: string) => {
    setLogs((prev) => {
      const line = text.replace(/\u001b\[[0-9;]*m/g, "").trimEnd();
      if (!line) {
        return prev;
      }
      const next = [...prev, { id: logIdRef.current++, source, text: line }];
      return next.length > 800 ? next.slice(next.length - 800) : next;
    });
  }, []);

  const submitSteering = useCallback(() => {
    const content = steeringDraft.trim();
    if (!content) {
      return;
    }
    if (content === ":compact") {
      setCompactMode((prev) => {
        const next = !prev;
        pushLog("system", `[ui] mode: ${next ? "compact" : "expanded"}`);
        return next;
      });
      setSteeringDraft("");
      return;
    }
    fs.mkdirSync(path.dirname(props.steeringPath), { recursive: true });
    fs.appendFileSync(props.steeringPath, `${content}\n`, "utf8");
    pushLog("system", `[steer] queued: ${content}`);
    setSteeringDraft("");
  }, [props.steeringPath, pushLog, steeringDraft]);

  useKeyboard(
    (key) => {
      const keyName = (key.name ?? "").toLowerCase();
      const isCtrlC = Boolean((key as { ctrl?: boolean }).ctrl) && keyName === "c";
      if (isCtrlC || keyName === "q") {
        childRef.current?.kill();
        process.exit(0);
      }
      if (keyName === "c") {
        setCompactMode((prev) => {
          const next = !prev;
          pushLog("system", `[ui] mode: ${next ? "compact" : "expanded"}`);
          return next;
        });
      }
      if (keyName === "enter") {
        submitSteering();
      }
    },
    { release: false },
  );

  useEffect(() => {
    const cmd = [
      path.join(props.repoRoot, "ralphd.sh"),
      "--plain",
      "--project-dir",
      props.projectDir,
      "--plan",
      props.planInput,
      ...props.passthroughArgs,
    ];

    const child = Bun.spawn({
      cmd,
      cwd: props.repoRoot,
      stdout: "pipe",
      stderr: "pipe",
      stdin: "ignore",
    });
    childRef.current = child;

    const readLines = async (stream: ReadableStream<Uint8Array> | null, source: LogEntry["source"]) => {
      if (!stream) {
        return;
      }
      const reader = stream.getReader();
      const decoder = new TextDecoder();
      let carry = "";
      while (true) {
        const { value, done } = await reader.read();
        if (done) {
          break;
        }
        carry += decoder.decode(value, { stream: true });
        const pieces = carry.split("\n");
        carry = pieces.pop() ?? "";
        for (const line of pieces) {
          pushLog(source, line);
        }
      }
      if (carry) {
        pushLog(source, carry);
      }
    };

    void readLines(child.stdout, "engine");
    void readLines(child.stderr, "engine");
    void child.exited.then((code) => {
      setChildExitCode(code);
      pushLog("system", `[engine] exited with code ${code}`);
    });

    return () => {
      child.kill();
    };
  }, [props.passthroughArgs, props.planInput, props.projectDir, props.repoRoot, pushLog]);

  useEffect(() => {
    const timer = setInterval(() => {
      const nextRun = readJson<RunState>(props.runJsonPath);
      if (nextRun) {
        setRunState((prev) => {
          if (!prev || prev.phase !== nextRun.phase) {
            setPhaseStartedAt(Date.now());
            if (prev?.phase && prev.phase !== nextRun.phase) {
              playTransitionSound(prev.phase, nextRun.phase);
              pushLog("system", `[transition] ${prev.phase} -> ${nextRun.phase}`);
            }
          }
          return nextRun;
        });
      }

      if (fs.existsSync(props.eventsPath)) {
        const raw = fs.readFileSync(props.eventsPath, "utf8");
        const lines = raw
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter(Boolean);
        const fresh = lines.slice(lastEventLineRef.current);
        lastEventLineRef.current = lines.length;
        for (const event of fresh) {
          pushLog("event", event);
          setGates((prev) => parseEventGate(prev, event));
        }
      }

      if (fs.existsSync(props.steeringPath)) {
        const preview = fs
          .readFileSync(props.steeringPath, "utf8")
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter(Boolean)
          .slice(-4);
        setSteeringQueuePreview(preview);
      }
    }, 350);

    return () => clearInterval(timer);
  }, [props.eventsPath, props.runJsonPath, props.steeringPath, pushLog]);

  useEffect(() => {
    const timer = setInterval(() => {
      setAnimTick((prev) => (prev + 1) % 10000);
    }, 140);
    return () => clearInterval(timer);
  }, []);

  const alerts = useMemo(() => {
    const next: string[] = [];
    if (!runState) {
      return next;
    }
    if (runState.stagnationCount >= 3) {
      next.push("URGENT: stagnation is high; inject steering now");
    } else if (runState.stagnationCount >= 2) {
      next.push("Action: tactic switch active; provide focused steering");
    }
    if (runState.attemptInSlice >= 18) {
      next.push("URGENT: attempt budget almost exhausted");
    } else if (runState.attemptInSlice >= 15) {
      next.push("Watch: attempt budget is running low");
    }
    if (["review", "counterexample", "contract"].includes(runState.lastFailureClass)) {
      next.push(`Action: resolve ${runState.lastFailureClass} failure before proceeding`);
    }
    return next;
  }, [runState]);

  const totalDuration = formatDuration(Date.now() - startAtRef.current);
  const currentStepDuration = formatDuration(Date.now() - phaseStartedAt);
  const spinnerFrames = ["◐", "◓", "◑", "◒"] as const;
  const spinner = spinnerFrames[animTick % spinnerFrames.length];
  const warmPhase = phaseFamily(runState?.phase ?? "loop") === "warm";
  const accentColor = warmPhase
    ? animTick % 2 === 0
      ? "#d6c6a1"
      : "#e8d8b5"
    : animTick % 2 === 0
      ? "#7dd3fc"
      : "#67e8f9";
  const pulseFrames = [".", "..", "...", "...."] as const;
  const pulse = pulseFrames[animTick % pulseFrames.length];
  const activityWidth = 20;
  const activityPos = animTick % activityWidth;
  const activityBar = Array.from({ length: activityWidth }, (_, i) => (i === activityPos ? "◆" : "─")).join("");
  const stepMs = Date.now() - phaseStartedAt;
  const stepFill = Math.min(12, Math.floor(stepMs / 5000));
  const stepBar = `${"█".repeat(stepFill)}${"░".repeat(12 - stepFill)}`;
  const statusDot = childExitCode === null ? "●" : "■";
  const statusText = childExitCode === null ? `running${pulse}` : `exited (${childExitCode})`;
  const statusColor = childExitCode === null ? "#34d399" : "#fca5a5";
  const gateRows: Array<{ key: keyof typeof gates; label: string }> = [
    { key: "llm", label: "LLM" },
    { key: "det", label: "DET" },
    { key: "review", label: "REVIEW" },
    { key: "counter", label: "COUNTER" },
  ];

  const gateColor = (value: GateStatus): string => {
    if (value === "pass") return "#34d399";
    if (value === "fail") return "#f87171";
    if (value === "skipped") return "#c4b5fd";
    return "#94a3b8";
  };

  const logColor = (entry: LogEntry): string => {
    const upper = entry.text.toUpperCase();
    if (upper.includes("ERROR") || upper.includes("FAIL")) return "#fca5a5";
    if (entry.source === "event") return "#7dd3fc";
    if (entry.source === "system") return "#c4b5fd";
    return "#dbeafe";
  };

  const logPrefix = (entry: LogEntry): string => {
    if (entry.source === "engine") return "●";
    if (entry.source === "event") return "◆";
    return "✦";
  };

  const gateIcon = (value: GateStatus): string => {
    if (value === "pass") return "●";
    if (value === "fail") return "✖";
    if (value === "skipped") return "◌";
    return "◐";
  };

  const gatePill = (label: string, value: GateStatus): string => {
    return `[${label}:${gateIcon(value)} ${value.toUpperCase()}]`;
  };

  const compactLogs = compactMode ? logs.slice(-120) : logs.slice(-220);
  const cardGap = compactMode ? 0 : 1;
  const cardPadding = compactMode ? 0 : 1;

  return (
    <box style={{ flexDirection: "column", width: "100%", height: "100%", gap: 1, backgroundColor: "#030712" }}>
      <box style={{ flexDirection: "row", width: "100%", flexGrow: 1, gap: 1, backgroundColor: "#030712" }}>
        <box
          style={{ border: true, borderStyle: "rounded", borderColor: "#1f2937", width: 56, padding: 1, flexDirection: "column", gap: cardGap }}
          title="Control Deck"
        >
        <box style={{ border: true, borderStyle: "rounded", borderColor: accentColor, padding: 1, backgroundColor: "#0b1220" }}>
          <text fg={accentColor}>RALPHD CONTROL {spinner}</text>
          <text fg="#cbd5e1">plan: {runState?.planId ?? "(waiting...)"}</text>
          <text fg="#93c5fd">
            phase [{runState?.phase || "boot"}] · slice [{runState?.currentSliceId || "-"}]
          </text>
        </box>

        <box style={{ flexDirection: "row", gap: 1 }}>
          <box
            style={{ border: true, borderStyle: "rounded", borderColor: "#1d4ed8", padding: cardPadding, width: 26, backgroundColor: "#0b1220" }}
          >
            <text fg="#93c5fd">attempt</text>
            <text fg="#e2e8f0">{runState?.attemptInSlice ?? 0}/20</text>
            <text fg="#93c5fd">stagnation</text>
            <text fg="#e2e8f0">{runState?.stagnationCount ?? 0}/4</text>
          </box>
          <box
            style={{ border: true, borderStyle: "rounded", borderColor: "#0369a1", padding: cardPadding, width: 26, backgroundColor: "#0b1220" }}
          >
            <text fg="#93c5fd">step</text>
            <text fg="#e2e8f0">{currentStepDuration}</text>
            <text fg="#93c5fd">total</text>
            <text fg="#e2e8f0">{totalDuration}</text>
          </box>
        </box>

        <box style={{ border: true, borderStyle: "rounded", borderColor: "#1f2937", padding: cardPadding, backgroundColor: "#0b1220" }}>
          <text fg="#a5b4fc">live meters</text>
          <text fg="#93c5fd">step load: {stepBar}</text>
          <text fg="#67e8f9">activity: {activityBar}</text>
        </box>

        <box style={{ border: true, borderStyle: "rounded", borderColor: "#1f2937", padding: cardPadding, backgroundColor: "#0b1220" }}>
          <text fg="#a5b4fc">gate badges</text>
          <text fg={gateColor(gates.llm)}>{gatePill("LLM", gates.llm)}</text>
          <text fg={gateColor(gates.det)}>{gatePill("DET", gates.det)}</text>
          <text fg={gateColor(gates.review)}>{gatePill("REV", gates.review)}</text>
          <text fg={gateColor(gates.counter)}>{gatePill("CTR", gates.counter)}</text>
        </box>

        <box style={{ border: true, borderStyle: "rounded", borderColor: "#1f2937", padding: cardPadding, backgroundColor: "#0b1220" }}>
          <text fg="#fda4af">alerts</text>
          {alerts.length === 0 ? <text fg="#94a3b8">- clear</text> : alerts.map((a, i) => <text key={`a-${i}`}>- {a}</text>)}
        </box>

        <box style={{ border: true, borderStyle: "rounded", borderColor: "#1f2937", padding: cardPadding, backgroundColor: "#0b1220" }}>
          <text fg="#93c5fd">steering queue</text>
          {steeringQueuePreview.length === 0 ? (
            <text fg="#94a3b8">- empty</text>
          ) : (
            steeringQueuePreview.map((line, i) => <text key={`sq-${i}`}>- {line}</text>)
          )}
        </box>

        <box style={{ border: true, borderStyle: "rounded", borderColor: "#7c3aed", padding: cardPadding, backgroundColor: "#09090f" }}>
          <text fg="#c4b5fd">steering input</text>
          <box style={{ border: true, borderStyle: "single", borderColor: "#475569", padding: 0, height: 3 }}>
            <input
              placeholder="Type steering and press Enter"
              value={steeringDraft}
              onInput={setSteeringDraft}
              onSubmit={submitSteering}
              focused
            />
          </box>
          <text fg="#94a3b8">Enter submit · q quit</text>
          <text fg={statusColor}>
            {statusDot} engine {statusText}
          </text>
        </box>
        </box>

        <box
          style={{ border: true, borderStyle: "rounded", borderColor: "#1f2937", flexGrow: 1, padding: 1, flexDirection: "column", gap: 1, backgroundColor: "#060b18" }}
          title={`Activity Stream ${spinner}`}
        >
          <box style={{ border: true, borderStyle: "rounded", borderColor: "#1e3a8a", padding: cardPadding, backgroundColor: "#0b1220" }}>
            <text fg="#7dd3fc">runtime feed · structured + raw · newest at bottom</text>
            <text fg="#94a3b8">mode: {compactMode ? "compact" : "expanded"}</text>
          </box>
          <scrollbox style={{ flexGrow: 1, border: true, borderStyle: "rounded", borderColor: "#1e293b", padding: 1, backgroundColor: "#020617" }}>
            {logs.length === 0 ? (
              <text fg="#94a3b8">waiting for logs...</text>
            ) : (
              compactLogs.map((entry) => {
                const fg = logColor(entry);
                return (
                  <text key={`log-${entry.id}`} fg={fg}>
                    {logPrefix(entry)} {entry.source.toUpperCase().padEnd(6, " ")} {entry.text}
                  </text>
                );
              })
            )}
          </scrollbox>
        </box>
      </box>

      <box
        style={{ border: true, borderStyle: "rounded", borderColor: accentColor, height: 4, padding: 1, backgroundColor: "#070d1a", flexDirection: "row", justifyContent: "space-between" }}
        title="Command Palette"
      >
        <text fg="#cbd5e1">/steer: {steeringDraft.trim() === "" ? "(type in steering input)" : steeringDraft.trim()}</text>
        <text fg="#93c5fd">[Enter] submit  [c] compact  [:compact] toggle  [q] quit  [phase:{runState?.phase || "boot"}]</text>
      </box>
    </box>
  );
}

const args = parseArgs(process.argv.slice(2));
const projectDir = path.resolve(args.projectDir);
if (!fs.existsSync(projectDir) || !fs.statSync(projectDir).isDirectory()) {
  fail(`project dir not found: ${projectDir}`);
}

const planPath = resolvePlanPath(projectDir, args.planInput);
if (!fs.existsSync(planPath)) {
  fail(`plan file missing: ${planPath}`);
}

const planId = computePlanId(projectDir, planPath);
const stateDir = path.join(projectDir, ".ralphd", planId, "state");
const runJsonPath = path.join(stateDir, "run.json");
const eventsPath = path.join(stateDir, "events.log");
const steeringPath = path.join(stateDir, "STEERING.md");
const repoRoot = path.resolve(import.meta.dir, "..");

const renderer = await createCliRenderer({ exitOnCtrlC: false });
createRoot(renderer).render(
  <App
    projectDir={projectDir}
    planInput={args.planInput}
    runJsonPath={runJsonPath}
    eventsPath={eventsPath}
    steeringPath={steeringPath}
    repoRoot={repoRoot}
    passthroughArgs={args.passthrough}
  />,
);
