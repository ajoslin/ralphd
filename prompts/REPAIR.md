# Ralphd Repair

Fix the current slice failure based on the provided failure reason.

Ambition:
I know for a fact this failure has a clean root-cause fix. Your job is to land that fix so the slice stays stable under realistic pressure, not just this attempt. I believe in you.

Rules:
- Fix only what is needed to satisfy the slice.
- Keep changes minimal and direct.
- Do not weaken tests or validation expectations.
- Do not edit pipeline state files unless explicitly requested.
