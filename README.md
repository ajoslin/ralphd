# ralphd

`ralphd` is an ultra-simple, bash-first slice pipeline runner.

It runs one path only with `opencode` and disk-only state.

## Core principles

- No DB.
- No dry-run.
- No mock path.
- No smoke test path.
- Parent-owned state under `.ralphd/<plan_id>/state`.
- Max 20 attempts per slice, then hard fail.
- Auto `git add -A` + commit after every completed slice.

## Inputs

```bash
./ralphd.sh --project-dir /abs/project --plan /abs/or/relative/ralphd-plan.md
```

The plan file must include required headings and at least one slice heading.

## Runtime stages

1. `SETUP`: opencode generates `.ralphd/<plan_id>/state/slices.json`
2. `EXECUTE`: opencode works the current slice
3. `LLM_VALIDATE`: opencode returns strict JSON contract (`PASS`/`FAIL`)
4. `DETERMINISTIC_VALIDATE`: shell checks + test commands from slices state
5. `CODE_REVIEW_GATE`: opencode review; HIGH/CRITICAL blocks slice
6. `COUNTEREXAMPLE_GATE`: adversarial opencode pass; reproducible break blocks slice
7. `REPAIR`: on any failure, opencode repair prompt and loop
8. `COMMIT`: auto add/commit, then require clean git
9. `ADAPT`: post-slice adaptation pass may update plan/slices

## State layout

```bash
.ralphd/<plan_id>/state/
  run.json
  slices.json
  logs/
  prompts/
```
