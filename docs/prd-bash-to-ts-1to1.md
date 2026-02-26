# PRD: ralphd 1:1 Bash-to-TypeScript Conversion

## 1. Overview

- Objective: Port `ralphd.sh` to Bun TypeScript with strict 1:1 functional parity and a single execution path.
- Problem statement: `ralphd.sh` has grown large and hard to evolve safely; behavior is encoded across many shell functions with state and process orchestration complexity.
- Why now: Existing acceptance/e2e tests already exercise Bash behavior, making this the right time to build a differential harness and migrate safely.
- Success metrics:
  - 100% parity across scoped acceptance matrix for `stdout`, `stderr`, exit code, and state artifacts.
  - Zero unexplained differential failures during shadow soak window (target: 200 consecutive clean runs).
  - Default runtime switched to TypeScript with rollback selector validated in CI.
  - No added feature behavior during migration (change budget: parity-only).

## 2. Users and Context

- Primary personas:
  - P1: ralphd operator running local/CI loops and needing deterministic, understandable behavior.
  - P2: maintainer evolving runner logic and debugging regressions quickly.
- Secondary personas:
  - S1: CI integrator relying on stable exit codes and machine-readable state files.
- Baseline behavior today:
  - CLI entrypoint is `ralphd.sh` with two modes: main run and `steer`.
  - State persists under `.ralphd/<plan_id>/state/` with `run.json`, `slices.json`, `events.log`, and per-slice files.
  - Acceptance tests already spawn Bash directly (for example `tests/acceptance/AT-001.test.ts`, `tests/acceptance/AT-035.test.ts`).

## 3. Scope

- In scope:
  - Full behavior-preserving port of Bash runtime to Bun TypeScript.
  - Differential parity harness that compares Bash vs TypeScript for same inputs.
  - Determinism controls for reproducible comparisons.
  - Safe cutover and rollback mechanics.
- Out of scope:
  - New product features, prompt redesign, or workflow changes.
  - Behavioral cleanup beyond normalizer-approved volatile fields.
  - Multi-runtime support beyond Bun for the new implementation.
- Constraints (technical/business/time):
  - Single execution path in TypeScript (no mock/smoke-only path).
  - `ralphd.sh` remains source-of-truth until parity gates are met.
  - Minimal modular architecture; no abstraction-heavy redesign.

## 4. Shaped Solution

### 4.1 Breadboard Topology

- Places:
  - P1: Bash runner (`ralphd.sh`) as parity oracle.
  - P2: TypeScript runner modules under `src/`.
  - P3: Differential harness under `tests/parity/`.
  - P4: State artifact root `.ralphd/<plan_id>/state/`.
  - P5: Acceptance/e2e suite (`tests/acceptance`, `tests/e2e`).
- Affordances:
  - A1: Run same test case against Bash and TypeScript with identical args/env/stdin.
  - A2: Capture and diff output tuple + state artifacts.
  - A3: Gate each migration phase on a scoped parity matrix.
  - A4: Switch runtime using explicit selector at cutover.
- Connections:
  - C1: Harness invokes Bash and TypeScript side-by-side.
  - C2: Both implementations write state artifacts for comparison.
  - C3: Acceptance test cases map directly to phase gates.
  - C4: CI runs parity matrix on macOS and Linux before default switch.

### 4.2 Rabbit Holes and Patches

| Risk | Why It Matters | Patch |
|---|---|---|
| Hidden nondeterminism (timestamps, locale, tty) | False parity failures or masked regressions | Freeze env (`TZ`, `LANG`, `LC_ALL`, `HOME`, `TMPDIR`, `PATH`, `umask`) and maintain explicit normalizer allowlist |
| Harness blind spots | Could miss real divergence | Add harness sensitivity tests that intentionally seed drift in stderr/exit/artifacts |
| Behavioral drift during refactor | Migration becomes redesign | Enforce parity-only change policy and phase exit gates tied to differential results |
| Cross-platform deltas | Works on one OS only | Require Linux+macOS parity runs for every cutover gate |
| Unsafe cutover | Production regression without rollback | Keep `RALPHD_IMPL=bash|ts`, test rollback drill in CI before default switch |

### 4.3 Non-Goals / No-Gos

- No feature additions while parity work is in flight.
- No rewrite of prompts/contracts beyond strict compatibility.
- No "almost same" parity acceptance for exit code, stderr semantics, or state shape.

## 5. Requirements

