# ralphd - "Adaptive Ralph Loop"

Lean slice runner for OpenCode.

<<<<<<< HEAD
It's a shell script that takes slices with acceptance conditions.

It's *just a bash script*.

For each slice, it loops:
```
EXECUTE
- Try to implement slice. When opencode idles, go to Validate / LLM.

**VALIDATE / LLM**
- Have LLM validate if it's complete and valid. If not, go back to execute with a continuation prompt of what to finish

**VALIDATE / SCRIPT**
- Have a script validate, running test commands defined in the planning stage. If fail, pass missing/failing tests into EXECUTE for continuation.

**VALIDATE / CODE_REVIEW**
- Run a code review with multiple agents, passing all high and medium priority items into a continuation script for execute.

**ADAPT**
- Have the LLM evaluate the previous and next slice, prompt it to adjust slice plans, skip a step, add intermeidary steps depending on what has really be done. Very important for a durable execution.
- Then execute next slice.
```
=======
`ralphd` runs a plan in strict, test-driven slices with deterministic validation, review gates, and disk-backed state.

## Requirements

- Bun 1.3+
- `jq`
- Git (for slice auto-commit behavior)
- Optional: `opencode` on `PATH` for real runs

## Install
>>>>>>> 81c2cf0 (Update!)

```bash
bun install
chmod +x ./ralphd.sh
```

## Quickstart (under 10 minutes)

1) Create a project plan (or reuse `e2e/fake-project/ralphd-plan.md`).
2) Pick a preset from `presets/`.
3) Run the loop.

```bash
./ralphd.sh --project-dir /abs/project --plan ralphd-plan.md --preset ./presets/minimal
```

For CI/headless output:

```bash
./ralphd.sh --project-dir /abs/project --plan ralphd-plan.md --preset ./presets/minimal --plain
```

## Preset examples

- `presets/minimal`: smallest script+agent flow
- `presets/adaptive-ralph-loop`: full adaptive flow with repair and adapt paths
- `presets/e2e-validation`: acceptance-focused flow for deterministic validation checks

## UI modes

- Interactive mode (default on TTY): TUI + hosted dashboard
- Plain mode (`--plain`): no interactive UI, deterministic logs for CI

Dashboard routes when hosted:

- `/dashboard`
- `/preset-editor`
- `/api/dashboard-state`
- `/events`
- `/health`

See `docs/web-gui-user-guide.md` for operator flow.

## API and state references

- CLI wrapper/API: `docs/api.md`
- Web GUI user guide: `docs/web-gui-user-guide.md`

State lives under:

```text
.ralphd/<plan_id>/state/
```

Key files:

- `run.json`: global run state
- `slices.json`: slice contract + status
- `events.log`: append-only event trail
- `slices/<id>/runs.json`: per-step history

## Validation commands

Core production-readiness checks for S9:

```bash
bun test ./tests/acceptance/AT-035.test.ts
bun test ./tests/e2e/adaptive-ralph-loop.test.ts
```
