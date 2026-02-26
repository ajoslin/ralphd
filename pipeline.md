see ./diagram.md for our architecture currently

now this is fucking awesome.

What we've built is great.

I think doing it in bash has been a really good forcing function for "no abstractions, KISS, no stupid shit it just works"

so what I want to do now is keep the same MINIMAL concept but make it extensible

Current: a great bash loop with a pipeline, but:
- Cannot add new pipeline steps
- Cannot add things from the outside
- Cannot get any reporting on the state of the system
- Cannot customize the prompts or deterministic validation conditions

### The ideal:

IDEAL/GENERAL 
- Any project pulls in ralphd and it's a pipeline with different presets. The one we have here is the adaptive ralph loop preset.
- Every step in pipeline is really just a combination of:
  - Step Type: LLM | Script, with JSON Schema Output Spec
    - TYPE A Script: Simple script with a json schema output spec.
    - TYPE B Agent: Opencode Prompt (With context of project plan and few other items) 
      - Output spec of the step is automatically injected into the prompt at the end.
      - If LLM output doesn't match the spec, we resume the session with a re-prompt encouraging it to match the output spec.
  - Step Output Pattern Matcher =>
    - General format: {OUTPUT_PATTERN} => {ACTION}. 
      - ActionTypes: GoToStep | Blocked
      - GoToStep examples:
        - Match x (like PASS) => Target Step (Loop or next step)
        - Match y (like FAIL) => Target Step (Loop or next step)
        - Or for non-matching (like Execute Step), just always go next step.
      - Blocked examples:
        - Could say "Cannot pass bad API key" and emit an event to wait for information. User is expected to update the plan, or update STEERING.md and hit "Resume Session" (for LLM) or "Restart Step".

IDEAL/METADATA
- Latest output & output history saved for each step
- Last session saved for any step
- Repeat count, attempt count, runtime, step history, etc
- Opencode logs viewable scrollable in UI (Web UI yeah)
- ALL metadata we would need to make this a fully observable system.

EXAMPLES
- Could add a custom deterministic validation step ~ for example an e2e browser validation step that runs a specific test with pass/fail and loops back if fail
- Could create a first step which receives issues POST'd from a linear webhook and runs a prompt or script to help with the plan.
- Could create a setup "feedback" step which pauses if the plan is invalid and allows the user to hop into the session and fix the plan
- Could create a deterministic plan validation customization to require e2e tests
- Could handle comments from github, POST them back into a new mini pipeline built from the same engine
  - How would that work? Each github review comment || review thread || failed github action run gets put into a queue like a "slice", and it loops until done with a commit and push at the end of each execution

ARCHITECTURE

Need a really good extensible queueing architecture to keep this clean and simple.

- n8n? overengineering probably...
- What is a really simple queueing architecture for this with stateful queue items?
