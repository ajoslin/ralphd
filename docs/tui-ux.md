# Ralphd TUI UX (Design)

## Goals

- Keep output compact and legible during long runs.
- Show only high-signal state changes by default.
- Make steering one keystroke away.
- Preserve plain-text logs as source of truth.

## Layout

```text
+--------------------------------------------------------------------------------+
| ralphd  plan: ralphd-plan--c2c8eb970f   phase: EXECUTE   attempt: 3/20         |
+--------------------------------------------------------------------------------+
| Slice: S4  guarded-transition-gate-integration                                  |
| Failure class: review   stagnation: 1/4   repair mode: STANDARD                |
| Gates: LLM_VALIDATE [pass] DET_VALIDATE [pass] REVIEW [fail] COUNTEREX [skip]  |
+--------------------------------------------------------------------------------+
| Recent events                                                                    |
| 22:10:12  execute started                                                       |
| 22:11:02  llm_validate PASS                                                     |
| 22:11:19  deterministic PASS                                                    |
| 22:11:33  review FAIL code_review_high_priority_findings                        |
| 22:11:34  repair queued                                                         |
+--------------------------------------------------------------------------------+
| Steering queue (next-consume)                                                   |
| - prioritize login race condition                                               |
| - avoid introducing new adapters                                                |
+--------------------------------------------------------------------------------+
| Keys: [s]teer  [l]ogs  [p]lan  [q]uit-view (pipeline keeps running)             |
+--------------------------------------------------------------------------------+
```

## Interaction model

- `s`: prompt for one-line steering instruction, append to `STEERING.md`.
- `l`: open latest phase log (`less +F`).
- `p`: open plan file and current slice stanza.
- `q`: exit viewer only; does not stop `ralphd`.

## Event model

- Status is event-driven, not constant redraw spam.
- Refresh on: phase change, gate result, failure-class change, commit, adaptation.

## Implementation notes (lean)

- No external TUI framework required for v1.
- Start with bash + `tput` + periodic redraw from `run.json` + latest logs.
- Keep all machine state in `.ralphd/<plan_id>/state/*`.
- TUI is a read/write veneer over existing files (especially `STEERING.md`).
