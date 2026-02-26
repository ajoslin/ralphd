# OSS Bug Archetypes: Control Flow & State Management
## Reproducible Patterns for AT-010, AT-025, AT-026 Validation

**Date**: Feb 25, 2026  
**Scope**: Real-world bugs from production systems (anomalyco/opencode, openclaw/openclaw, openai/codex)  
**Objective**: Provide minimal reproduction templates for S8 counterexample gate validation

---

## ARCHETYPE 1: Race Condition in Abort Control (AT-010 Analog)

### Bug Source
**[anomalyco/opencode #11699](https://github.com/anomalyco/opencode/issues/11699)**  
Race condition in session prompt state management

### Root Cause Pattern
Check-then-act without atomicity in concurrent abort controller initialization:

```typescript
// VULNERABLE PATTERN
function start(sessionID: string) {
  const s = state()
  if (s[sessionID]) return  // CHECK (line 241)
  const controller = new AbortController()
  s[sessionID] = {          // ACT (line 243) - RACE WINDOW
    abort: controller,
    callbacks: [],
  }
  return controller.signal
}
```

**Race Window**: Between check (line 241) and write (line 243), concurrent calls can:
1. Both pass the check (see no entry)
2. Both create separate AbortControllers
3. Second write overwrites first → **lost abort controller**

### Impact
- **Severity**: Medium
- **Effect**: Session abort signals lost; callbacks registered to wrong session
- **Trigger**: Multiple concurrent `start()` calls on same sessionID

### Minimal Reproduction Template

```typescript
// AT-010-RACE: Concurrent abort initialization
test("Race condition: concurrent abort controller creation", async () => {
  const sessionId = "race-test-001";
  const promises = [];
  
  // Fire 5 concurrent start() calls
  for (let i = 0; i < 5; i++) {
    promises.push(sessionManager.start(sessionId));
  }
  
  const signals = await Promise.all(promises);
  
  // FAIL: Multiple different signals returned (should be same)
  const uniqueSignals = new Set(signals.map(s => s.toString()));
  expect(uniqueSignals.size).toBe(1); // FAILS: size = 5
  
  // FAIL: Only last abort controller is stored
  const stored = sessionManager.getAbortController(sessionId);
  expect(stored).toBe(signals[4]); // Only last one survives
});
```

### Fix Pattern
Use atomic lock for state mutation:

```typescript
async function start(sessionID: string) {
  return await Lock.write(sessionID, async () => {
    const s = state()
    if (s[sessionID]) return undefined
    const controller = new AbortController()
    s[sessionID] = {
      abort: controller,
      callbacks: [],
    }
    return controller.signal
  })
}
```

---

## ARCHETYPE 2: Abort Signal Not Checked at Yield Points (AT-025 Analog)

### Bug Source
**[openclaw/openclaw #11423](https://github.com/openclaw/openclaw/issues/11423)**  
/stop command fails to abort agent runs (no_active_run race condition)

### Root Cause Pattern
Abort signal only checked during streaming, not at control flow yield points:

```typescript
// VULNERABLE PATTERN
async function runAgent(sessionId: string, signal: AbortSignal) {
  while (hasMoreTasks()) {
    // ❌ NO CHECK: abort ignored between tool calls
    const toolResult = await executeTool(currentTool);
    
    // ❌ NO CHECK: abort ignored while queuing next message
    await queueMessage(toolResult);
    
    // ✓ ONLY HERE: abort checked during LLM streaming
    const response = await llm.stream(prompt, { signal });
  }
}
```

**Problem**: Abort signal only effective during `llm.stream()`. Between tool calls, queue processing, and message dispatch, abort is ignored.

### Impact
- **Severity**: High
- **Effect**: `/stop` command ignored unless agent is mid-API-call
- **Trigger**: Stop command sent while agent is between tool calls or in message queue
- **User Impact**: Cannot stop runaway agents; wasted tokens/costs

### Minimal Reproduction Template

```typescript
// AT-025-ABORT: Abort not checked at yield points
test("Abort signal ignored between tool calls", async () => {
  const controller = new AbortController();
  const sessionId = "abort-test-001";
  
  // Start agent with 3 sequential tool calls
  const runPromise = agent.run(sessionId, {
    tools: ["tool1", "tool2", "tool3"],
    signal: controller.signal,
  });
  
  // Wait for tool1 to complete
  await waitFor(() => agent.getLastToolExecuted(sessionId) === "tool1");
  
  // Send abort BETWEEN tool1 and tool2
  controller.abort();
  
  // FAIL: Agent continues to tool2 and tool3
  const result = await runPromise;
  expect(result.toolsExecuted).toEqual(["tool1"]); // FAILS: ["tool1", "tool2", "tool3"]
  expect(result.aborted).toBe(true); // FAILS: false
});
```

### Fix Pattern
Check abort signal at every yield point:

```typescript
async function runAgent(sessionId: string, signal: AbortSignal) {
  while (hasMoreTasks()) {
    // ✓ CHECK: before tool execution
    if (signal.aborted) throw new AbortError("Agent aborted");
    
    const toolResult = await executeTool(currentTool);
    
    // ✓ CHECK: before message queue
    if (signal.aborted) throw new AbortError("Agent aborted");
    
    await queueMessage(toolResult);
    
    // ✓ CHECK: before LLM call
    if (signal.aborted) throw new AbortError("Agent aborted");
    
    const response = await llm.stream(prompt, { signal });
  }
}
```

---

## ARCHETYPE 3: Stale State After Unclean Shutdown (AT-026 Analog)

### Bug Source
**[openai/codex #12382](https://github.com/openai/codex/issues/12382)**  
Resume can get stuck on "Working" after unclean disconnect/shutdown

### Root Cause Pattern
Resume path doesn't detect/recover incomplete in-flight state:

```typescript
// VULNERABLE PATTERN
async function resume(threadId: string) {
  const state = loadThreadState(threadId);
  
  // ❌ NO VALIDATION: doesn't check if last turn is incomplete
  if (state.status === "working") {
    return { status: "working", ... }; // STALE STATE
  }
  
  // ❌ NO RECOVERY: doesn't detect task_started > task_complete
  return state;
}
```

**Problem**: After unclean shutdown (Ctrl+C, network disconnect), thread state shows:
- `last_task_started = 2026-02-20T22:29:02Z`
- `last_task_complete = 2026-02-20T21:35:53Z`

Resume doesn't detect this mismatch and returns stale "Working" state.

### Impact
- **Severity**: Medium
- **Effect**: Resume stuck on "Working"; requires manual JSONL repair
- **Trigger**: Unclean shutdown during active tool call
- **User Impact**: Cannot recover long-lived sessions; data loss risk

### Minimal Reproduction Template

```typescript
// AT-026-STALE: Stale state after unclean shutdown
test("Resume detects and recovers incomplete in-flight state", async () => {
  const threadId = "stale-test-001";
  
  // Simulate unclean shutdown: task started but not completed
  const staleState = {
    threadId,
    status: "working",
    lastTaskStarted: new Date("2026-02-20T22:29:02Z"),
    lastTaskComplete: new Date("2026-02-20T21:35:53Z"), // OLDER
    lastTurnId: "turn-123",
  };
  
  saveThreadState(threadId, staleState);
  
  // Resume should detect incomplete state
  const resumed = await resumeThread(threadId);
  
  // FAIL: Returns stale state without recovery
  expect(resumed.status).toBe("working"); // FAILS: should be "aborted" or "ready"
  expect(resumed.lastTaskStarted).toEqual(staleState.lastTaskStarted); // FAILS
  
  // FAIL: No indication of recovery
  expect(resumed.recoveryAction).toBeUndefined(); // FAILS: should be "aborted_incomplete_turn"
});
```

### Fix Pattern
Detect and recover incomplete state:

```typescript
async function resume(threadId: string) {
  const state = loadThreadState(threadId);
  
  // ✓ DETECT: incomplete in-flight turn
  if (state.lastTaskStarted > state.lastTaskComplete) {
    // ✓ RECOVER: mark incomplete turn as aborted
    state.status = "ready";
    state.lastTurnAborted = true;
    state.abortReason = "unclean_shutdown_detected";
    
    // ✓ TRIM: remove incomplete turn from history
    trimIncompleteLastTurn(state);
    
    saveThreadState(threadId, state);
    return { ...state, recoveryAction: "aborted_incomplete_turn" };
  }
  
  return state;
}
```

---

## ARCHETYPE 4: Message Queue Not Drained on Control (AT-025 Variant)

### Bug Source
**[openclaw/openclaw #11423](https://github.com/openclaw/openclaw/issues/11423)** (secondary pattern)

### Root Cause Pattern
Control commands (pause/abort/retry) don't drain queued messages:

```typescript
// VULNERABLE PATTERN
async function handleAbort(sessionId: string) {
  const session = sessions.get(sessionId);
  
  // ❌ INCOMPLETE: only aborts current run
  session.abortController.abort();
  
  // ❌ MISSING: doesn't drain message queue
  // Queued messages still execute after abort
  
  return { ok: true, action: "abort" };
}
```

**Problem**: Queued follow-up messages execute even after abort signal.

### Minimal Reproduction Template

```typescript
// AT-025-QUEUE: Message queue not drained on control
test("Abort drains queued messages", async () => {
  const sessionId = "queue-test-001";
  const executedMessages = [];
  
  // Queue 3 messages
  await queueMessage(sessionId, { id: "msg1", content: "first" });
  await queueMessage(sessionId, { id: "msg2", content: "second" });
  await queueMessage(sessionId, { id: "msg3", content: "third" });
  
  // Start processing
  const processPromise = processMessageQueue(sessionId, {
    onMessage: (msg) => executedMessages.push(msg.id),
  });
  
  // Wait for msg1 to start
  await waitFor(() => executedMessages.length === 1);
  
  // Send abort
  await sendControl(sessionId, "abort");
  
  // FAIL: msg2 and msg3 still execute
  await processPromise;
  expect(executedMessages).toEqual(["msg1"]); // FAILS: ["msg1", "msg2", "msg3"]
});
```

### Fix Pattern
Drain queue on control:

```typescript
async function handleAbort(sessionId: string) {
  const session = sessions.get(sessionId);
  
  // ✓ ABORT: current run
  session.abortController.abort();
  
  // ✓ DRAIN: message queue
  const drained = session.messageQueue.splice(0);
  
  // ✓ LOG: what was drained
  console.log(`Aborted ${drained.length} queued messages`);
  
  return { ok: true, action: "abort", drainedCount: drained.length };
}
```

---

## ARCHETYPE 5: State Transition Not Atomic (AT-010 Variant)

### Bug Source
**[anomalyco/opencode #11699](https://github.com/anomalyco/opencode/issues/11699)** (secondary pattern)

### Root Cause Pattern
State transitions (running → blocked) split across multiple writes:

```typescript
// VULNERABLE PATTERN
async function transitionToBlocked(sessionId: string, reason: string) {
  const run = loadRun(sessionId);
  
  // ❌ SPLIT: two separate writes
  run.status = "blocked";
  saveRun(sessionId, run); // WRITE 1
  
  run.phase = "blocked";
  saveRun(sessionId, run); // WRITE 2 - observer sees inconsistent state
  
  run.message = reason;
  saveRun(sessionId, run); // WRITE 3
}
```

**Problem**: Between writes, observers see inconsistent state (status=blocked, phase=running).

### Minimal Reproduction Template

```typescript
// AT-010-ATOMIC: State transition not atomic
test("State transition is atomic", async () => {
  const sessionId = "atomic-test-001";
  const stateSnapshots = [];
  
  // Monitor state changes
  onStateChange(sessionId, (state) => {
    stateSnapshots.push({ ...state });
  });
  
  // Transition to blocked
  await transitionToBlocked(sessionId, "test reason");
  
  // FAIL: Intermediate inconsistent states observed
  const inconsistent = stateSnapshots.filter(
    s => s.status === "blocked" && s.phase !== "blocked"
  );
  expect(inconsistent.length).toBe(0); // FAILS: length = 1
});
```

### Fix Pattern
Atomic state transition:

```typescript
async function transitionToBlocked(sessionId: string, reason: string) {
  const run = loadRun(sessionId);
  
  // ✓ ATOMIC: single write with all fields
  const updated = {
    ...run,
    status: "blocked",
    phase: "blocked",
    message: reason,
    blockedAt: new Date(),
  };
  
  saveRun(sessionId, updated); // SINGLE WRITE
}
```

---

## Test Implementation Guide

### Setup Template
```typescript
import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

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
  throw new Error("timed out waiting for server health");
}
```

### Assertion Patterns
```typescript
// Race condition detection
expect(uniqueSignals.size).toBe(1); // All concurrent calls return same signal

// Abort signal propagation
expect(result.aborted).toBe(true); // Signal respected at yield points

// State consistency
expect(state.status).toBe(state.phase); // Atomic transitions

// Queue draining
expect(executedMessages.length).toBe(1); // Only pre-abort messages executed

// Stale state detection
expect(state.lastTaskStarted > state.lastTaskComplete).toBe(false); // No incomplete turns
```

---

## Summary: Bug Archetypes → AT Tests

| Archetype | Root Cause | AT Test | Fix Category |
|-----------|-----------|--------|--------------|
| **Race Condition** | Check-then-act without lock | AT-010 | Atomic initialization |
| **Abort Not Checked** | Signal only checked during streaming | AT-025 | Check at all yield points |
| **Stale State** | No recovery after unclean shutdown | AT-026 | Detect & recover incomplete state |
| **Queue Not Drained** | Control doesn't drain queued messages | AT-025 | Drain queue on control |
| **Non-Atomic Transition** | State split across multiple writes | AT-010 | Single atomic write |

---

## High-Impact Realistic Breaks

1. **User cannot stop runaway agent** (AT-025 impact)
   - Agent continues executing tools after `/stop` command
   - Wasted tokens, destructive changes possible

2. **Session abort lost in concurrent startup** (AT-010 impact)
   - Multiple concurrent session starts overwrite abort controller
   - Subsequent abort attempts fail silently

3. **Resume stuck after network disconnect** (AT-026 impact)
   - Long-lived session shows "Working" forever
   - Requires manual JSONL repair to recover

4. **Queued messages execute after abort** (AT-025 variant)
   - Follow-up messages run despite abort signal
   - Unexpected side effects after control command

---

## References

- [anomalyco/opencode #11699](https://github.com/anomalyco/opencode/issues/11699) - Race condition in session prompt
- [openclaw/openclaw #11423](https://github.com/openclaw/openclaw/issues/11423) - Abort signal not checked at yield points
- [openai/codex #12382](https://github.com/openai/codex/issues/12382) - Stale state after unclean shutdown

