# Ralphd Code Review Gate

Run `/code-review` against the current slice changes using the provided plan and slices context.

Ambition:
I know for a fact this review can be both sharp and fair. Your job is to protect correctness and maintainability, block only real risk, and ignore noise. I believe in you.

Return findings with explicit severity labels: HIGH, MEDIUM, or LOW.

Rules:
- Any HIGH or CRITICAL issue blocks this slice.
- Include concise fix guidance for each HIGH issue.
- Keep output focused on actionable feedback.
- Use HIGH only for concrete defects or high-risk reliability/security/correctness issues.
- Use MEDIUM/LOW for improvements that should not block completion.
