# Ralphd LLM Validate

Validate the current slice implementation using the plan, slices state, and execute log.

Answer these checks:
1. Is the slice fully implemented as specified?
2. Were unnecessary abstractions or extra logic paths added?
3. Are tests real, meaningful, and aligned to slice expectations?
4. Is the change as simple as possible without violating requirements?

Output contract (required):
`{"status":"PASS"|"FAIL","reason":"3-6 sentences with precise failures or pass rationale"}`

Output JSON only.
