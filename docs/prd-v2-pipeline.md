# PRD: ralphd v2 — Extensible Pipeline Engine

## 1. Overview

**Objective:** Transform ralphd from a hardcoded 7-step bash script into an extensible, observable pipeline engine with declarative step definitions, session continuity, real-time visualization via Web GUI, and a minimal TUI console for basic operations.

**Problem statement:** The current ralphd (v1) has a hardcoded pipeline (SETUP → EXECUTE → LLM_VALIDATE → DET_VALIDATE → CODE_REVIEW → COUNTEREXAMPLE → COMMIT → ADAPT) implemented as a ~1168-line bash script with if/else routing. Adding new steps, changing routing logic, or swapping validation strategies requires editing bash code. Each step spawns a new `opencode run` process, losing context. The system is observable only through scattered log files and a basic TUI. Pipeline authors cannot easily customize workflows for different project types.

**Why now:** Several converging needs demand this now:
1. Multiple projects need different validation strategies (browser e2e, security audit, performance checks)
2. Linear webhook integration and GitHub PR workflows require modular, composable pipelines
3. The forcing function of bash simplicity is valuable, but the current hardcoded approach has hit its scaling limit
4. Session continuity via `opencode serve` is now available and eliminates the context-loss problem
5. A Web GUI provides richer visualization and editing capabilities than a terminal UI can support

**Success metrics:**
- Pipeline definition changes require 0 bash code edits (measured by: no PRs touching ralphd.sh for new presets)
- New preset creation takes under 30 minutes (measured by: time from `mkdir` to first successful run)
- Session context survives 100% of repair loops (measured by: step runs where session_id remains constant through retries)
- Web GUI displays pipeline state with sub-1-second latency (measured by: events.jsonl → GUI render time)
- Pipeline author can create a new preset using only the visual editor (measured by: no manual JSON editing required for common cases)

---

## 2. Users and Context

**Primary personas:**
- **P1: Pipeline User** — Developer running ralphd on their project. Wants reliable execution, clear progress visibility, and easy steering (pause, abort, retry). Technical depth: comfortable with CLI, reads JSON, understands basic bash. Uses the Web GUI Live Dashboard for monitoring and the minimal TUI for quick status checks.
- **P2: Pipeline Author** — Developer creating custom presets for specific workflows (e.g., "security-audit-loop", "docs-generation"). Wants declarative configuration, composable steps, and visual editing tools. Technical depth: writes TypeScript, understands JSON Schema, can write bash when needed. Uses the Web GUI Preset Editor for building pipelines.

**Secondary personas:**
- **S1: CI/CD Integrator** — Setting up ralphd in GitHub Actions or similar. Needs headless mode, exit codes, and machine-parseable output.
- **S2: Observer/Manager** — Technical lead monitoring multiple ralphd runs. Needs aggregate visibility across runs without diving into individual logs.

**Baseline behavior today:**
- Pipeline User runs `./ralphd.sh <plan.md>` and watches terminal output scroll by
- Failures trigger repair loops that the user cannot easily inspect or steer
- Adding a custom validation step means forking ralphd.sh and editing bash
- State is inspectable only by `cat .ralphd/<plan_id>/state/*.json`
- No way to pause mid-pipeline, fork for parallel strategies, or inject context without triggering a response

---

## 3. Scope

**In scope:**
- Declarative pipeline definition via pipeline.json
- Thin TypeScript CLI wrapper (`tools/oc.ts`) for opencode serve integration
- Session-per-slice execution with continuity across steps
- Generic route matching engine (field === value) for step routing
- Preset system for reusable pipeline definitions
- Project-level prompt and step overrides
- File-based work queue with pending/active/completed/blocked states
- Structured JSONL event logging (events.jsonl)
- Minimal TUI console: status line, live log tailing, steering input
- Web GUI (Bun + React + ShadCN) with two modes: Preset Editor and Live Dashboard
- SSE event streaming from opencode to Web GUI
- Output extraction layer for agent steps (JSON parsing, schema validation)
- Atomic state writes via mv pattern
- Bash remains the runner (ralphd.sh loads pipeline.json and orchestrates)

**Out of scope:**
- Multi-project orchestration (single plan execution only)
- Cloud/remote execution (local machine only)
- Plugin marketplace or dynamic code loading
- Backward compatibility with v1 state files (migration tools)
- Distributed queue (single-node only)
- Real-time collaboration features
- Mobile-responsive Web GUI (desktop browser only for v2)

**Constraints (technical/business/time):**
- Bash remains the runner (forcing function for simple code)
- No database — file-based state only (JSON, JSONL)
- Must coexist with current ralphd.sh (built beside, not replacing yet)
- Bun is the TypeScript runtime (no Node.js compatibility requirements)
- @opencode-ai/sdk is the opencode client library
- React 19 for Web GUI frontend
- ShadCN/ui component library with Tailwind CSS
- Bun's built-in bundler or simple Vite config (no complex build pipeline)
- 8-week appetite for MVP (adaptive-ralph-loop preset working end-to-end with Web GUI)

