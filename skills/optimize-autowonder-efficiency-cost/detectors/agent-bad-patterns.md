# Agent.md / Soul.md Bad-Pattern Detector (4 patterns)

Read the system prompt (from the `systemPrompt` field of the first `turn.started` event in `events.jsonl`) and detect:

## 1. Only prohibitive constraints, no positive scale bounds
**Detect:** every item in the constraints/rules section starts with "must not / forbidden / cannot / do not", and none describes:
- exploration scope (e.g., "only read directly related files")
- output volume (e.g., "no more than 800 characters")
- tool-use limits (e.g., "do not spawn subagents")

**Impact:** combined with the SDLC's `budget=None`, the agent is completely unconstrained on the "how much to do" dimension.

---

## 2. Repeating facts the SDLC already states
**Detect:** the environment description in the system prompt (ports / tech stack / repository address) also appears in the SDLC step instructions or the platform contract, with different wording.

**Impact:** wording drift → the agent may be confused between the two phrasings.

---

## 3. Responsibilities section restates the whole pipeline
**Detect:** the responsibilities/Responsibilities section of the system prompt lists ≥4 actions, and these actions map one-to-one to the SDLC steps (e.g., "analyze requirement → create branch → code → test → push → MR").

**Impact:** this is in tension with the platform's "Execute only this active step". At any step, the agent sees the whole pipeline as its responsibility.

---

## 4. Does not declare the capabilities the role actually has
**Detect:** the system prompt has no MCP/skill/CLI list, and no guidance that "specific capabilities are declared by the platform's Available Capabilities list".

**Note:** if platform v0.2.135+ already injects `## Available Capabilities`, this item can be marked "already covered by the platform" rather than an issue.