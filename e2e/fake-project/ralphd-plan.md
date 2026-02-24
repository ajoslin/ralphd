# Ralphd Plan

## Outcome

Keep a minimal math module and one deterministic slice test passing.

## Constraints

- Keep implementation tiny.
- No mock logic.
- No extra abstractions.

## Setup

Generate a strict slices state file under `.ralphd/<plan_id>/state/slices.json`.

## Slice Backlog

### Slice S1: math-add-baseline

Implement and validate `add(a, b)` with strict test coverage in `tests/slice1.test.ts`.

## Adaptation Policy

Only parent adaptation may update plan or slices state.
