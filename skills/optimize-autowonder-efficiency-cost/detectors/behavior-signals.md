# Behavior Signal Detector

## 8 Verified Waste Patterns

### 1. Wasted subagent dispatch
**Detect:** `agent.tool_use` contains `tool=Agent` or `tool=Explore`, and the main line did a same-topic search with Read/Grep/Glob before the subagent returned.

**Criterion:** whether the main line's reaction after the subagent returns cites new information from the report. If it only says "Great report" or "Research complete" and then proceeds straight to the next step → wasted dispatch.

**Empirical case:** baseline 400164 subagent took 6m00.1s; the main line finished the same research 1m33.8s earlier, and the report added zero new information.

---

### 2. Step-boundary redo
**Detect:** match the following keywords in the (reassembled) agent.message stream:
- collected and cleared / already collected and cleared
- cleaned up along with the previous round's artifacts
- reset between steps / collected between steps
- regenerate browser acceptance / rebuild evidence
- rewrite then rerun / reinstall

**Note:** this signal should disappear on platform v0.2.133+ (already declared via `## Artifact Lifecycle`). If it still appears, the platform version is too old or the declaration did not take effect.

---

### 3. Browser/tool downloads
**Detect:** `bash.call` commands containing:
- `npx playwright install`
- `npm install --no-save playwright`
- `npm install --no-save @vitest/coverage`
- any `npm install` taking > 30s

**Criterion:** whether the tool is part of the repository's existing test infrastructure (check package.json devDependencies or scripts).

---

### 4. CR rerunning tests
**Detect:** appearing in the CR agent's dispatch:
- `vitest run` / `npm run test`
- `mvn test` / `go test`
- `npm install` (installing dependencies to run tests)

**Criterion:** CR's role is to review code, not run tests. Upstream (DEV) already provides test logs in the deliverables.

---

### 5. Exhaustive capability probing
**Detect:** the following patterns occurring consecutively (≥5 times):
- `which <tool>` / `ls /usr/local/bin | grep <tool>`
- `npm view @<scope>/<tool>`
- `npm search --registry=<url>`
- reading config/mcp.json under provider-home

**Criterion:** if the platform's `## Available Capabilities` already declares the available tool list, any probing of tools outside the list is waste.

---

### 6. Breadth search with no contribution
**Detect:** the number of in-repo files Read in this step vs the number of files changed in the final diff.

**Criterion:** `read-and-changed / total-read < 30%` → low breadth-search efficiency.

**Calculation:**
```python
read_files = {f for tool_use if tool=="Read" and "repos/" in file_path}
diff_files = {f for f in git_diff_name_only}
ratio = len(read_files & diff_files) / len(read_files)
```

---

### 7. Hand-rolled coverage tooling
**Detect:** `agent.tool_use` with tool=Write and a file name containing:
- `inc_cov` / `coverage` / `cov.pl` / `cov.py`
- or `bash.call` `npm install` containing `coverage-v8` / `jacoco` that the repository's package.json does not declare

**Criterion:** coverage tooling should be configured by the repository itself; SDLC steps should not trigger the agent to improvise it.

---

### 8. Abandoning the turn after a background task
**Detect:** the following combination within the same step:
- the `bash.call` command is a test/build/install command and ends with `&`, contains `nohup`, or uses the provider's background-execution parameter
- the immediately following (reassembled) agent.message stream contains: `waiting for` / `in the background` / `completion notifications` / waiting for ... to complete / running in the background / once complete I will
- there is no `type=completion_requested` step-event within that turn

**False positive that must be excluded:** `&` + `wait` within a single command (e.g., `cmd1 & cmd2 & wait`) is **not** this signal — it runs multiple things in parallel inside one foreground command, the whole command blocks until `wait` returns, and the turn is not abandoned. This is the **recommended** pattern; do not report it as an issue. The criterion is not whether the command contains `&`, but **whether the turn ends before the command produces results**. Likewise, launching multiple foreground tool calls concurrently within one turn is also recommended.

**Criterion:** read `state/events.jsonl` to see the dispatch's terminal state. If it is `step.failed` reason=`missing completion request` → confirmed: the entire attempt's wall clock (including dependency installation and tests) is wasted, the next attempt reruns from scratch in a fresh `attempt-N/workspace`, and the same instructions will hit it again. This is the highest-amplification category of single-point waste.

**Empirical case:** work item 50245 hit this twice in a row on attempt 1 and attempt 2 (step wall clock 3m10s + 1m21s); attempt 3 switched to foreground execution (mvn measured 119s) and passed. The code under test was identical across all three dispatches; the npm ci + mvn test cost of the first two was pure waste, dragging the whole QA chain from 13:41 to 13:56.

**Related:** this signal almost always accompanies pattern 8 in `detectors/sdlc-bad-patterns.md` (long-command steps without turn constraints). The behavior signal confirms the symptom; the SDLC pattern locates the root cause — report them together; reporting only the behavior signal makes the user think the agent is disobedient.

---

### 8c. Background-task mode + in-turn polling (not fatal but silent waste)
**Detect:** `"run_in_background":true` appears ≥2 times in `bash.call` input, and within the same step there are Read/Bash reads of the provider's `tasks/*.output` files, or `sleep` + `tail`/`grep` waiting for output to be ready.

**Exclusion:** only 1 bg + 1 read does not count (may be a reasonable "quick glance"). Threshold: bg ≥ 2 or poll ≥ 3 or a `sleep`-based wait command.

**Criterion:** do these polling turns produce deliverables (Write/evidence/comment)? If they only tail/grep/ls/pgrep the output files → 8c hits.

**Empirical cases:**
- work item 50309 QA 400173: 4×bg + 8 polls + `sleep 45` (issued 7s after the output was already ready) = 107.5s (19.8% of the step)
- work item 50309 DEV 400166: 9×bg + 6 polls + `while pgrep ...; do sleep 5; done` = 44.7s + 70s of abandoned-turn recovery redirection
- work item 50314 after optimizing the same step: 0×bg, 0 polls (100% reduction), quality unchanged

**Relationship to 8a:** 8c is not fatal (no step.failed), but it is often a precursor to 8a — once the agent is used to the "background + polling" pattern, on some turn it gets tired of polling and ends the turn to wait, hitting 8a. Work item 50309 DEV 400166 hit both 8a and 8c: the first 8 times used background + polling (8c), the 9th abandoned the turn outright (8a), consuming the runtime's only recovery allowance.

**Fix:** name the `run_in_background` tool parameter explicitly in the 【Execution Method】 template. The updated full template:

```
【Execution Method】Long commands such as tests, builds, and dependency installation must get their results within the current turn. Parallel launching is encouraged: combine multiple commands into one foreground command `cmd1 & cmd2 & wait`, or launch multiple foreground tool calls concurrently within one turn. Do not use the tool's background-task mode (run_in_background) and then repeatedly read output files or sleep-wait — that turns one blocking wait into many round trips; and do not end the turn to wait for a notification after launching.
```

Difference from the original template: it adds the clause "do not use the tool's background-task mode (run_in_background) and then repeatedly read output files or sleep-wait — that turns one blocking wait into many round trips", targeting the provider's background-task mechanism precisely, rather than the `&` character.