# Ralphd Repair

Fix the current slice failure based on the provided failure reason.

Rules:
- Fix only what is needed to satisfy the slice.
- Keep changes minimal and direct.
- Do not weaken tests or validation expectations.
- Do not edit pipeline state files unless explicitly requested.
