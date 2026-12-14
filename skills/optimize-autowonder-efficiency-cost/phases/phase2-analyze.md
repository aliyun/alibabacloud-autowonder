# Phase 2: Deep Analysis

## Core Method: Cross-Analysis of SDLC Instructions × Execution Behavior × Logs × Agent Behavior

For each SDLC step of each agent, perform the following analysis. This is not a shallow grep scan; like an experienced engineer reviewing execution records, synthesize multi-dimensional data to make judgments.

---

## 2.1 Three-Way Partitioning (global + per step)

Use strict three-way partitioning to split each step's wall clock into WAIT / STREAM / TOOL:

- **WAIT** = the silence after tool_result and before the model's first token (pure model reasoning latency)
- **STREAM** = between model output lines (token generation in progress)
- **TOOL** = from tool_use to tool_result (actual tool execution)

See `detectors/three-way-partition.md` for the detailed algorithm.

**Output:** each step's duration + WAIT/STREAM/TOOL shares + WAIT median + round-trip count.

---

## 2.2 Behavior Signal Detection

Detect, step by step, the 8 empirically verified waste patterns:

| Signal | Detection method | See |
|---|---|---|
| wasted subagent dispatch | tool=Agent in tool_use + the main line doing the same Read/Grep synchronously | `detectors/behavior-signals.md` |
| step-boundary redo | agent.message stream contains specific keywords | same as above |
| browser/tool downloads | bash.call contains playwright install / large npm install | same as above |
| CR rerunning tests | vitest/mvn test/go test appears in the CR dispatch | same as above |
| exhaustive capability probing | repeated which/npm view/ls looking for nonexistent tools | same as above |
| breadth search with no contribution | Read file count vs diff changed-file count | same as above |
| hand-rolled coverage tooling | Write a custom script to compute coverage | same as above |
| abandoning the turn after a background task | long command in background + no completion_requested in the turn | same as above |

---

## 2.3 Semantic Analysis (the core differentiating capability)

For each step, perform the following cross-analysis:

### Inputs
1. **SDLC step instruction** (instructionMd): what the agent is asked to do
2. **Agent.md + Soul.md** (system prompt): the agent's role boundaries
3. **agent event sequence** (tool_use / tool_result / thinking / message): what the agent actually did
4. **three-way partition data**: where the time went
5. **evidenceRefs + artifact.sealed**: what was produced

### Analysis Dimensions

**A. Instruction-vs-behavior alignment**
- The instruction says to do X → did the agent do it?
- The agent did something the instruction did not mention → is it reasonable inference (e.g., reading upstream deliverables) or unconstrained expansion (e.g., building a framework from scratch)?
- Criterion: if that action were removed, would the step's deliverables still be complete?

**B. Tool-use efficiency**
- Read/Grep/Bash/Agent/Write proportions
- The Top-5 most time-consuming commands, judging each: necessary / duplicate / environment-caused / avoidable
- How many times the same file was read (>2 may mean the agent is guessing in a loop)

**C. Output volume and structure**
- Total character count of the agent.message stream (a direct measure of STREAM time)
- Whether a fixed template was followed (template → output is contained; no template → may balloon)
- Whether comment content is structured (section headings vs one big prose block)

**D. Handoff with adjacent steps**
- Did the current step redo work the previous step already accepted?
- Are the files in evidenceRefs newly produced or referencing the previous step?
- Was the work item status changed in the correct step?

**E. Environment-and-capability alignment**
- The instruction requires a tool (e.g., code MCP) → is it in the platform's Available Capabilities?
- How much time did the agent spend probing a nonexistent capability?
- If the capability is unavailable, is the agent's fallback behavior reasonable (record it directly vs exhaustive probing)?

---

## 2.4 SDLC Bad-Pattern Scan

Read sdlc.json directly and detect the eight patterns in each step's instructionMd. See `detectors/sdlc-bad-patterns.md`.

---

## 2.5 Agent.md/Soul.md Bad-Pattern Scan

Read the system prompt and detect the four patterns. See `detectors/agent-bad-patterns.md`.

---

## 2.6 Prompt Injection Check

Verify that the platform-side fact injection is in place. See `detectors/prompt-injection-check.md`.

---

## 2.7 Cross-Step Reuse Analysis

See `detectors/cross-step-reuse.md`.

---

## 2.8 Environment Anomaly Detection

See `detectors/env-anomaly.md`.

---

## Output

