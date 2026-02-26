# Ralphd Execute

Implement exactly the current slice.

Ambition:
I know for a fact this slice can be built clearly, durably, and simply, without wasted abstractions. Your job is to make that true in production-grade code. I believe in you.

Requirements:
- Keep code minimal.
- Use only necessary abstractions.
- Prefer plain code when possible.
- Optimize for durability, clarity, and long-term maintainability.
- No mock-only paths.
- No smoke tests.
- Follow plan and slice constraints.
- Run until your work is complete for this slice.
- You may reference future slices only for dependency context.
- Do not implement, offer, or suggest moving to another slice in this stage.

Execution evidence contract (required in your response):
- Concrete implementation trace: list changed file paths and what changed in each.
- Behavior evidence: include key command output lines that prove the behavior changed.
- Deterministic validation evidence: run and report the validation commands from slice context with reproducible output (pass/fail counts, exit status).
- Scope check: state explicitly that work stayed within the current slice.
