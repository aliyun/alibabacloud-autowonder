# SDLC Bad-Pattern Detector (8 patterns)

Check `instructionMd` step by step and detect the following patterns:

## 1. Triggering actions without a budget
**Detect:** the instruction contains action verbs (e.g., "run / execute / set up / accept / tally") but:
- no `budget.notes`
- no 【Budget Constraint】 section in the instruction
- no description of time / scale / round limits

**Severity:** high — testing shows the same sentence differed in cost by 9× between two rounds.

---

## 2. Requesting metrics without a basis
**Detect:** the instruction contains words like "tally / coverage / meet the bar / pass" but:
- does not specify which tool to use
- does not specify the calculation method
- does not specify a threshold or a "mark it if not configured" fallback

**Empirical:** the short phrase "tally incremental coverage" → each round improvised its own approach (Perl parsing jacoco vs v8 coverage + git diff); the numbers are not comparable.

---

## 3. Requiring a capability without verifying it
**Detect:** the instruction names a specific tool/MCP (e.g., "use the code MCP to create an MR" / "use aone-mix") but:
- that MCP is not declared in `skills.json`
- or it is absent from the platform's `## Available Capabilities` list

**Note:** if the platform already declares the capability list (v0.2.135+), this detection matters less (the agent reads the list).

---

## 4. Forbidding the agent from acknowledging reality
**Detect:** the instruction contains:
- "cannot directly conclude that ... is missing"
- "must not skip ..." (targeting a capability that objectively does not exist)
- "must attempt ..." (targeting a tool that is clearly unavailable)

**Empirical:** "cannot directly conclude that deployment capability is missing" → actions 6→24, +1m59.1s.

---

## 5. Prose-style output requirements
**Detect:** in the instruction of a report/handoff step:
- no template wrapped in a code block
- no fixed section headings
- no constraint like "do not improvise" / "write 'none' when there is no content"

**Comparison:** steps with a hard template produce 1/4 the output volume of prose-style ones (measured: 752 vs 2944 characters).

---

