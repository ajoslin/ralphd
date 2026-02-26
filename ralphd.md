1. After adapation OR setup llm prompt, if the prd fails the contract, 

run a repair continuation on the adapation/setup with the type failing prompt

The idea is that we can be much more flexible; the inputter could provide a super basic few sentence plan with basic validation conditiosn and we would build the PRD matching the format for them (after a few cycles of back n forth from validator to LLM). make sure the setup prompt notes this too.

2. evaluate how we could move our implementation from shellscript to Plain Old Bun Stdlib Typescript. Because the shell script is getting crazy.

REQUIREMENTS: No mock path, just live path. Super simple linear typescript. Minimal everything.

3. steering doesn't need to happen in steering.md anymore. instead, the ui presents an input that just queues commands straight into the current step's prompt.

4. current validation by LLM method is a bit dumb; it looks for evidence in the logs of the passing of the slice but that isn't really what needs to be there. what is needed is the FILES and TESTS to contain the passing of the slice evidence. If there are no changes (slice required no changes), and tests are there, then we can pass as long as the tests pass.
