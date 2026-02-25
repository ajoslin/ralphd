# PRD: Fake Math Baseline

## 1. Overview

- Objective: keep one tiny math behavior implemented and validated end-to-end.
- Problem statement: confirm the loop can execute and validate a single deterministic slice.
- Why now: this is the minimal e2e fixture for ralphd.
- Success metrics: one slice passes with deterministic test evidence.

## 2. Users and Context

- Primary personas: maintainer running unattended loops.
- Secondary personas: reviewer verifying strict slice behavior.
- Baseline behavior today: `add(a, b)` exists with one test file.

## 3. Scope

- In scope: keep `add(a, b)` in `src/math.ts` and `tests/slice1.test.ts` passing.
- Out of scope: UI, integrations, external services.
- Constraints (technical/business/time): minimal code, no mock-only paths.

## 4. Shaped Solution

### 4.1 Breadboard Topology

- Places: `src/math.ts`, `tests/slice1.test.ts`.
- Affordances: deterministic unit assertion.
- Connections: test imports function and validates behavior.

### 4.2 Rabbit Holes and Patches

| Risk | Why It Matters | Patch |
|---|---|---|
| over-engineering | bloats minimal fixture | keep single function + single test file |

### 4.3 Non-Goals / No-Gos

- no abstractions beyond direct function and test.

## 5. Requirements

| ID | Requirement | Priority | Notes |
|---|---|---|---|
| R-001 | `add(a, b)` returns arithmetic sum | High | minimal pure function |
| R-002 | slice test executes and passes deterministically | High | bun test target is explicit |

## 6. Feature Conditions and Edge Cases

| Feature | Condition | Expected Behavior |
|---|---|---|
| add | positive values | returns summed value |
| add | zero values | returns zero |
| add | sign-canceling values | returns expected total |

## 7. Vertical Slices

| Slice ID | User Outcome | Included Components | Dependencies | Definition of Done |
|---|---|---|---|---|
| S-01 | maintainer trusts baseline loop | `src/math.ts`, `tests/slice1.test.ts` | none | validation command passes and slice state can be marked passed |

## 8. Acceptance Test Matrix

| Test ID | Requirement IDs | Slice IDs | Scenario | Expected Result |
|---|---|---|---|---|
| AT-001 | R-001,R-002 | S-01 | run `bun test ./tests/slice1.test.ts` | 1 pass, 0 fail |

## 9. Phase Timeline

| Phase ID | Included Slices | Duration | Dependencies | Milestone |
|---|---|---|---|---|
| P-1 | S-01 | 1 day | none | baseline fixture green |

## 10. Phase Acceptance Conditions

| Phase ID | Entry Criteria | Acceptance Conditions (Pass/Fail) | Evidence Required | Out of Scope for Phase |
|---|---|---|---|---|
| P-1 | baseline files exist | PASS if `bun test ./tests/slice1.test.ts` is green and S-01 can be marked passed | test output and clean git status | any additional feature work |

## 11. Risks and Mitigation

| Risk | Likelihood | Impact | Mitigation | Owner |
|---|---|---|---|---|
| test drift from slice expectation | Medium | Medium | keep expected test case names explicit in slices state | maintainer |

## 12. Assumptions and Open Questions

- Assumptions: Bun runtime is available.
- Open questions: none for this minimal fixture.

## 13. Implementation Readiness Checklist

- [x] All requirements map to acceptance tests
- [x] All slices map to timeline phases
- [x] Unknowns are patched or explicitly deferred
- [x] Scope boundaries are explicit
- [x] Success metrics are measurable