---

## 4. Shaped Solution

### 4.1 Breadboard Topology

**Places:**
- P1: Pipeline Definition (pipeline.json + prompts/ + schemas/)
- P2: Preset Library (presets/<name>/ with reusable definitions)
- P3: Project State (.ralphd/<plan_id>/ with queue/, state/, events.jsonl)
- P4: TUI Console (minimal operator console: status line, log tailing, steering input; hosts Web GUI server and provides [o] hotkey to open in browser)
- P5: opencode Session (per-slice context that survives across steps)
- P6: Web GUI (Bun HTTP server serving React SPA with ShadCN components)
  - P6a: Preset Editor Mode — visual step editor, prompt code editor, route editor, schema editor, flow preview
  - P6b: Live Dashboard Mode — pipeline visualization, step drill-down, slice list, steering panel, controls

**Affordances:**
- A1: Define Pipeline — author uses Preset Editor to visually design pipeline with steps, routes, and retry policies
- A2: Select Preset — user specifies preset at init, system loads base definition
- A3: Override Prompt — user edits prompt templates in project overrides/ or via Preset Editor
- A4: Run Pipeline — bash runner loads definition, executes steps, routes based on output
- A5: Observe State — Web GUI Live Dashboard polls state files and connects to opencode SSE for live progress
- A6: Steer Execution — pause, abort, retry, or fork session from Web GUI or TUI
- A7: Inspect History — view per-step run history with outputs and routing decisions in Live Dashboard
- A8: Inject Context — add context to running session without triggering response
- A9: Edit Preset Visually — use Preset Editor to add/remove/reorder steps, edit prompts, configure routes

**Connections:**
- C1: Pipeline Definition → Bash Runner (ralphd.sh loads pipeline.json at start)
- C2: Bash Runner → OC CLI (calls ./oc serve, then ./oc session create/prompt via JSON stdout)
- C3: OC CLI → opencode Server (HTTP API with structured output and SSE)
- C4: Bash Runner → State Files (writes run.json, runs.json, latest-output.json atomically via mv)
- C5: Bash Runner → events.jsonl (append-only JSONL logging)
- C6: State Files → TUI Console (reads JSON files, tails events.jsonl for status line and logs)
- C7: State Files → Web GUI (API routes read state files, tail events.jsonl)
- C8: opencode Server → Web GUI (SSE events proxied via ui-server.ts)
- C9: Web GUI → User (visualization and controls in browser)
- C10: TUI Console → User (minimal status and logs in terminal)
- C11: Preset Library → Project State (copied or referenced on init)
- C12: Project Overrides → Effective Pipeline (merged on load)
- C13: Web GUI → Preset Library (Preset Editor creates/updates preset directories)
- C14: Web GUI → OC CLI (controls call abort/retry via API routes in ui-server.ts)

### 4.2 Rabbit Holes and Patches

| Risk | Why It Matters | Patch |
|---|---|---|
| Session state corruption if opencode crashes mid-step | Would leave slice in undefined state, potentially losing work | Implement step-level checkpointing: bash writes "step started" to events.jsonl before calling OC CLI, writes "step completed" only after successful JSON parse. On resume, scan events.jsonl to determine current state. |
| JSON Schema validation overhead causes timeout | Structured output with retries could exceed step timeout budget | Make outputSchema optional. When absent, use fuzzy JSON extraction only. When present, opencode server handles retries internally with configurable timeout. Document performance characteristics per model. |
| Prompt template syntax conflicts | `${{variable}}` interpolation in commands could clash with shell expansion or opencode templates | Use explicit namespace: `${RALPHD_VAR}` for bash interpolation, keep `{{var}}` for opencode templates. Validate pipeline.json on load to reject unsafe patterns. |
| SSE stream backpressure in Web GUI | High-frequency events could overwhelm browser renderer | Implement event coalescing in ui-server.ts: batch rapid updates, throttle SSE to 30fps, client-side debouncing for UI updates. |
| Concurrent queue access corruption | Multiple ralphd processes or UI interactions could corrupt queue state | Use atomic file operations exclusively (write temp, fsync, mv). Implement file locking via mkdir (atomic) for queue operations. Document single-runner constraint. |
| Route matching ambiguity | Multiple routes could match the same output, or no routes match | Require routes array to be ordered (first match wins). Add validation that all possible outputs have a matching route. Emit explicit "unmatched route" event with full output for debugging. |
| Web GUI state sync latency | Polling state files could create stale view | Implement server-sent events for state changes, combine with lightweight polling as fallback. Cache recent state in ui-server.ts memory. |
| ShadCN bundle size | Large component library could slow initial load | Use dynamic imports for heavy components (Monaco editor, flow diagram), implement code splitting, lazy load Preset Editor and Live Dashboard modes separately. |
| Browser tab disconnect | User closes tab during active pipeline | Show "Session disconnected" banner on reconnect, preserve state on server, allow reconnection to active runs. |