Create `~/aw-diagnosis-{date}/observation.md` with this structure:

```markdown
# Execution Observation Record

## Global Overview
- Total duration: Xm Ys
- Three-way partition: WAIT X% / STREAM Y% / TOOL Z%
- Agents: DEV Xm / CR Ym / QA Zm

## Per-Step Partition Table
(table)

## DEV · Step 400164 "Requirement Analysis"
### Three-Way Partition
### Behavior Signals
### Semantic Analysis
### Issues Found

## DEV · Step 400165 "Coding Implementation"
...

(one section per step)
```

## Analysis Principles

When performing the above analysis, follow the principles under the `principles/` directory:
- `analysis-principles.md` — evidence first, not inference
- `good-sdlc-criteria.md` — the three positive criteria for a good SDLC
- `platform-vs-business.md` — the boundary between platform facts and business instructions
- `evidence-standards.md` — evidence levels (empirical / inferred / zero-impact)

---

## 2.9 Gate / Checklist / Budget Configuration Derivation (throughout the analysis)

**This is not something to do only in Phase 4 — think about it concurrently while analyzing each step's behavior.**

### Method: derive configuration backward from behavior problems

For each problem found in a step, immediately assess whether it can be solved through the three-layer mechanism:

| Problem found | Solvable with budget notes? | Solvable with checklist? | Hard-blockable with gatePolicy? |
|---|---|---|---|
| agent spawned a subagent | ✓ "do not spawn subagents" | — | — |
| agent downloaded a new tool | ✓ "do not download new tools" | — | — |
| agent completed without writing evidence | — | ✓ "evidence saved to evidence/" | ✓ `evidenceRequired:true` |
| agent wrote the report in prose | ✓ "follow the template strictly" | ✓ "fields complete" | — |
| agent reran upstream tests | ✓ "do not run tests" | — | — |
| agent forgot to change the work item status | — | ✓ "work item status updated" | — |
| agent completed without pushing | — | ✓ "branch pushed" | ✓ gitDelivery available |

### Principles for using the three-layer mechanism

```
budget notes  → behavior boundaries (what is not allowed) → soft constraint, guided only by the prompt
checklist     → delivery check items (what has been completed) → medium constraint, reminder + optional hard block
gatePolicy    → quality floor (what must exist) → hard constraint, no completion unless it passes
```

### Principles for writing budget notes (distilled from practice)

1. **Write behavior boundaries only, not numbers** — "do not spawn subagents" is more effective than "at most 25 calls" and does not push the agent to go through the motions
2. **Every item is "do not do X"** — positive constraints are less precise than negative ones (agents comply with prohibitions far more than with suggestions)
3. **Map one-to-one to the step's measured problems** — do not invent; every note stems from actually observed waste behavior

### Principles for writing the checklist

1. **They are delivery check items, not execution steps** — "code committed" rather than "run git add && git commit"
2. **Each item is independently verifiable** — the agent can judge "yes/no" itself without external information
3. **Align with gatePolicy** — if an item's failure would cause gate rejection, put it in the checklist so the agent pays attention early
4. **No more than 6 items** — too many get ignored by the agent

### Principles for configuring gatePolicy

