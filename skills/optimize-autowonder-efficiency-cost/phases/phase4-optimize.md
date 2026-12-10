# Phase 4: Optimization Plan Generation

## Principles

1. **Do not change the original delivery semantics** — core flows such as branch creation / coding / testing / push / MR / comments / handoff stay untouched
2. **Only eliminate empirically proven waste and ambiguity** — no preventive "might be useful" changes
3. **Every change is verifiable** — attach expected signals (what should / should not be seen after a rerun)
4. **Do not assume the business shape** — do not hard-code any tool name / version / path

## Generated Content

### For each agent's Agent.md / Soul.md

```markdown
# {role name}

## Role
...
## Scope
(one-sentence deliverable)
## Boundaries
(keep the effective prohibitions)
## Scale
(add positive scale constraints based on problems found in testing)
```

### For each SDLC step

```json
{
  "instructionMd": "the optimized instruction (including the 【Budget Constraint】 section)",
  "checklistJson": "[{\"id\":\"...\",\"text\":\"...\"}]",
  "gatePolicyJson": "{\"evidenceRequired\":true,...}"
}
```

### Change Notes

Each rewrite directory contains `CHANGES.md`:
- field-by-field comparison (original → new + rationale)
- semantics-preservation confirmation table
- expected-effect signals

## Output

```
~/aw-diagnosis-{date}/
├── {dev-role-name}-rewrite/
│   ├── agent-profile.md
│   ├── sdlc-steps.json
│   └── CHANGES.md
├── {cr-role-name}-rewrite/
│   ├── ...
├── {qa-role-name}-rewrite/
│   ├── ...
└── verification.md         ← the post-rerun verification plan
```

---

## Cross Review (mandatory after generating the plan)

**Three review dimensions distilled from the pits we hit in three rounds of practice:**

### 1. Authenticity Review — does the plan correspond to the Phase 2/3 problems

| Check | How |
|---|---|
| Does each budget note correspond to a measured waste? | trace back the Phase 2 observations to find the specific seq/timestamp/command |
| Does each checklist item correspond to a required output of the step? | cross-check artifact.sealed's fileCount and evidenceRefs |
| Could the gatePolicy settings wrongly reject? | check whether `requiredArtifacts` uses a directory prefix (trailing `/`) and whether the file names the agent reports can match |
| Does the removed instruction passage truly have no delivery value? | reread the original instruction and confirm what was removed is "prose papering over platform gaps", not a "core delivery action" |

**Real pits we hit:**
- `requiredArtifacts: ["evidence/"]` → the controller layer did exact matching → it never passed (until prefix matching was fixed)
- removed "when a frontend UI is involved, add a real-browser acceptance path" → but gave no fallback note → it actually needs to say "only run what the repository already has"
- wrote `maxMinutes: 3` in the budget notes → may push the agent to go through the motions on complex tasks (later removed the number and kept only behavior boundaries)

### 2. Effectiveness Review — can the plan actually solve the problems

| Check | How |
|---|---|
| Can the agent comply with the budget-note constraints? | see whether similar constraints in the Scale section were obeyed in testing (e.g., "do not spawn subagents" indeed spawned none in round three) |
| Could the gate cause infinite retries? | confirm the agent is told in the instruction what the gate checks (e.g., "the gate verifies this directory is non-empty; missing it will be rejected") |
| Does the hard template cover all required fields? | cross-check all information items mentioned in the original prose requirement |
| Is the platform's Available Capabilities in effect? | check whether runtime-contract.md has that section (requires executor v0.2.135+) |
| Could the newly written constraints ban concurrency too? | full-text search your own instructionMd: "do not put it in the background" / "forbidden `&`" / "execute one by one" / "serial" means you hit pattern 8b. Long-command steps may only use the fixed 【Execution Method】 template |

**We hit this one ourselves:** the first version wrote the constraint as "execute in the foreground within the current turn; do not put it in the background", targeting the `&` character rather than the turn boundary, incidentally banning the safe parallel pattern `cmd1 & cmd2 & wait`. Measured data shows three foreground calls in the same step take only 119.6 seconds concurrently vs about 358 seconds serially — one inverted sentence triples the wall clock.