### 4.3 Non-Goals / No-Gos

- No multi-project orchestration — stay focused on single-plan execution
- No cloud/remote execution — local machine constraint
- No plugin marketplace — presets cover extensibility needs
- No backward compatibility with v1 state files — clean break, no migration debt
- No distributed queue — single-node file-based only
- No real-time collaboration — single user per plan
- No horizontal scaling of the runner — bash remains single-threaded
- No mobile-optimized Web GUI — desktop browser only for v2

---

## 5. Requirements

| ID | Requirement | Priority | Notes |
|---|---|---|---|
| R-001 | Pipeline definition via pipeline.json | High | Must support step definitions, routes, and retry policies declaratively |
| R-002 | Step types: "script" and "agent" | High | Script runs bash, agent calls opencode with prompt |
| R-003 | Agent steps support prompt templates | High | Prompt file path specified in step definition |
| R-004 | Agent steps support model selection | High | Per-step model override (default from global config) |
| R-005 | Agent steps support agent selection | Medium | Per-step agent override for specialized behaviors |
| R-006 | Agent steps support outputSchema | Medium | JSON Schema for structured output with validation |
| R-007 | Script steps support command with variable interpolation | High | `${VAR}` syntax, variables from state and step outputs |
| R-008 | Route matching by field === value | High | Exact match routing, first-match-wins, ordered array |
| R-009 | Route targets specify next step id | High | goto field references step id |
| R-010 | Route supports special targets: "next", "repair", "complete", "blocked" | High | Semantic routing targets |
| R-011 | Max retries per step configurable | Medium | Default 3, override per step |
| R-012 | Preset system for reusable pipelines | High | Directory structure: preset/pipeline.json + prompts/ + schemas/ |
| R-013 | Project-level prompt overrides | High | .ralphd/<plan>/overrides/prompts/*.md |
| R-014 | Project-level pipeline.json overrides | Medium | Merge with preset (steps can be added, removed, modified) |
| R-015 | OC CLI wrapper (tools/oc.ts) | High | All opencode operations via JSON stdout |
| R-016 | OC CLI: serve command | High | Start opencode server on specified port |
| R-017 | OC CLI: health command | High | Check server health, JSON output |
| R-018 | OC CLI: session create | High | Create session, return session_id |
| R-019 | OC CLI: session abort | High | Abort running session |
| R-020 | OC CLI: session fork | Medium | Fork session for parallel strategies |
| R-021 | OC CLI: session diff | Low | Get session diff |
| R-022 | OC CLI: session todo | Low | Get session todo list |
| R-023 | OC CLI: prompt command | High | Send prompt, return structured JSON output |
| R-024 | OC CLI: prompt-file support | High | Load prompt from file path |
| R-025 | OC CLI: inject command | Medium | Inject context without response (noReply) |
| R-026 | OC CLI: command command | Medium | Execute slash commands |
| R-027 | OC CLI: events command | High | SSE stream to stdout as JSONL |
| R-028 | Session continuity per slice | High | All steps in slice share same session_id |
| R-029 | State persistence: run.json | High | Global run state (plan_id, status, current slice) |
| R-030 | State persistence: slices/<id>/runs.json | High | Per-slice run history |
| R-031 | State persistence: slices/<id>/latest-output.json | High | Most recent step output |
| R-032 | Atomic state writes via mv | High | Write to temp, fsync, rename |
| R-033 | events.jsonl append-only logging | High | Every state transition, step start/end, route match |
| R-034 | File-based queue: pending/ | High | Slice files awaiting execution |
| R-035 | File-based queue: active.json | High | Currently executing slice |
| R-036 | File-based queue: completed/ | High | Finished slice files |
| R-037 | File-based queue: blocked/ | Medium | Paused/blocked slice files |
| R-038 | TUI: Status line display | High | Shows current slice, step, attempt count, phase |
| R-039 | TUI: Live log tailing | High | Streams opencode output to terminal |
| R-040 | TUI: Steering input | Medium | Type messages to queue for running session |
| R-040a | TUI: Host Web GUI server on startup | High | TUI process starts ui-server.ts on a port, displays URL in status bar |
| R-040b | TUI: [o] hotkey opens Web GUI in browser | High | Pressing 'o' in TUI runs `open http://localhost:<port>` to launch dashboard |
| R-041 | Web GUI: Bun HTTP server | High | tools/ui-server.ts serves React SPA, started by TUI process or standalone |
| R-042 | Web GUI: Preset Editor — visual step editor | High | Add/remove/reorder steps visually |
| R-043 | Web GUI: Preset Editor — prompt code editor | High | Monaco or similar editor for prompt files |
| R-044 | Web GUI: Preset Editor — model/agent configuration per step | High | Dropdown/model selector per step |
| R-045 | Web GUI: Preset Editor — route editor with step dropdowns | High | Visual route editing with goto step selection |
| R-046 | Web GUI: Preset Editor — output schema editor | Medium | JSON Schema editor for step outputs |
| R-047 | Web GUI: Preset Editor — pipeline flow preview diagram | Medium | Visual flowchart of steps and routes |
| R-048 | Web GUI: Preset Editor — save/load preset directories | High | Creates/updates preset directory structure on disk |
| R-049 | Web GUI: Live Dashboard — pipeline visualization | High | Steps as nodes, arrows as routes, color = status (green/red/yellow/gray) |
| R-050 | Web GUI: Live Dashboard — click-to-drill step detail | High | Run history, latest output, matched route, logs per step |
| R-051 | Web GUI: Live Dashboard — slice list sidebar | High | All slices with status indicators |
| R-052 | Web GUI: Live Dashboard — real-time updates | High | Polling state files + SSE from opencode |
| R-053 | Web GUI: Live Dashboard — session info panel | High | Shows opencode session ID with copyable `opencode session -s <sid>` command |
| R-054 | Web GUI: Live Dashboard — steering panel | High | Queue messages, view queued messages |
| R-055 | Web GUI: Live Dashboard — controls | High | Pause, abort, retry buttons (calls OC CLI under the hood) |
| R-056 | Web GUI: Live Dashboard — blocked slice handling | Medium | Shows blocked reason, "Resume" button |
| R-057 | Output extraction for agent steps | High | Strip markdown, XML, find JSON, parse |
| R-058 | Output schema validation via opencode server | Medium | Server handles retries for schema conformance |
| R-059 | Zod validation for pipeline.json | High | tools/validate.ts extended |
| R-060 | Stagnation detection | Medium | Detect repeated route signatures, trigger adapt |
| R-061 | Adaptive ralph-loop preset | High | Port current 7-step logic as preset |
| R-062 | E2e acceptance test with mock project | High | Scaffold project with intentional issues, run full pipeline, verify all steps execute, repair loops work, state/events/TUI/GUI all correct |

---

## 6. Feature Conditions and Edge Cases

| Feature | Condition | Expected Behavior |
|---|---|---|
| Pipeline loading | pipeline.json missing | Error with clear message, exit code 1 |
| Pipeline loading | pipeline.json invalid JSON | Zod validation error with path, exit code 1 |
| Pipeline loading | Preset not found | Error listing available presets, exit code 1 |
| Step execution | Agent step with missing prompt file | Error before execution, route to "error" if defined |
| Step execution | Script step with undefined variable | Empty string substitution (bash behavior) |
| Step execution | opencode server unreachable | Retry 3 times with exponential backoff, then fail slice |
| Step execution | Step exceeds maxRetries | Route to "max-retries-exceeded" or fail |
| Route matching | No routes match output | Emit "unmatched-route" event, route to "error" |
| Route matching | Multiple routes match | First match wins (array order) |
| Route matching | Target step id does not exist | Error on pipeline load (validation) |
| Session management | Session aborted mid-step | Step marked failed, slice moved to blocked/ |
| Session management | Fork during repair | New session inherits context, original continues |
| Queue operation | Concurrent queue access | File locking via mkdir prevents corruption |
| State persistence | Write fails (disk full) | Preserve previous state, emit error event |
| TUI | events.jsonl rotated | Detect and re-tail from beginning |
| Web GUI | Server port conflict (3000 in use) | Try ports 3001-3010, display actual port on startup |
| Web GUI | Stale state files (no updates > 30s) | Show "stale data" warning indicator in UI |
| Web GUI | SSE disconnect in browser | Show disconnected status, auto-retry with exponential backoff |
| Web GUI | Preset save conflict (file modified externally) | Show conflict dialog with diff, allow force overwrite or reload |
| Web GUI | Browser refresh during active run | Reconnect to same run state, restore view context |
| Output extraction | Valid JSON in markdown fence | Extract and parse successfully |
| Output extraction | Invalid JSON despite schema | Return parse error, trigger retry or fail |
| Preset override | Override prompt missing placeholders | Warn but allow (author responsibility) |
| Preset override | Override adds undefined step | Validation error on load |

---

## 7. Vertical Slices

| Slice ID | User Outcome | Included Components | Dependencies | Definition of Done |
|---|---|---|---|---|
| S-01 | Pipeline author can define a 2-step pipeline in JSON and run it end-to-end | pipeline.json schema, Zod validation, bash loader, simple script + agent steps | None | Can create pipeline.json with SETUP → EXECUTE → COMPLETE, run `./ralphd.sh --preset ./my-preset`, see steps execute in sequence with routing |
| S-02 | Pipeline user sees minimal status and logs in TUI console, with Web GUI auto-hosted | TUI status line component, events.jsonl tailing for logs, basic steering input, Web GUI server startup, [o] hotkey to open browser | S-01 | Run pipeline, TUI shows status line (slice, step, attempt, phase), logs stream in real-time, can type steering messages, Web GUI URL displayed in status bar, pressing 'o' opens browser to dashboard |
| S-03 | Pipeline author can create reusable presets and override per-project | Preset directory structure, preset loader, merge logic for overrides | S-01 | Can create preset in presets/my-flow/, init project with `--preset my-flow`, override prompt in .ralphd/<plan>/overrides/prompts/, see override take effect |
| S-04 | Pipeline steps have session continuity and can use opencode structured output | OC CLI wrapper, session create/prompt commands, session persistence across steps | S-01 | Two-step pipeline where step 2 references context from step 1, output validated against JSON schema |
| S-05 | Pipeline user sees live dashboard in web GUI with pipeline visualization and drill-down | ui-server.ts (Bun HTTP), Live Dashboard React components, pipeline viz (nodes/arrows/colors), step drill-down panel, slice list sidebar, real-time updates | S-01, S-02, S-04 | Can open browser to localhost:3000, see live pipeline as diagram, click steps to view history/output/logs, see slice list with status |
| S-06 | Full adaptive-ralph-loop preset works with repair loops and stagnation detection | Port 7-step logic to preset, implement stagnation detection, repair routing | S-01, S-03, S-04 | Can run adaptive-ralph-loop preset on real project, see repair loops when validation fails, stagnation triggers adapt step |
| S-07 | Pipeline author can create and edit presets in web GUI editor | Preset Editor React components, visual step editor, Monaco code editor for prompts, route editor with dropdowns, schema editor, flow preview diagram, save/load preset API | S-03, S-05 | Can open Preset Editor mode, visually create a new preset with multiple steps, edit prompts, configure routes, save to disk, load existing preset for editing |
| S-08 | Pipeline user can steer and control execution from web GUI | Steering panel component, controls (pause/abort/retry) with OC CLI integration, session info panel with copyable command, blocked slice handling | S-04, S-05 | Can pause running pipeline from GUI, abort stuck step, retry failed step, copy opencode session command, resume blocked slices |
| S-09 | Production-ready with documentation, examples, and full e2e validation | README, preset examples (minimal, adaptive-ralph-loop, e2e-validation), API docs, Web GUI user guide, e2e test with mock project running full pipeline loop | S-06, S-07 | New user can follow README to run first pipeline in under 10 minutes; e2e test with mock project completes full adaptive-ralph-loop cycle including repair loops; all state, events, TUI, and Web GUI verified end-to-end |

---

## 8. Acceptance Test Matrix

| Test ID | Requirement IDs | Slice IDs | Scenario | Expected Result |
|---|---|---|---|---|
| AT-001 | R-001, R-002, R-008 | S-01 | Define pipeline.json with script step "setup" and agent step "execute", route from setup exit 0 to execute, execute status PASS to complete | Pipeline runs, setup executes bash command, execute sends prompt to opencode, routes correctly, exits 0 |
| AT-002 | R-003, R-004, R-006 | S-01, S-04 | Agent step with prompt file path, model override "anthropic/claude-sonnet-4", outputSchema requiring {status: string} | Prompt loaded from file, specified model used, output validated against schema, retries on validation failure up to maxRetries |
| AT-003 | R-007 | S-01 | Script step with command "echo ${SLICE_ID}" where SLICE_ID is from state | Command executes with variable substituted from state, stdout captured |
| AT-004 | R-008, R-009, R-010 | S-01 | Route array: [{"field": "status", "equals": "PASS", "goto": "complete"}, {"field": "status", "equals": "FAIL", "goto": "repair"}] | Output {status: "PASS"} routes to complete step, {status: "FAIL"} routes to repair step |
| AT-005 | R-011 | S-01 | Step with maxRetries: 2, agent returns invalid output | Retries 2 times, then routes to max-retries-exceeded |
| AT-006 | R-012, R-013 | S-03 | Create preset "test-preset" with pipeline.json and prompts/hello.md, init project with preset, override prompts/hello.md | Base prompt used initially, override prompt used after edit, system detects change |
| AT-007 | R-014 | S-03 | Override pipeline.json to add extra step after execute | Merged pipeline has original steps plus extra step, executes in order |
| AT-008 | R-015, R-016, R-017 | S-04 | Run `./oc serve --port 4096`, then `./oc health` | Server starts on port 4096, health returns {status: "ok"} |
| AT-009 | R-018, R-023 | S-04 | Run `./oc session create --title "test"` then `./oc prompt --session <id> --prompt "hello"` | Session created with id, prompt returns response JSON |
| AT-010 | R-019 | S-08 | Start long-running step, run `./oc session abort --id <sid>` | Step terminates, slice moved to blocked/ state |
| AT-011 | R-020 | S-08 | Run `./oc session fork --id <sid>` | New session created with inherited context, different id |
| AT-012 | R-025 | S-08 | Run `./oc inject --session <sid> --prompt "context info"` | Context added to session, no response returned |
| AT-013 | R-026 | S-08 | Run `./oc command --session <sid> --command "/code-review"` | Slash command executed, results returned |
| AT-014 | R-027 | S-04 | Run `./oc events` while session is active | SSE stream outputs JSONL events to stdout |
| AT-015 | R-028 | S-04 | Two-step pipeline with same session_id | Both steps show same session_id in runs.json |
| AT-016 | R-029, R-030, R-031, R-032 | S-01 | Run pipeline, inspect .ralphd/<plan>/state/ | run.json exists with correct status, slices/<id>/runs.json has step runs, latest-output.json present, all writes atomic |
| AT-017 | R-033 | S-01 | Run pipeline, tail events.jsonl | Events for step start, step end, route match, all with timestamps |
| AT-018 | R-034, R-035, R-036, R-037 | S-01 | Queue operations during run | Files move pending/ → active.json → completed/, blocked/ used on pause |
| AT-019 | R-038, R-039, R-040a | S-02 | Run pipeline with TUI console active | TUI shows status line with current slice, step, attempt, phase; logs stream in real-time; Web GUI URL displayed in status bar; Web GUI server responds to health check |
| AT-019a | R-040b | S-02 | Press 'o' key in TUI during pipeline run | Default browser opens to Web GUI dashboard URL |
| AT-020 | R-040 | S-02 | Type steering message in TUI console | Message queued for running session, appears in events.jsonl |
| AT-021 | R-041, R-049, R-052 | S-05 | Start ui-server.ts, open browser to localhost:3000/dashboard | Web GUI loads, shows pipeline visualization with steps as nodes, arrows show routes, status colors update in real-time via polling + SSE |
| AT-022 | R-050 | S-05 | Click on step node in Live Dashboard | Panel opens showing run history (timestamps, durations), latest output (formatted JSON), matched route, log output for that step |
| AT-023 | R-051 | S-05 | View Live Dashboard during multi-slice run | Sidebar shows all slices with status indicators (pending/running/completed/blocked) |
| AT-024 | R-053 | S-05 | Open session info panel in Live Dashboard | Displays opencode session ID with copy button; copied command `opencode session -s <sid>` works when pasted in terminal |
| AT-025 | R-054, R-055 | S-08 | Use steering panel in GUI to queue message, click pause/abort/retry | Message queued appears in list; pause stops after current step; abort terminates session; retry restarts failed step |
| AT-026 | R-056 | S-08 | Pipeline hits blocked state | GUI shows blocked reason; Resume button available; clicking resume continues execution |
| AT-027 | R-042, R-043, R-044, R-045 | S-07 | Open Preset Editor, create new preset | Can add steps visually, edit prompts in code editor, select model/agent per step, configure routes with step dropdowns |
| AT-028 | R-046, R-047 | S-07 | Configure output schema and preview flow | Schema editor accepts JSON Schema; flow preview shows diagram of pipeline structure |
| AT-029 | R-048 | S-07 | Save preset in editor | Preset directory created/updated on disk with pipeline.json, prompts/, schemas/ files |
| AT-030 | R-057 | S-01 | Agent outputs JSON wrapped in markdown fence | Extracts and parses JSON successfully |
| AT-031 | R-058 | S-04 | Agent step with outputSchema, model returns non-conforming JSON | Server retries, eventually returns valid JSON or fails after maxRetries |
| AT-032 | R-059 | S-01 | Run validate on invalid pipeline.json | Zod error with path to invalid field, non-zero exit |
| AT-033 | R-060 | S-06 | Repair loop runs 3 times with same error signature | Stagnation detected, routes to adapt step |
| AT-034 | R-061 | S-06 | Run full adaptive-ralph-loop preset on test project | All 7 steps execute, repair loops work, stagnation triggers adapt, completes successfully |
| AT-035 | R-001 through R-061 | S-09 | Full e2e test: scaffold mock project with intentional issues, run adaptive-ralph-loop preset end-to-end, observe: (1) setup creates valid slices, (2) execute produces code, (3) LLM validate catches issues, (4) repair loop fixes them, (5) deterministic validation passes, (6) code review gate passes, (7) commit happens, (8) adapt updates plan, (9) TUI shows progress throughout, (10) Web GUI dashboard reflects all state transitions in real-time, (11) final project state is correct and tests pass | Mock project runs full pipeline loop with at least one repair cycle, all slices complete, git history shows slice commits, events.jsonl contains complete audit trail, Web GUI showed live updates |
---

## 9. Phase Timeline

| Phase ID | Included Slices | Duration | Dependencies | Milestone |
|---|---|---|---|---|
| P-1 | S-01 | 1 week | None | Core pipeline engine working: JSON definition, bash loader, script/agent steps, basic routing |
| P-2 | S-02, S-03, S-04 | 1.5 weeks | P-1 | Observable and reusable: minimal TUI console, presets, overrides, session continuity, OC CLI wrapper |
| P-3 | S-05 | 1.5 weeks | P-2 | Web GUI foundation: ui-server.ts, Live Dashboard with pipeline viz and real-time updates |
| P-4 | S-08 | 1 week | P-3 | GUI controls: steering panel, pause/abort/retry, session info, blocked slice handling |
| P-5 | S-06, S-07 | 1.5 weeks | P-3, P-4 | Full feature parity: adaptive-ralph-loop preset, stagnation detection, Preset Editor for visual authoring |
| P-6 | S-09 | 0.5 weeks | P-5 | Production ready: documentation, examples, polish |

---

## 10. Phase Acceptance Conditions

| Phase ID | Entry Criteria | Acceptance Conditions (Pass/Fail) | Evidence Required | Out of Scope for Phase |
|---|---|---|---|---|
| P-1 | None (project start) | 1) Can create pipeline.json with 2+ steps and run end-to-end (AT-001 pass) 2) Script steps execute bash with variable substitution (AT-003 pass) 3) Agent steps send prompts and route on output (AT-001, AT-004 pass) 4) Zod validates pipeline.json (AT-032 pass) 5) State files written atomically (AT-016 pass) | 1) Test script demonstrating pipeline run with exit code 0 2) AT-001 through AT-005, AT-016, AT-032 test output showing pass | TUI console, Web GUI, preset system, session continuity, steering controls, stagnation detection |
| P-2 | P-1 complete (all P-1 tests pass) | 1) TUI console shows status line and live logs (AT-019 pass) 2) Can create preset directory and use with `--preset` flag (AT-006 pass) 3) Project-level prompt overrides work (AT-006 pass) 4) Pipeline.json overrides merge correctly (AT-007 pass) 5) OC CLI wrapper implements serve, health, session create/prompt (AT-008, AT-009 pass) 6) Session continuity maintained across steps (AT-015 pass) 7) Steering input works in TUI (AT-020 pass) | 1) Screenshot/video of TUI showing status line and logs 2) Test preset in repo with passing integration test 3) AT-006 through AT-009, AT-015, AT-019, AT-020 test output | Web GUI, stagnation detection, advanced OC features (fork, inject), GUI-based controls |
| P-3 | P-2 complete | 1) ui-server.ts starts on localhost:3000 and serves React SPA 2) Live Dashboard displays pipeline as nodes with arrows (AT-021 pass) 3) Status colors update based on step state in real-time (AT-021 pass) 4) Can view slice list sidebar with statuses (AT-023 pass) 5) Step drill-down shows run history, output, route, logs (AT-022 pass) 6) Session info panel shows copyable opencode command (AT-024 pass) | 1) Screenshot/video of Web GUI showing live pipeline 2) AT-021 through AT-024 test output 3) Timing measurement: event write to GUI update < 1s | Preset Editor, steering controls (pause/abort/retry), stagnation detection |
| P-4 | P-3 complete | 1) Can abort running session from GUI (AT-010 pass) 2) Can pause and retry from GUI (AT-025 pass) 3) Steering panel queues messages (AT-025 pass) 4) Blocked slices show resume button (AT-026 pass) 5) OC CLI supports fork, inject, command (AT-011, AT-012, AT-013 pass) 6) SSE events stream to GUI (AT-014 pass) | 1) Video demo of GUI controls (pause/abort/retry/resume) 2) AT-010 through AT-014, AT-025, AT-026 test output | Preset Editor, full adaptive-ralph-loop logic, stagnation detection |
| P-5 | P-4 complete | 1) Preset Editor can create and edit presets visually (AT-027 pass) 2) Schema editor and flow preview work (AT-028 pass) 3) Saving preset updates directory structure (AT-029 pass) 4) Adaptive-ralph-loop preset runs all 7 steps (AT-034 pass) 5) Repair loops route correctly on validation failure 6) Stagnation detected after repeated same-signature failures (AT-033 pass) 7) Can fork session for parallel strategy (AT-011 in GUI) | 1) Video demo of Preset Editor creating a preset 2) Test run of adaptive-ralph-loop on sample project 3) AT-027 through AT-029, AT-033, AT-034 test output | Documentation, polish, performance optimization beyond 1s update target |
| P-6 | P-5 complete | 1) README explains installation, quickstart, concepts for both CLI and GUI 2) Three working examples: minimal, adaptive-ralph-loop, e2e-validation 3) New user can follow README and run first pipeline in < 10 minutes (measured) 4) All acceptance tests pass (AT-001 through AT-035) 5) Full e2e test (AT-035): mock project with intentional issues runs adaptive-ralph-loop preset end-to-end, exercises repair loops, all 7 pipeline steps, TUI status, Web GUI dashboard — final project state is correct with passing tests and clean git history | 1) README.md content 2) Three example presets in repo 3) Fresh user test timing measurement 4) Full test suite output 5) e2e test script + mock project in e2e/ directory with recorded run output showing complete pipeline cycle | Future features (mobile GUI, multi-project, plugins), performance beyond current targets |

---

## 11. Risks and Mitigation

| Risk | Likelihood | Impact | Mitigation | Owner |
|---|---|---|---|---|
| opencode serve API changes | Medium | High | Pin to specific SDK version, wrap in OC CLI abstraction layer, monitor SDK changelog | Pipeline author |
| Bash performance with large pipelines | Medium | Medium | Document limits (max 50 steps), implement step batching for loops, benchmark early in P-1 | Pipeline user |
| JSON Schema validation too strict | Medium | Medium | Make schemas optional, provide lenient fallback extraction, document schema authoring guidelines | Pipeline author |
| File-based queue corruption under load | Low | High | Atomic writes only, file locking via mkdir, single-runner constraint documented, integrity checks on load | Pipeline user |
| SSE stream reliability | Medium | Medium | Implement reconnection with exponential backoff, show disconnected state in UI, cache recent events | Pipeline user |
| Prompt template injection attacks | Low | Medium | Validate pipeline.json for unsafe patterns, document security guidelines, sanitize variable interpolation | Pipeline author |
| Bun runtime compatibility issues | Low | Medium | Pin Bun version, test on CI with same version, document version requirement | Pipeline user |
| Web GUI bundle size (ShadCN + Monaco) | Medium | Medium | Code splitting, lazy load heavy components, use dynamic imports, monitor bundle size | Pipeline author |
| Browser compatibility issues | Medium | Low | Target modern Chrome/Firefox/Safari only, document browser requirements | Pipeline user |
| Concurrent GUI users (file corruption) | Low | High | Document single-user constraint, implement file locking for preset edits | Pipeline user |

---

## 12. Assumptions and Open Questions

**Assumptions:**
- A1: @opencode-ai/sdk provides stable `opencode serve` API with structured output and SSE for the duration of v2 development
- A2: File system performance on target machines is sufficient for atomic write patterns (modern SSDs)
- A3: Users have Bun installed and are comfortable with CLI tools
- A4: Bash 4.0+ is available on all target platforms (for associative arrays, local -n)
- A5: Target users have modern desktop browsers (Chrome 90+, Firefox 90+, Safari 15+)
- A6: Monaco editor works well in Bun-served React SPA without complex webpack config

**Open questions:**
- Q1: What is the maximum recommended pipeline size (steps) before bash becomes a bottleneck? (Answer by P-1 through benchmarking)
- Q2: Should we support conditional step inclusion based on project state, or keep presets static? (Decision by P-3, default to static for v2)
- Q3: How should we handle prompt template versioning when presets update? (Decision by P-3, default to project pins preset version)
- Q4: What is the optimal polling interval for GUI state updates? (Decision by P-3, default to 500ms with SSE for real-time)
- Q5: Should stagnation detection use exact signature match or fuzzy similarity? (Decision by P-5, implement exact match for v2)
- Q6: What is the bundle size target for the Web GUI? (Decision by P-3, target < 2MB initial load)

---

## 13. Implementation Readiness Checklist

- [x] All requirements map to acceptance tests (R-001 through R-061 each map to at least one AT-*)
- [x] All slices map to timeline phases (S-01 through S-09 each assigned to P-1 through P-6)
- [x] Unknowns are patched or explicitly deferred (rabbit holes table with patches, open questions with resolution phases)
- [x] Scope boundaries are explicit (in-scope and out-of-scope lists in Section 3)
- [x] Success metrics are measurable (5 metrics with measurement methods in Section 1)
- [x] Acceptance tests are concrete and pass/fail observable (34 AT-* with specific expected results)
- [x] Phase acceptance conditions define exact pass/fail criteria (Section 10)
- [x] Dependencies between slices are mapped (Section 7 dependency column)
- [x] Traceability verified: R-* → AT-* → S-* → P-* links complete

**Traceability Summary:**
- Requirements: R-001 to R-062 (62 total, plus R-040a and R-040b)
- Acceptance Tests: AT-001 to AT-035 (35 total, plus AT-019a)
- Slices: S-01 to S-09 (9 total) — every AT-* maps to at least one S-*
- Phases: P-1 to P-6 (6 total) — every S-* maps to exactly one P-*

**Quality Gates Status:**
- Gate A (after shaping): PASS — unknowns patched in rabbit holes table, topology coherent
- Gate B (after slicing): PASS — each slice independently testable, dependencies mapped
- Gate C (before final PRD): PASS — every requirement maps to acceptance test, all sections complete

**PRD Status: READY FOR IMPLEMENTATION**

(End of file - updated for TUI minimization + Web GUI architecture)
