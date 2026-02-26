# Adaptive Pipeline Stability with Deterministic E2E Validation
## Authoritative References & Best-Practice Checklist

**Context**: ralphd is a lean slice runner with disk-backed state, deterministic validation, and review gates. This checklist links to official docs and high-quality OSS patterns for production-grade implementation.

---

## 1. ACCEPTANCE TESTING & E2E VALIDATION

### 1.1 AWS Well-Architected: Acceptance Testing (FOUNDATIONAL)
**Reference**: [QA.FT.3 - Confirm end-user experience and functional correctness with acceptance tests](https://docs.aws.amazon.com/wellarchitected/latest/devops-guidance/qa.ft.3-confirm-end-user-experience-and-functional-correctness-with-acceptance-tests.html)

**Key Principles**:
- ✅ Acceptance tests evaluate **observable functional behavior** from end-user perspective in **production-like environment**
- ✅ Three forms: **E2E Testing** (dev team via CI/CD), **User Acceptance Testing** (external users), **Synthetic Testing** (continuous simulation)
- ✅ Begin by identifying **most impactful user flows** and create test cases for them
- ✅ Practice **Behavior-Driven Development (BDD)** to define system design before code is written

**Applicable to ralphd**: Use for defining acceptance criteria per slice, validating slice outputs deterministically.

---

### 1.2 Playwright: Deterministic E2E Testing
**Reference**: [Playwright Writing Tests](https://playwright.dev/docs/writing-tests)

**Key Principles**:
- ✅ **Automatic actionability checks** before each action (no manual waits)
- ✅ **Assertions designed for eventual consistency** (no race conditions)
- ✅ **Forget about flaky timeouts** — built-in smart waits
- ✅ Tests run in **isolation** with proper setup/teardown

**Applicable to ralphd**: Use Playwright for deterministic browser-based validation steps in e2e-validation preset.

---

### 1.3 From Acceptance Criteria to Playwright Tests (MCP Pattern)
**Reference**: [yer.ac: From Acceptance Criteria to Playwright Tests with MCP](https://yer.ac/blog/2026/01/23/from-acceptance-criteria-to-playwright-tests-with-mcp/)

**Key Pattern**:
- ✅ **Acceptance criteria stay in plain English** (owned by test team)
- ✅ **MCP as execution layer** to explore UI and construct real tests
- ✅ **Independent validation** without requiring test team to learn Playwright mechanics
- ✅ **Outcome**: Executable checks that preserve test independence

**Applicable to ralphd**: Model for custom deterministic validation steps — acceptance criteria → executable validation → pass/fail gate.

---

## 2. PIPELINE STABILITY & QUALITY GATES

### 2.1 Continuous Integration Discipline (2026 Definition)
**Reference**: [dev.to: Continuous Integration (CI): The Missing Engineering Discipline](https://dev.to/srinivasamcjf/continuous-integration-ci-the-missing-engineering-discipline-behind-most-pipelines-4eka)

**Key Definition**:
- ✅ CI is **NOT** just automation + tests + security scans
- ✅ CI is a **disciplined engineering process** where every code change is **continuously validated through deterministic checks, gates, and evidence collection**
- ✅ **CI answers**: "Can we trust this change?"
- ✅ **CD answers**: "Can we release this trusted change?"
- ✅ **If CI is weak, CD becomes dangerous**

**Applicable to ralphd**: Every slice must pass deterministic validation gates before progression. Evidence collection (logs, outputs, test results) is mandatory.

---

### 2.2 Quality Gates Pattern (2026 Reference)
**Reference**: [NoOps School: What is Quality gates?](https://noopsschool.com/blog/quality-gates/)

**Key Definition**:
- ✅ **Automated checkpoints** that evaluate artifacts/deployments against **predefined criteria** before progression
- ✅ **Policy-driven enforcement** that accepts, rejects, or flags based on **observable signals and policy rules**
- ✅ **Not a single tool** — pattern composed of policies, testing, telemetry, and automation

**Applicable to ralphd**: Implement as step output pattern matchers (PASS/FAIL → GoToStep/Blocked).

---

### 2.3 Deployment Gates Implementation
**Reference**: [OneUptime: How to Implement Deployment Gates](https://oneuptime.com/blog/post/2026-01-30-deployment-gates/view)

**Key Pattern**:
- ✅ **Automatic gates**: test results, security scans
- ✅ **Manual gates**: change approval, compliance sign-off
- ✅ **Gates sit between pipeline stages** and block progression until criteria satisfied
- ✅ **Without gates**: broken builds, security vulnerabilities, untested features slip through

**Applicable to ralphd**: Implement as review gates between slices (manual approval, automated validation).

---

## 3. STATE MANAGEMENT & DURABLE EXECUTION

### 3.1 Dapr Workflow: Stateful, Fault-Tolerant Execution
**Reference**: [Dapr Docs: Workflow Overview](https://docs.dapr.io/developing-applications/building-blocks/workflow/workflow-overview/)

**Key Principles**:
- ✅ **Durable, resilient workflow capability** with built-in runtime
- ✅ **Stateful workflows** support long-running, fault-tolerant applications
- ✅ **State persisted** — immune to process and service failures
- ✅ **Ideal for orchestrating microservices** with state management and bindings

**Applicable to ralphd**: Reference architecture for disk-backed state, event-driven progression, fault tolerance.

---

### 3.2 Cadence: Fault-Oblivious Stateful Workflows
**Reference**: [Cadence Docs: Workflows](https://cadenceworkflow.io/docs/concepts/workflows)

**Key Principles**:
- ✅ **Fault-oblivious stateful workflow** — state immune to process/service failures
- ✅ **Event sourcing** for state recovery (determinism requirement)
- ✅ **Workflow code must be deterministic** — same result if executed multiple times
- ✅ **All external communication via activities** (not direct API calls)
- ✅ **Workflow ID + Run ID** for uniqueness and idempotency

**Applicable to ralphd**: Reference for deterministic slice execution, state recovery, idempotent operations.

---

### 3.3 GitHub Actions: Artifact Persistence & State Sharing
**Reference**: [GitHub Docs: Workflow Artifacts](https://docs.github.com/en/actions/concepts/workflows-and-actions/workflow-artifacts)

**Key Pattern**:
- ✅ **Artifacts persist data** after job completion
- ✅ **Share data between jobs** in same workflow
- ✅ **Artifacts vs. caching**: artifacts for outputs to view/deploy; caching for dependencies
- ✅ **Common artifacts**: test results, binaries, logs, coverage reports

**Applicable to ralphd**: Model for slice output persistence, inter-slice data sharing, artifact retention.

---

## 4. VERTICAL SLICE ARCHITECTURE & DELIVERY

### 4.1 Vertical Slice Architecture (2026 Standard)
**Reference**: [Clean Code Guy: A Guide to Vertical Slice Architecture](https://cleancodeguy.com/blog/vertical-slice-architecture)

**Key Principles**:
- ✅ **Organize by business feature** instead of technical layer
- ✅ **Each feature contains**: UI, API endpoint, business logic, data access in **one place**
- ✅ **Result**: faster feature delivery, fewer integration bugs, easier onboarding
- ✅ **Vertical slice = complete, end-to-end experience for user**

**Applicable to ralphd**: Slice definition — each slice is a vertical slice with acceptance criteria, implementation, and deterministic validation.

---

### 4.2 Vertical Slice Delivery Pattern
**Reference**: [Outside-In Frontend Development: Vertical Slice](https://outsidein.dev/react/vertical-slice/)

**Key Pattern**:
- ✅ **Outside-in TDD**: write failing E2E test → build functionality with unit tests
- ✅ **Multiple inner red-green-refactor cycles** within single vertical slice
- ✅ **Touches all layers**: UI, data layer, API client
- ✅ **Minimizes other work** — focused scope

**Applicable to ralphd**: Slice execution pattern — acceptance criteria → implementation → deterministic validation.

---

## 5. ADAPTIVE PIPELINE ORCHESTRATION

### 5.1 Event-Driven Orchestration Pattern
**Reference**: [Medium: Event-Driven Orchestration: Building a Stock Market Pipeline](https://medium.com/@superwave135/event-driven-orchestration-building-a-stock-market-pipeline-that-actually-works-e64ecab9fc0d)

**Key Pattern**:
- ✅ **Event-driven** state transitions (not polling)
- ✅ **Decoupled components** communicating via events
- ✅ **Observable state** at each step
- ✅ **Adaptive routing** based on output patterns

**Applicable to ralphd**: Event-driven slice progression, output pattern matching → next step routing.

---

### 5.2 Temporal: Durable Execution with Saga Pattern
**Reference**: [james-carr.org: Temporal: Durable Execution That Survives the Apocalypse](https://james-carr.org/posts/2026-01-29-temporal-workflow-orchestration/)

**Key Pattern**:
- ✅ **Saga pattern** for distributed transactions
- ✅ **Compensating transactions** — every step has "undo" action
- ✅ **Failure handling**: run compensations in reverse order to restore consistency
- ✅ **Durable execution** — survives infrastructure failures

**Applicable to ralphd**: Reference for slice failure recovery, compensating actions, state rollback.

---

## 6. DETERMINISTIC VALIDATION & EVIDENCE

### 6.1 Deterministic Regression Testing (BitDive)
**Reference**: [BitDive: Deterministic Regression Testing Overview](https://bitdive.io/docs/testing/testing-overview/)

**Key Paradigm**:
- ✅ **Trace-Driven Testing** — record real behavior, transform into deterministic tests
- ✅ **Bridges gap** between unit tests (fast, precise) and E2E tests (realistic, slow)
- ✅ **Automatic verification** from real-world data
- ✅ **Speed of unit tests + reliability of real-world data**

**Applicable to ralphd**: Model for deterministic validation — record slice outputs, verify against expected patterns.

---

### 6.2 Non-Determinism in LLM Applications (QA Strategy)
**Reference**: [Medium: You Can't Assert Your Way Out of Non-Determinism](https://medium.com/@venkatperi/you-cant-assert-your-way-out-of-non-determinism-a-practical-qa-strategy-for-llm-applications-fd32e617cdec)

**Key Insight**:
- ✅ **Treat model outputs as probabilistic variables**
- ✅ **Build evaluation systems you can threshold** (not binary pass/fail)
- ✅ **Observable signals** for quality assessment
- ✅ **Operational sanity** in production

**Applicable to ralphd**: For LLM-based steps, use probabilistic validation (confidence thresholds) not binary assertions.

---

## 7. PRODUCTION READINESS CHECKLIST

### ✅ Acceptance Testing
- [ ] Define acceptance criteria per slice in plain English
- [ ] Implement deterministic E2E validation (Playwright or equivalent)
- [ ] Validate **observable functional behavior** from end-user perspective
- [ ] Use BDD framework (Gherkin/Cucumber) for criteria → test mapping
- [ ] Evidence collection: test results, logs, screenshots

### ✅ Quality Gates
- [ ] Implement **policy-driven gates** (not just pass/fail)
- [ ] Automatic gates: validation results, schema checks, security scans
- [ ] Manual gates: review approval, compliance sign-off
- [ ] Gates block progression until criteria satisfied
- [ ] Observable signals for gate decisions (logs, metrics, test results)

### ✅ State Management
- [ ] **Disk-backed state** for all slice execution
- [ ] **Event-sourced history** for state recovery
- [ ] **Idempotent operations** — safe to retry without side effects
- [ ] **Deterministic execution** — same input → same output
- [ ] State persistence between slice runs

### ✅ Slice Definition
- [ ] Each slice is **vertical** (touches all layers)
- [ ] **Acceptance criteria** defined upfront
- [ ] **Implementation** (script or LLM agent)
- [ ] **Deterministic validation** (pass/fail or blocked)
- [ ] **Output pattern matching** → next step routing

### ✅ Pipeline Stability
- [ ] **Event-driven progression** (not polling)
- [ ] **Compensating actions** for failure recovery
- [ ] **Observable state** at each step
- [ ] **Adaptive routing** based on validation output
- [ ] **Fault tolerance** — survives infrastructure failures

### ✅ Evidence & Observability
- [ ] **Append-only event log** (events.log)
- [ ] **Per-step history** (runs.json)
- [ ] **Slice contract** (slices.json)
- [ ] **Global run state** (run.json)
- [ ] **Viewable logs** in UI (scrollable, searchable)

---

## 8. MINIMAL PRODUCTION SLICE EXAMPLE

```yaml
# Slice Definition
id: AT-001
title: "Validate plan structure"
type: script
acceptance_criteria: |
  - Plan file exists and is readable
  - Plan contains required sections: title, description, slices
  - Each slice has: id, title, type, acceptance_criteria
  - No duplicate slice IDs

validation:
  type: deterministic
  command: "bun run ./tools/validate.ts validate-plan"
  expected_output: "✓ Plan validation passed"
  
output_patterns:
  - match: "✓ Plan validation passed"
    action: GoToStep
    target: "AT-002"
  - match: "✗ Plan validation failed"
    action: Blocked
    reason: "Plan structure invalid. Fix and resume."
```

---

## 9. REFERENCES SUMMARY TABLE

| Category | Source | Link | Key Takeaway |
|----------|--------|------|--------------|
| **Acceptance Testing** | AWS Well-Architected | [QA.FT.3](https://docs.aws.amazon.com/wellarchitected/latest/devops-guidance/qa.ft.3-confirm-end-user-experience-and-functional-correctness-with-acceptance-tests.html) | Observable behavior validation in production-like environment |
| **E2E Testing** | Playwright | [Writing Tests](https://playwright.dev/docs/writing-tests) | Deterministic, no flaky timeouts, automatic waits |
| **Acceptance → Tests** | yer.ac | [MCP Pattern](https://yer.ac/blog/2026/01/23/from-acceptance-criteria-to-playwright-tests-with-mcp/) | Plain English criteria → executable validation |
| **CI Discipline** | dev.to | [CI Definition](https://dev.to/srinivasamcjf/continuous-integration-ci-the-missing-engineering-discipline-behind-most-pipelines-4eka) | Deterministic checks, gates, evidence collection |
| **Quality Gates** | NoOps School | [Gates Pattern](https://noopsschool.com/blog/quality-gates/) | Policy-driven enforcement, observable signals |
| **Deployment Gates** | OneUptime | [Implementation](https://oneuptime.com/blog/post/2026-01-30-deployment-gates/view) | Automatic + manual gates between stages |
| **Stateful Workflows** | Dapr | [Workflow Overview](https://docs.dapr.io/developing-applications/building-blocks/workflow/workflow-overview/) | Durable, fault-tolerant, state-managed execution |
| **Fault-Oblivious Workflows** | Cadence | [Workflows](https://cadenceworkflow.io/docs/concepts/workflows) | Deterministic, event-sourced, idempotent |
| **Artifact Persistence** | GitHub | [Artifacts](https://docs.github.com/en/actions/concepts/workflows-and-actions/workflow-artifacts) | Persist outputs, share between jobs |
| **Vertical Slices** | Clean Code Guy | [Architecture](https://cleancodeguy.com/blog/vertical-slice-architecture) | Feature-organized, end-to-end delivery |
| **Vertical Slice TDD** | Outside-In | [Pattern](https://outsidein.dev/react/vertical-slice/) | E2E test → unit tests → implementation |
| **Event-Driven Orchestration** | Medium | [Pattern](https://medium.com/@superwave135/event-driven-orchestration-building-a-stock-market-pipeline-that-actually-works-e64ecab9fc0d) | Event-driven routing, observable state |
| **Durable Execution** | Temporal | [Saga Pattern](https://james-carr.org/posts/2026-01-29-temporal-workflow-orchestration/) | Compensating transactions, failure recovery |
| **Deterministic Testing** | BitDive | [Overview](https://bitdive.io/docs/testing/testing-overview/) | Trace-driven, real-world data verification |
| **LLM QA Strategy** | Medium | [Non-Determinism](https://medium.com/@venkatperi/you-cant-assert-your-way-out-of-non-determinism-a-practical-qa-strategy-for-llm-applications-fd32e617cdec) | Probabilistic validation, confidence thresholds |

---

## 10. NEXT STEPS FOR RALPHD

1. **Implement acceptance criteria schema** (Zod validation in tools/validate.ts)
2. **Add deterministic validation step type** (script with JSON schema output spec)
3. **Implement output pattern matcher** (regex/exact match → action routing)
4. **Add E2E validation preset** (presets/e2e-validation with Playwright integration)
5. **Enhance state persistence** (ensure events.log, runs.json, slices.json are append-only)
6. **Add evidence collection** (capture all validation outputs, logs, screenshots)
7. **Implement review gates** (manual approval step type with state blocking)
8. **Add observability UI** (scrollable logs, step history, state viewer)