### 3. Completeness Review — any omissions or a narrow local view

| Check | How |
|---|---|
| Did you optimize only the longest step and ignore structural problems in short steps? | review the SDLC bad-pattern scan results for all steps |
| Did you fix the SDLC but miss Agent.md? | are all four S1-S4 problems reflected in the Agent.md rewrite |
| Did you miss cross-step problems? | check that the "reuse upstream output" declaration is present in every relevant step |
| Did you change the instruction but forget to align checklist/gate? | the instruction says "save to evidence/" → the checklist should have a corresponding item → the gate should set evidenceRequired |
| Were delivery semantics accidentally changed? | list all original core delivery actions (branch creation / testing / push / MR / handoff) and confirm each is preserved |

---

## Real SDLC Configuration Examples (for customer reference)

**Important note:** the `budget` field has **no dedicated column** in the current server-side data structure. In practice we write budget notes **directly at the end of `instructionMd`**, as a `【Budget Constraint】` section. The platform runtime renders the entire instructionMd into each step's `## Step Instruction`, so the effect is equivalent to a standalone budget section.

### A complete SDLC step configuration example (developer agent · self-test and delivery step)

```json
{
  "instructionMd": "Run the existing tests related to this change (the test commands already configured in the repository); after all pass, save the logs to artifacts/output/evidence/; the gate verifies this directory is non-empty. Do not set up a test framework that does not exist in the repository, and do not download new runtimes or browsers. If a class of tests cannot run in the current environment (missing dependencies/services), record the reason in the evidence and mark it \"not applicable\"; do not judge it a failure because of this.\n\nWhen self-testing finds a problem, fix it directly and rerun until all pass.\n\nAfter the local build passes, commit all changes and push the business branch. Use the code MCP to create an MR (if that capability is available); when unavailable, mark MR_NOT_CREATED and give the creation-entry link in the evidence.\n\nDelivery information includes branch, baseCommit, headCommit, and MR status. On rework, update each feedback number to FIXED/OPEN/REGRESSED.\n\n【Execution Method】Long commands such as tests, builds, and dependency installation must get their results within the current turn. Parallel launching is encouraged (parallel tool calls, or combining into one command `cmd1 & cmd2 & wait`), but do not end the turn to wait for a notification after launching.\n\n【Budget Constraint】Only run the test commands the repository already has; do not set up new test frameworks or download new tools; reuse the output already accepted by previous steps.",
  
  "checklistJson": "[{\"id\":\"tests-pass\",\"text\":\"all related tests run and pass\"},{\"id\":\"evidence-saved\",\"text\":\"test logs saved to artifacts/output/evidence/\"},{\"id\":\"build-pass\",\"text\":\"local build passes\"},{\"id\":\"pushed\",\"text\":\"business branch pushed\"},{\"id\":\"mr-status-reported\",\"text\":\"MR status reported (real link or MR_NOT_CREATED + creation entry)\"}]",
  
  "gatePolicyJson": "{\"evidenceRequired\":true,\"requiredArtifacts\":[\"evidence/\"]}"
}
```

### Field Explanation

| Field | Where consumed | Effect |
|---|---|---|
| `instructionMd` | rendered as `## Step Instruction`, forcibly delivered to the agent every step | the agent sees exactly what to do + what not to do |
| the `【Budget Constraint】` in `instructionMd` | same as above (rendered with the instruction) | equivalent to budget.notes; tells the agent the behavior boundaries |
| `checklistJson` | rendered as `## Checklist`, forcibly delivered every step | the agent sees the list of check items to complete |
| `gatePolicyJson.evidenceRequired` | gate hard check: the agent's evidenceRefs must be non-empty | no pass without declared evidence |
| `gatePolicyJson.requiredArtifacts` | gate hard check: there must be files under this path prefix | the artifacts/output/evidence/ directory must be non-empty |

