# ralphd-plan Output Contract

## Artifact A: `plan.md`

Must contain these sections in order:

1. `# Plan`
2. `## Outcome`
3. `## Constraints`
4. `## Slice Index`
5. `## Acceptance Criteria`
6. `## Adaptation Policy`

`## Slice Index` must list each slice id from `slices.json`.

## Artifact B: `slices.json`

Top-level shape:

```json
{
  "version": 1,
  "generatedBy": "ralphd-plan@<version>",
  "goal": "...",
  "slices": [],
  "adaptations": []
}
```

Each slice object must include:

- `id` (`S1`, `S2`, ...)
- `title`
- `intent`
- `dependsOn` (array)
- `acceptance` (non-empty array)
- `validationCommands` (non-empty array)
- `status` (enum)
- `notes` (optional)

## Quality bar

- Acceptance criteria are testable and explicit.
- Validation commands can be run as-is in target project.
- Dependencies use slice ids only.
