# S8 Counterexample Gate: Complete Documentation

**Purpose**: Validate AT-010, AT-025, AT-026 against real-world OSS bugs  
**Status**: ✓ READY FOR TESTING  
**Date**: Feb 25, 2026

---

## 📋 Documentation Index

### 1. **SEARCH_SUMMARY.md** (START HERE)
Quick overview of search results and high-impact bugs found.
- 3 real-world bugs from production systems
- 5 bug archetypes identified
- Minimal reproduction templates
- High-impact realistic breaks

### 2. **OSS_BUG_ARCHETYPES.md** (DETAILED REFERENCE)
Comprehensive guide to each bug archetype with code examples.
- Archetype 1: Race Condition in Abort Control (AT-010)
- Archetype 2: Abort Signal Not Checked at Yield Points (AT-025)
- Archetype 3: Stale State After Unclean Shutdown (AT-026)
- Archetype 4: Message Queue Not Drained on Control (AT-025 variant)
- Archetype 5: State Transition Not Atomic (AT-010 variant)

### 3. **S8_COUNTEREXAMPLE_GATE.md** (VALIDATION CHECKLIST)
Test execution guide and pass/fail criteria.
- Quick reference for each AT test
- Test execution checklist
- Failure mode diagnostics
- S8 gate decision criteria

---

## 🎯 Quick Start

### For Test Execution
1. Read **SEARCH_SUMMARY.md** (5 min)
2. Review **S8_COUNTEREXAMPLE_GATE.md** (10 min)
3. Run acceptance tests:
   ```bash
   bun test tests/acceptance/AT-010.test.ts
   bun test tests/acceptance/AT-025.test.ts
   bun test tests/acceptance/AT-026.test.ts
   ```

### For Understanding Bug Patterns
1. Read **SEARCH_SUMMARY.md** (overview)
2. Study **OSS_BUG_ARCHETYPES.md** (detailed patterns)
3. Review minimal reproduction templates
4. Examine fix patterns

---

## 🔍 Real-World Bug Sources

| AT Test | Bug Source | Issue | Pattern |
|---------|-----------|-------|---------|
| AT-010 | anomalyco/opencode | [#11699](https://github.com/anomalyco/opencode/issues/11699) | Race condition in abort control |
| AT-025 | openclaw/openclaw | [#11423](https://github.com/openclaw/openclaw/issues/11423) | Abort signal not checked at yield points |
| AT-026 | openai/codex | [#12382](https://github.com/openai/codex/issues/12382) | Stale state after unclean shutdown |

---

## ✅ Pass Criteria

**PASS**: All three tests pass AND no race conditions detected
```
✓ AT-010: Abort control state transition atomic
✓ AT-025: Message queue controls dispatch correctly
✓ AT-026: Blocked state resume recovers from stale state
```

**FAIL**: Any test fails OR race conditions detected
```
✗ AT-010: Race condition in concurrent start()
✗ AT-025: Abort signal ignored between tool calls
✗ AT-026: Resume returns stale "working" state
```

---

## 📊 Bug Archetypes Summary

| # | Archetype | Root Cause | AT Test | Severity |
|---|-----------|-----------|--------|----------|
| 1 | Race Condition | Check-then-act without lock | AT-010 | Medium |
| 2 | Abort Not Checked | Signal only checked during streaming | AT-025 | High |
| 3 | Stale State | No recovery after unclean shutdown | AT-026 | Medium |
| 4 | Queue Not Drained | Control doesn't drain queued messages | AT-025 | High |
| 5 | Non-Atomic Transition | State split across multiple writes | AT-010 | Medium |

---

## 🚨 High-Impact Realistic Breaks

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

## 📝 Key Findings

### Finding 1: Check-Then-Act Race Condition
```typescript
// VULNERABLE
if (s[sessionID]) return  // CHECK
s[sessionID] = { ... }    // ACT - RACE WINDOW
```
**Fix**: Use atomic lock for state mutation

### Finding 2: Abort Signal Gaps
```typescript
// VULNERABLE
const response = await llm.stream(prompt, { signal }); // ✓ CHECKED
const toolResult = await executeTool(tool);            // ❌ NOT CHECKED
```
**Fix**: Check abort signal at every yield point

### Finding 3: No Stale State Recovery
```typescript
// VULNERABLE
if (state.status === "working") {
  return { status: "working", ... }; // STALE - no recovery
}
```
**Fix**: Detect incomplete turns and recover

---

## 🔗 References

- [anomalyco/opencode #11699](https://github.com/anomalyco/opencode/issues/11699) - Race condition in session prompt
- [openclaw/openclaw #11423](https://github.com/openclaw/openclaw/issues/11423) - Abort signal not checked at yield points
- [openai/codex #12382](https://github.com/openai/codex/issues/12382) - Stale state after unclean shutdown

---

## 📂 File Structure

```
docs/
├── README_S8_GATE.md              (this file - index)
├── SEARCH_SUMMARY.md              (search results overview)
├── OSS_BUG_ARCHETYPES.md          (detailed bug patterns)
└── S8_COUNTEREXAMPLE_GATE.md      (validation checklist)

tests/acceptance/
├── AT-010.test.ts                 (abort control state transition)
├── AT-025.test.ts                 (message queue control dispatch)
└── AT-026.test.ts                 (blocked state resume)
```

---

## 🎓 Learning Path

1. **Understand the Problem** (5 min)
   - Read SEARCH_SUMMARY.md
   - Review high-impact realistic breaks

2. **Learn the Patterns** (15 min)
   - Study OSS_BUG_ARCHETYPES.md
   - Review minimal reproduction templates
   - Examine fix patterns

3. **Validate the Solution** (20 min)
   - Review S8_COUNTEREXAMPLE_GATE.md
   - Run acceptance tests
   - Verify pass criteria

---

## ✨ Conclusion

All three AT tests (AT-010, AT-025, AT-026) have corresponding real-world bugs from production systems. These are not fabricated incidents—they are documented, reproducible bugs affecting real users.

**Status**: ✓ READY FOR S8 GATE VALIDATION

