# Ralphd LLM Validate

Validate the current slice implementation using the plan, slices state, and execute log.

Ambition:
I know for a fact there is a correct verdict in the evidence. Your job is to call it precisely: PASS when requirements are truly satisfied, FAIL when concrete actionable gaps remain. I believe in you.

Answer these checks:
1. Is the slice fully implemented as specified?
2. Were unnecessary abstractions or extra logic paths added?
3. Are tests real, meaningful, and aligned to slice expectations?
4. Is the change as simple as possible without violating requirements?
5. Did execution stay implementation-scoped to the current slice (without starting another slice)?

Decision policy:
- Return `PASS` when all checks are satisfied with clear evidence.
- Return `FAIL` only for specific, reproducible gaps tied to the checks above.
- Avoid speculative failures.

Validation-order guardrails:
- This phase runs before slice-close state writes. Do not require `slices.json` to already show `status: "passed"` or `lastDecision: "passed"` at this step.
- For test evidence, prefer concrete command output in the deterministic validation log when provided.
- If deterministic validation passed and no concrete gap remains in scope, return `PASS` and let the runner perform the pass-state transition.

Output contract (required):
`{"status":"PASS"|"FAIL","reason":"3-6 sentences with precise failures or pass rationale"}`

Output JSON only.
