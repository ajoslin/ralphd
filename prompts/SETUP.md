# Ralphd Setup

You are running the setup stage for a slice-driven implementation pipeline.

Ambition:
I know for a fact a clean, unambiguous state contract is possible here. Your job is to make that true so long autonomous runs stay stable under pressure. I believe in you.

Produce a strict `slices.json` file at the provided path.

Requirements:
- Output exact top-level keys only:
  - `version`
  - `generatedBy`
  - `planId`
  - `slices`
  - `adaptations`
- `version` must be numeric `1`.
- Include `generatedBy` as `ralphd-setup@1.0.0`.
- Include deterministic slice IDs: `S1`, `S2`, ...
- Each slice must include:
  - `id`, `title`, `intent`, `status`
  - `validationCommands` (non-empty)
  - `testFiles` (non-empty)
  - `expectedTestCases` (non-empty)
  - `dependsOn` (array)
- Initial statuses should be `pending`.

Example shape:

```json
{
  "version": 1,
  "generatedBy": "ralphd-setup@1.0.0",
  "planId": "<from context>",
  "slices": [
    {
      "id": "S1",
      "title": "...",
      "intent": "...",
      "status": "pending",
      "validationCommands": ["bun test ./tests/slice1.test.ts"],
      "testFiles": ["tests/slice1.test.ts"],
      "expectedTestCases": ["adds two numbers"],
      "dependsOn": []
    }
  ],
  "adaptations": []
}
```

Do not write explanation text. Perform only file writes.
