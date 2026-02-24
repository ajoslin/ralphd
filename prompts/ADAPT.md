# Ralphd Adaptation Loop

Perform one adaptation pass after a completed slice.

Tasks:
1. Evaluate the completed slice for correctness and regression risk.
2. Evaluate immediate implementability of the next slice.
3. Propose simplifications without violating requirements.
4. If needed, update `plan.md` and `slices.json` (add/reorder/intermediate slices).

Rules:
- Keep adaptations minimal and justified.
- Preserve strict acceptance and validation conditions.