1. **evidenceRequired: true** — enable it whenever the step has substantive output (code/report/logs)
2. **requiredArtifacts** — use directory prefixes only (e.g., `"evidence/"`), not exact file names (the agent's naming may differ)
3. **checklistRequired** — usually off (the checklist is guidance, not a hard block; hard blocks easily cause repeated retries over a missed minor item)
4. **verificationCommands** — if there is a clear verification command (e.g., `npm test`), let the runtime gate run it itself; more reliable than having the agent run it

### How to reflect this in each step's Phase 2 analysis

In each step's semantic-analysis conclusion, append a "configuration derivation" subsection:

```markdown
### Configuration Derivation (400165 coding implementation)
- budget notes: "this step only codes and writes test cases; do not run tests" (source: observed the agent running tests in the coding step)
- checklist: ["work item status updated", "code committed", "test cases written"] (source: three deliverables)
- gatePolicy: evidenceRequired=false (the coding step produces no evidence files; the output is the code itself)
```

This way, when Phase 4 generates the plan, each step's gate/checklist/budget has an empirical basis rather than being designed from thin air.

---

## 2.10 Conclusion Self-Review (preventing our own mistakes)

**In our own three rounds of practice we repeatedly overturned our own conclusions. Internalize these lessons as self-review rules:**

### Common misattributions

| Mistake we made | Correct approach |
|---|---|
| "P5 cache already warmed is cross-round contamination" → actually HOME cannot be overridden, so the npm cache is shared by design | check the actual code such as `isBlockedEnvKey` before concluding |
| "esbuild 19s was caused by the platform step boundary" → actually the repos directory is not touched between steps at all | verify with the actual logic of `sealStepAttempt`; do not trust the agent's self-attribution |
| "400165 was slow due to model variance" → actually TOOL surged (downloading chromium 5m29.6s) | call count alone is not enough; you must look at the absolute TOOL duration after partitioning |
| "P-C3 evidence attribution is 100% broken" → actually no consumer depends on this field | all six checks are 0; it is a latent defect, not a current failure |
| "STREAM cannot be compressed" → STREAM dropped 12m39s (48.5%→36.8%) | STREAM is coupled to "how many actions must be narrated"; reducing repeated work compresses it indirectly |

### Self-review checklist (run every conclusion through it)

- [ ] Does this conclusion have direct execution-data support (timestamp + command)?
- [ ] Is the agent's self-report ("output was cleared") a fact or its own misattribution?
- [ ] Did I look only at call count and not duration (or vice versa)?
- [ ] Did this problem actually cause consequences this round, or is it only theoretically a problem?
- [ ] Did I attribute phenomena caused by two different reasons to the same one?
- [ ] Does this causal attribution have a control group? (does another dispatch/step under the same conditions show the same phenomenon; "correlation" without a control is only correlation, not causation)
- [ ] Before writing the conclusion into the report, did I reopen the logs and verify the evidence item by item, rather than relying on impressions from the analysis?

---

## 2.11 Insight: Indirect STREAM Compression

**Global STREAM dropped from 31m54.7s (48.5%) to 19m15.6s (36.8%), a reduction of 12m39.1s — the largest single change globally.**

Mechanism: STREAM = the model's output volume, and output volume is strongly coupled to "how many actions it must narrate". When the agent no longer redoes evidence, no longer enumerates versions, and no longer builds a harness from scratch, the reasoning and narration it needs to output decrease in step.

**⇒ The platform/SDLC cannot directly command the model to talk less, but it can compress STREAM indirectly by eliminating repeated work.**

In analysis: if a step's STREAM share is >60% and it is not a hard-template-constrained step, check for the pattern "did something unnecessary, then spent a lot of STREAM narrating it".

---

## 2.12 Three-Layer Prompt Delivery Strength (affects where recommendations go)

| Layer | Measured volume | Delivery strength | What to put here |
|---|---|---|---|
| system prompt (Agent.md + Soul.md) | ~500-700 characters | **forced every turn** | role boundaries, positive scale bounds (Scale) |
| platform contract (runtime-contract.md) | ~20KB | **read once at the first step only; later relies on session history** | the full contract (but key facts must also be in the step prompt) |
| per-turn step prompt | ~2-3KB | **forced every step** | SDLC instruction + budget notes + checklist + dynamic lists |

**Lesson from practice:** 400166 reused output correctly not because of the Artifact Lifecycle in the contract (the agent did not reread the contract at that step), but because of the `## Already Accepted Output` list forcibly injected every step.

**⇒ To ensure a rule/fact takes effect, it must go into the per-turn step prompt (instructionMd / checklist / gate), not only Agent.md (present every turn but limited in volume) or the contract (unstable delivery).**

This directly determines "where" optimization recommendations go:
- behavior boundaries (what is not allowed) → the 【Budget Constraint】 section of instructionMd (forcibly delivered every step)
- delivery check items → checklist (rendered every step)
- role-level general constraints → the Scale section of Agent.md (forced every turn)

---

## 2.13 Within-Step Comparison for Concurrency Contention (a stronger evidence method)

The baseline can only compare across steps (window ② 10.86s vs other steps 2.1-3.0s), which has the confound that "steps are inherently different".

**A stronger method: compare before/during/after within the same step, eliminating between-step differences:**

```
Before dispatch → WAIT median 3.43s (no subagent)
During run      → WAIT median 9.72s (subagent running)    ← 2.8× elevation
After return    → WAIT median 3.67s (no subagent)
```

Same step, same model, same context; the only variable is "whether a concurrent subagent is running" ⇒ causation is established.

If analysis finds a step's WAIT abnormally high (median >5s), first check whether a subagent is running concurrently. If so, use this three-segment comparison to quantify the contention cost.