## 6. Papering over capability gaps on the platform's behalf
**Detect:** in the instruction:
- a long passage (>200 characters) describing an "if the tool is unavailable then ..." fallback path
- a hard-coded URL template (e.g., a repository's create-MR link)
- the respective URL formats of multiple repositories

**Note:** platform v0.2.135+ already declares capability availability via `## Available Capabilities`; this kind of fallback prose should be trimmed.

---

## 7. Not declaring reusable upstream output
**Detect:** in the step instruction:
- no phrasing like "reuse the previous step / reference upstream / do not duplicate"
- the previous step produced evidence (known from the artifact.sealed event) but the current step may redo it

**Empirical:** CR reran the vitest that DEV had already run (34.73s), even though the upstream logs were in the list.

---

## 8. Missing or inverted turn constraints on long-command steps

This item must be checked in **both directions**; missing either one falls into the other pit.

**Detect 8a (missing):** the step instruction requires running tests/builds/dependency installation, or requires "waiting" for external-system results (deployment, pipeline, change order) — i.e., a single action may take >1 minute — but the instruction has no statement that "results must be obtained within the current turn".

**Detect 8b (inverted / over-corrected):** the instruction contains any of the following — these ban concurrency along with it, avoiding failure only at the cost of slowdown:
- "do not put it in the background" / "background execution forbidden" / "must not use `&`" / "nohup forbidden" (**without** also stating "parallel launching is allowed")
- "execute one by one" / "execute serially" / "run only one suite at a time"
- only says "execute in the foreground" without distinguishing "launch in parallel" from "end the turn to wait"

**Severity:** 8a high (the whole attempt is wasted and restarts from scratch); 8b medium (no failure, but stretches parallelizable wall clock into a sum).

**Both pits stem from the same confusion — two orthogonal dimensions treated as one:**

| Dimension | Meaning | Determines |
|---|---|---|
| parallel / serial | whether multiple commands are launched at once | **speed** |
| wait in-turn / end turn to wait | who waits for the command to finish | **success/failure** |

Only "ending the turn to wait" is fatal. `cmd1 & cmd2 & wait` uses `&` inside one command, but from the turn's perspective it is entirely foreground (the whole command blocks until `wait` returns); it is **both parallel and safe**. So the constraint must target the turn boundary precisely, not the `&` character.

**Measured comparison (same work item 50245):** attempt 3 **launched three foreground calls concurrently within one turn**, all issued within 17 milliseconds, total wall clock 119.6 seconds:

```
05:56:58.621 CALL  curl(progress event) → 05:58:58.005 RESULT 119383ms
05:56:58.633 CALL  mvn -o test          → 05:58:58.106 RESULT 119473ms
05:56:58.638 CALL  npm ci + vitest      → 05:58:58.207 RESULT 119569ms
```

Running the same three things serially takes about 358 seconds. **The foreground sacrificed no concurrency** — the failed attempts 1/2 and the successful attempt 3 are identical on the "parallel" dimension; the only difference is "who waits".

**Mechanism:** when the agent ends a turn without ever having POSTed `completion_requested`, the runtime grants one free make-up turn; only if that make-up turn also ends empty-handed is `step.failed` reason=`missing completion request` recorded, followed by `session.failed` → `dispatch.failed`. Note this recovery allowance is granted **per gate round**, not once per step — a submission rejected by the gate returns to a new round and regains the allowance. `progress` events sent within a turn do not count: only `completion_requested` generates a completion request. No mechanism wakes the agent when a background task completes; when the dispatch ends, `workspace.processes_reaped` terminates still-running child processes, and the next retry gets a fresh `attempt-N/workspace`, rerunning dependency installation and tests from scratch — the same cost is paid over and over until some round happens to switch to foreground execution.

**Empirical:** work item 50245 QA step 400173 (mvn test ~2min + npm ci + vitest). Attempts 1 and 2 both put the two suites in the background and then ended the turn to wait for a notification → both were `missing completion request`, with all four checklist items `false`. The two failed steps' wall clock totaled about 4.5 minutes (3m10s + 1m21s), and the whole QA chain dragged from 13:41 to 13:56 before getting results. Attempt 3 switched to foreground execution (mvn measured 119s) and passed in one go. The code under test was identical across all three dispatches.

**Fix:** one sentence is enough. **Copy the template below directly** and add it next to the step's existing 【】 constraint block (usually before 【Budget Constraint】):

```
【Execution Method】Long commands such as tests, builds, and dependency installation must get their results within the current turn. Parallel launching is encouraged (parallel tool calls, or combining into one command `cmd1 & cmd2 & wait`), but do not end the turn to wait for a notification after launching.
```

Just replace "tests, builds, dependency installation" with the step's actual long actions; keep the rest as-is. All three components are required; dropping one degenerates into 8a or 8b:

| Component | Purpose | What happens if removed |
|---|---|---|
| "must get results within the current turn" | positive requirement targeting the turn boundary | degenerates into 8a; the original problem recurs |
| "parallel launching is encouraged (...)" | explicitly preserves concurrency and gives a concrete pattern | degenerates into 8b; the agent conservatively interprets it as serial |
| "do not end the turn to wait for a notification after launching" | precisely identifies the banned behavior | the agent does not know where the boundary is |

**Anti-patterns — do not use:**

| Do not write | Problem |
|---|---|
| `do not put it in the background` / `forbidden to use &` | targets the character rather than the turn boundary, incidentally banning `& wait` parallelism |
| `execute test suites one by one` | hard-codes concurrency into serial |
| `execute long commands in the foreground` | does not say parallel is allowed; a conservative agent serializes |
| `... otherwise this step is judged failed` | creates urgency with no way out; see item 2 below |

**Do not write more than this template.** We tried a longer version on AW's own 40016/40014 (including turn budget, failure consequences, process reaping, timeout advice); after review we cut it all back to one sentence, because the long version introduced two consequences worse than the original problem:

1. **Writing "you still have one make-up turn" = inviting the agent to plan around using that allowance**, which is exactly the behavior this pattern aims to eliminate. The recovery allowance is a runtime internal implementation detail (and is granted per gate round, not once per step); it should not appear in the instruction.
2. **Giving urgency without a way out induces a fake PASS.** Writing "submit `completion_requested` now or be judged failed" without writing "honestly reporting a blocker is an acceptable outcome" makes the agent's optimal self-preservation strategy "send the completion first". If the step's gate only checks that `evidence/` is non-empty (as 400173 does), a fake submission passes the gate directly — a visible failure is replaced by a silent fake PASS handed off downstream.

So: **on the SDLC side keep only the positive execution-method requirement, and leave turn semantics, failure judgment, and process reaping to the platform contract's `## Turn Boundary`.** If the instruction does not mention failure consequences, there is no pressure to fake.

Steps that wait for external-system (deployment/pipeline) results are a different class of problem; do not apply this sentence — deployment usually takes longer than a single turn, so a polling cap and a "not yet terminal" fallback path are the right approach, and the specific cap depends on each team's actual pipeline duration; do not hard-code a guess.

**Note:** the platform side has added a `## Turn Boundary` section to the contract, declaring the foreground-execution requirement, "shrink scope if it cannot finish", and that processes will be reaped — likewise deliberately not disclosing the recovery allowance. To tell whether the executor already carries this fix: check whether `bootstrap/runtime-contract.md` contains `## Turn Boundary`. If so, this detection becomes a double safety net, but keeping it on the SDLC side is still recommended: the polling cap and fallback path for waiting on external results are step-specific, which the platform's generic contract cannot cover.

---

## 9. Coding steps carrying verification commands with no consumer

**Detect:** in the bash.call of a coding step (instruction contains "code / implement / write" and does **not** contain "test / verify / self-test"):
- `mvn compile` / `mvn -DskipTests compile` / `mvn test-compile`
- `npm run build` / `npx tsc --noEmit` / `go build`
- and the step's budget-constraint object covers only "tests" (e.g., "do not run tests"), not "compile/build"

**Criterion:** does a downstream step (self-test/delivery) independently run the same or stronger verification commands? If so → the coding step's verification has no consumer and is pure waste. Also check whether CR's Scale says "cumulative diff only" — if so, the property "each commit compiles" has no consumer.

**Severity:** high — measured, each `mvn compile test-compile` including git hooks takes ~120s; 5 times = 570.1s (9.5m), 13.8% of the full chain.

**Empirical case:** work item 50309 DEV 400165: 5×`mvn -DskipTests compile test-compile` (~120s each, including cp/python3 file edits + compile + git commit + hooks×4). The constraint said "this step only codes and writes test cases; do not run tests"; the agent complied literally with `-DskipTests` but still ran compile verification before every commit. After changing it to "do not run compile or tests" and explicitly listing the banned command names, the same step in 50314 had **0 compiles**, wall clock 23.2m → 12.4m (−46.5%).

**Fix:** the constraint's object must cover all non-delivery verification actions. Pattern:

```
【Budget Constraint】This step only does file edits and git commit; do not run mvn compile / mvn test / npm run build / vitest / go build / go test or other compile/test commands; after all coding is done, split into a few meaningful commits (by logical unit, not per-file commits).
```

Explicitly listing the banned command names is necessary — with only "do not compile", the agent may think `tsc --noEmit` (type checking) does not count as compiling. Listing them removes the gray area.