### Configuration Writing Key Points

**Structure of instructionMd:**
```
[core action description]

[fallback / exception-handling notes]

[deliverable notes]

【Execution Method】[only when the step has long commands; copy the template from pattern 8 in detectors/sdlc-bad-patterns.md directly]

【Budget Constraint】[behavior boundaries, no numbers]
```

**The fixed 【Execution Method】 template** (mandatory for steps with long commands; just replace the leading action names, keep the rest as-is):
```
【Execution Method】Long commands such as tests, builds, and dependency installation must get their results within the current turn. Parallel launching is encouraged: combine multiple commands into one foreground command `cmd1 & cmd2 & wait`, or launch multiple foreground tool calls concurrently within one turn. Do not use the tool's background-task mode (run_in_background) and then repeatedly read output files or sleep-wait — that turns one blocking wait into many round trips; and do not end the turn to wait for a notification after launching.
```
Do not abbreviate it to "do not put it in the background" or "execute in the foreground" — that would ban `& wait` parallelism too, avoiding failure only at the cost of slowdown. See patterns 8 and 8c for the rationale and measured data.

**Difference from the old template:** the old version only banned "ending the turn to wait for a notification" (8a); the new version additionally names the `run_in_background` provider tool parameter (closing 8c). Measured: under the old template the agent complied literally but still wasted 19.8% with background + polling; under the new template the same step had 0 background calls.

**Writing checklistJson:**
```json
[
  {"id": "unique-key", "text": "a delivery check item that can be independently judged yes/no"}
]
```
- id is a unique identifier (English, no spaces)
- text is the description the agent sees
- no more than 6 items

**Writing gatePolicyJson:**
```json
{
  "evidenceRequired": true,          // the agent must declare at least one evidence path
  "requiredArtifacts": ["evidence/"] // directory-prefix matching (trailing /)
}
```
- `requiredArtifacts` with a trailing `/` = prefix matching (passes if there is any file under that directory)
- `requiredArtifacts` without `/` = exact matching (this exact file name must exist)
- recommend using directory prefixes only, not exact file names (the agent's naming may differ)

### Configuration patterns for different step types

| Step type | instructionMd characteristics | gate | Example |
|---|---|---|---|
| **analysis/planning step** | lightweight; budget constraint "do not spawn subagents" | `evidenceRequired: false` | requirement analysis |
| **coding step** | edit + commit only, no compile or test; budget constraint explicitly lists banned command names (mvn compile/test, npm run build, vitest, go build/test, etc.); constrain commit granularity | `evidenceRequired: false` | coding implementation |
| **test/verification step** | run existing tests; add the 【Execution Method】 template; budget constraint "do not set up new frameworks" | `evidenceRequired: true` | self-test and delivery |
| **review step** | read the diff only, do not run tests; budget constraint "do not install dependencies" | `evidenceRequired: true` | code review |
| **deployment step** | read the capability list; budget constraint "do not probe outside the list" | `evidenceRequired: true` | conditional deployment |
| **report/handoff step** | **hard template**; budget constraint "do not improvise" | `evidenceRequired: false` | completion report |

### The complete command to apply via MCP

```bash
# Update a step (requires the SDLC to be in an editable state)
curl -s "<MCP_URL>" -H "Content-Type: application/json" -d '{
  "jsonrpc": "2.0", "id": 1,
  "method": "tools/call",
  "params": {
    "name": "autowonder.update_sdlc_step",
    "arguments": {
      "workspaceId": <your workspace id>,
      "sdlcId": <SDLC id>,
      "stepId": <step id>,
      "instructionMd": "<the full optimized instruction>",
      "checklistJson": "<JSON array string>",
      "gatePolicyJson": "<JSON object string>"
    }
  }
}'
```

**Note:** if it returns "Workflow is not a draft; its structure cannot be edited", you must first disable the SDLC in the management UI (change it to draft state), then re-enable it after editing. `instructionMd` can be modified directly in some states without disabling.