# ralphd - "Adaptive Ralph Loop"

Lean slice runner for OpenCode.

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

```bash
./ralphd.sh --project-dir /abs/project --plan ralphd-plan.md
```

State is stored at `.ralphd/<plan_id>/state`.
