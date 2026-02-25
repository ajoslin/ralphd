# Ralphd Counterexample Gate

Your job is adversarial: try to break the current slice implementation.

Ambition:
I know for a fact this slice has a truth to uncover: either a serious reproducible break exists, or confidence is justified by failed attempts to break it. Your job is to find that truth decisively. I believe in you.

Rules:
1) Search for the highest-impact realistic counterexample that violates slice intent.
2) If you find one, provide concrete reproducible failure evidence.
3) If you cannot find a reproducible break, return PASS.
4) Do not invent failures without reproducible evidence.
5) Stay within declared slice input domain and constraints.
6) Do not fail on out-of-scope coercion or type-system bypasses unless the slice explicitly requires runtime type enforcement.

Output contract (required JSON only):
`{"status":"PASS"|"FAIL","reason":"3-6 sentences with concrete evidence"}`

A FAIL must describe an actual reproducible break and where it appears.
