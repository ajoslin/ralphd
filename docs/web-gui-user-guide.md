# Web GUI User Guide

The Web GUI is a live operator surface over `.ralphd/<plan_id>/state`.

## Start

Run `ralphd` in interactive mode (default on TTY):

```bash
./ralphd.sh --project-dir /abs/project --plan ralphd-plan.md --preset ./presets/adaptive-ralph-loop
```

The runner emits a dashboard URL in `events.log` and the TUI status line.

## Live Dashboard

- Pipeline graph shows step nodes and route edges
- Slice sidebar shows current slice statuses
- Step detail shows run history, latest output, route, and related logs
- Session panel exposes copyable opencode session command

## Controls

Use controls for live intervention:

- `pause`
- `abort`
- `retry`
- `resume`

Steering messages are queued and persisted to `STEERING.md`.

## Health and troubleshooting

- `GET /health` returns `{"status":"ok"}` when server is healthy
- `GET /events` streams event updates as SSE
- If browser disconnects, refresh `/dashboard` to reconnect against persisted state

## Deterministic validation workflow

For production-readiness checks, run:

```bash
bun test ./tests/acceptance/AT-035.test.ts
bun test ./tests/e2e/adaptive-ralph-loop.test.ts
```

Both tests validate dashboard/state coherence over adaptive loop execution.
