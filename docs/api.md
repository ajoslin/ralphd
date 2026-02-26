# ralphd API Notes

This document is the practical API surface for running and operating `ralphd`.

## Runner CLI

```bash
./ralphd.sh --project-dir /abs/project --plan ralphd-plan.md [--preset /abs/preset] [--plain]
```

Common flags:

- `--project-dir`: target repo
- `--plan`: plan markdown
- `--preset`: preset directory with `pipeline.json`
- `--plain`: disable interactive UI

## OC wrapper CLI

Entry point: `./oc` (backed by `tools/oc.ts`).

Examples:

```bash
./oc serve --port 4096
./oc health --port 4096
./oc session create --title "ralphd"
./oc session abort --id <session_id>
./oc prompt --session <session_id> --prompt "..."
./oc events --session <session_id>
```

## UI server HTTP endpoints

Entry point: `tools/ui-server.ts`

- `GET /health`: liveness check
- `GET /dashboard`: live dashboard page
- `GET /preset-editor`: preset editor page
- `GET /events`: SSE stream
- `GET /api/dashboard-state`: current dashboard JSON model
- `POST /api/steering`: queue steering text
- `POST /api/controls/:action`: action in `{pause|abort|retry|resume}`

## State contract

State root:

```text
.ralphd/<plan_id>/state
```

Files:

- `run.json`: global status (`phase`, `status`, `currentSliceId`, `currentStepId`, `sessionId`)
- `slices.json`: slice-level status and validation contract
- `events.log`: append-only operator timeline
- `slices/<slice_id>/runs.json`: completed step run records
- `slices/<slice_id>/latest-output.json`: latest structured output snapshot

All writes are atomic temp-write + move operations.
