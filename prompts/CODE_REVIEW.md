# Ralphd Code Review Gate

Run `/code-review` against the current slice changes using the provided plan and slices context.

Return findings with explicit severity labels: HIGH, MEDIUM, or LOW.

Rules:
- Any HIGH or CRITICAL issue blocks this slice.
- Include concise fix guidance for each HIGH issue.
- Keep output focused on actionable feedback.