| ID | Requirement | Priority | Notes |
|---|---|---|---|
| R-001 | Build differential harness before TS migration | High | Hard gate for all subsequent phases |
| R-002 | Compare raw `stdout`, raw `stderr`, exit code/signal | High | Byte-level comparison with approved normalization only |
| R-003 | Compare state artifacts (`run.json`, `slices.json`, `events.log`, per-slice files) | High | Include file content and key metadata |
| R-004 | Determinism baseline via Bash-vs-Bash repetition | High | Establish volatility envelope before TS comparison |
| R-005 | Document explicit normalizer allowlist and rationale | High | No unreviewed normalizers |
| R-006 | Implement minimal modular TS runner with single path | High | No smoke/mock branch behavior |
| R-007 | Preserve CLI contracts (`main` + `steer`) and exit code mapping | High | Includes usage and failure semantics |
| R-008 | Preserve phase ordering and stagnation behavior | High | Deterministic->LLM->review->counterexample ordering retained |
| R-009 | Preserve locking and atomic state write behavior | High | Match lock and file update semantics |
| R-010 | Preserve pipeline route behavior and session continuity | High | Includes repair/adapt routing rules |
| R-011 | Add mismatch bundle output for differential failures | Medium | Inputs, env, outputs, artifact diffs |
| R-012 | Run parity suite on macOS and Linux | High | Required pre-cutover |
| R-013 | Add runtime selector `RALPHD_IMPL=bash|ts` | High | Required rollback mechanism |
| R-014 | Shadow soak with clean streak threshold before default switch | High | Target 200 clean runs |
| R-015 | Validate rollback drill in CI | High | Must prove safe fallback |

## 6. Feature Conditions and Edge Cases

| Feature | Condition | Expected Behavior |
|---|---|---|
| CLI usage | Missing required args | Exit and usage semantics match Bash |
| Steering | `steer` with plan id vs plan path modes | Both resolution paths behave identically |
| Locking | Existing lock dir | Same lock failure exit code and message class |
| Deterministic validation | Validation command failure | Same failure class/reason propagation and routing |
| Review gate | No candidate files | Same scope failure behavior and exit handling |
| Stagnation | Repeated same signature | Same threshold behavior and repair mode switching |
| Adaptation | Changes staged after adapt | Same commit/no-commit branching behavior |
| UI mode | `--plain` vs interactive | Same event/log behavior and dashboard startup semantics |
| Pipeline routes | No route match | Same fallback behavior for route resolution |
| Session continuity | Multi-step agent flow | Same session id reuse behavior in run history |

## 7. Vertical Slices

| Slice ID | User Outcome | Included Components | Dependencies | Definition of Done |
|---|---|---|---|---|
| S-01 | Team can trust parity measurements | Differential harness, tuple capture, artifact diff, sensitivity tests | None | Harness catches seeded drift and reports deterministic diffs |
| S-02 | Team can run reproducible comparisons | Determinism wrapper + normalizer policy | S-01 | Bash-vs-Bash repeated runs stable with documented volatility |
| S-03 | CLI and state fundamentals are parity-safe | TS `cli`, `plan-id`, `state`, locking, atomic writes | S-01, S-02 | Scoped acceptance matrix green for CLI/state contracts |
| S-04 | Core loop behavior matches Bash | TS loop orchestration, failure/stagnation tracking | S-03 | Phase ordering and failure routing parity green |
| S-05 | Declarative pipeline behavior matches Bash | TS pipeline executor, route matcher, session continuity | S-04 | Step sequence and route outcomes parity green |
| S-06 | Interactive/plain behavior matches Bash | TS UI/steering boundaries and dashboard interactions | S-05 | UI/steering acceptance parity green |
| S-07 | Safe production switch exists | Runtime selector, shadow soak, rollback drill | S-06 | Clean soak threshold met, rollback proven in CI |

## 8. Acceptance Test Matrix

| Test ID | Requirement IDs | Slice IDs | Scenario | Expected Result |
|---|---|---|---|---|
| AT-PAR-001 | R-001, R-002, R-011 | S-01 | Differential runner compares Bash vs TS for a minimal preset case | Tuple diff output is complete and actionable |
| AT-PAR-002 | R-001, R-002 | S-01 | Seed one-line stderr delta in TS | Harness fails and surfaces exact diff |
| AT-PAR-003 | R-001, R-003 | S-01 | Seed artifact content drift in TS state file | Harness fails with artifact diff bundle |
| AT-PAR-004 | R-004, R-005 | S-02 | Bash-vs-Bash repeat (N>=30) with frozen env | Stability >= 99% or documented allowed volatility only |
| AT-PAR-005 | R-007, R-009 | S-03 | Run `tests/acceptance/AT-001.test.ts` through differential harness | Exit/status/step sequence parity |
| AT-PAR-006 | R-007, R-010 | S-03,S-05 | Run `tests/acceptance/AT-006.test.ts` and `AT-007.test.ts` | Prompt override/merge behavior parity |
| AT-PAR-007 | R-010 | S-05 | Run `tests/acceptance/AT-015.test.ts` | Session continuity parity in `runs.json` |
| AT-PAR-008 | R-009 | S-03 | Run `tests/acceptance/AT-016.test.ts` | Atomic state file parity |
| AT-PAR-009 | R-008, R-010 | S-04,S-05 | Run full adaptive acceptance path (`AT-035`) | Repair/review/counterexample/adapt loop parity |
| AT-PAR-010 | R-012 | S-07 | Execute parity matrix on macOS and Linux | No unexplained platform-specific deltas |
| AT-PAR-011 | R-013, R-015 | S-07 | Toggle runtime selector in CI and run rollback drill | Bash fallback verified functional |
| AT-PAR-012 | R-014 | S-07 | Shadow soak run window | Clean streak threshold met |

## 9. Phase Timeline

| Phase ID | Included Slices | Duration | Dependencies | Milestone |
|---|---|---|---|---|
| P-0 | S-01 (contract design) | 2-3 days | none | Parity tuple and artifact contract frozen |
| P-1 | S-01 | 2-4 days | P-0 | Differential harness + sensitivity tests complete |
| P-2 | S-02 | 2-3 days | P-1 | Determinism baseline established |
| P-3 | S-03 | 4-6 days | P-2 | CLI/state/locking parity complete |
| P-4 | S-04 | 5-8 days | P-3 | Core loop parity complete |
| P-5 | S-05 | 4-7 days | P-4 | Declarative pipeline parity complete |
| P-6 | S-06 | 3-5 days | P-5 | UI/steering parity complete |
| P-7 | S-07 | 5-10 days | P-6 | Shadow soak and cutover readiness complete |
| P-8 | S-07 | 2-3 days | P-7 | Default switch + rollback validation complete |

## 10. Phase Acceptance Conditions

| Phase ID | Entry Criteria | Acceptance Conditions (Pass/Fail) | Evidence Required | Out of Scope for Phase |
|---|---|---|---|---|
| P-0 | Project kickoff | Pass: parity tuple + artifact contract + normalizer allowlist approved | `tests/parity/CONTRACT.md` and case inventory | TS implementation changes |
| P-1 | P-0 pass | Pass: seeded stderr/exit/artifact drifts are detected reliably | Harness sensitivity test logs and mismatch bundles | Determinism tuning beyond harness needs |
| P-2 | P-1 pass | Pass: Bash repeat stability >=99% under frozen env or volatility ledger approved | Repetition report and normalization ledger | TS logic migration |
| P-3 | P-2 pass | Pass: differential green for CLI/state AT subset (AT-001/006/007/016) | Side-by-side run artifacts + zero unexplained diffs | Loop/pipeline deep behavior |
| P-4 | P-3 pass | Pass: core loop parity including failure/stagnation semantics | Differential report for loop-focused matrix | UI/steering parity |
| P-5 | P-4 pass | Pass: declarative pipeline parity incl. session continuity and route outcomes | Differential report for AT-015 + route-focused suite | Cutover actions |
| P-6 | P-5 pass | Pass: interactive/plain and steering/dashboard behavior parity | Differential report for AT-019/020/021/024/035 signals | Runtime default switch |
| P-7 | P-6 pass | Pass: Linux+macOS parity green and shadow streak target met | CI matrix results + streak report | Removing Bash fallback |
| P-8 | P-7 pass | Pass: default TS enabled; selector rollback proven in CI | Cutover checklist and rollback drill logs | Feature additions |

## 11. Risks and Mitigation

| Risk | Likelihood | Impact | Mitigation | Owner |
|---|---|---|---|---|
| Harness misses real regressions | Medium | High | Sensitivity tests with seeded deltas; artifact-level diffs | Maintainer |
| Environment-induced flakiness | High | Medium | Freeze env + explicit normalizer policy | Maintainer |
| Platform-specific command behavior | Medium | High | Mandatory macOS+Linux parity matrix | CI integrator |
| Cutover regression | Medium | High | Shadow soak, staged default switch, tested rollback | Maintainer |
| Scope creep into redesign | Medium | Medium | Parity-only policy with gate enforcement | Project lead |

## 12. Assumptions and Open Questions

- Assumptions:
  - Existing AT/e2e suite represents critical production behavior surface.
  - Bun runtime can model required shell/process behavior without introducing semantic drift.
  - CI can provide both Linux and macOS parity lanes.
- Open questions:
  - Exact clean streak threshold for shadow soak (default target in this PRD: 200).
  - Whether file mode/mtime should be strict or normalized per artifact type.
  - Whether dashboard/UI timing assertions need bounded latency tolerances in parity checks.

## 13. Implementation Readiness Checklist

- [x] All requirements map to acceptance tests
- [x] All slices map to timeline phases
- [x] Unknowns are patched or explicitly deferred
- [x] Scope boundaries are explicit
- [x] Success metrics are measurable
- [x] Every phase has explicit pass/fail acceptance and evidence requirements
- [x] Safe cutover and rollback are included as mandatory gates
