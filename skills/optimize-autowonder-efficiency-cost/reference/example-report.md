# Example Report (based on measured data)

Below is a complete diagnosis report example, based on three rounds of measured data from AutoWonder itself.

---

## Overview
- Full-chain duration: 66m31s
- Three-way partition: WAIT 27.1% / STREAM 48.5% / TOOL 24.4%
- Issues found: 12 (platform 5 / SDLC 4 / Agent 3 / environment 0)
- Expected recoverable: ~20 minutes (conservative)

## Per-Step Partition

| step | Wall clock | WAIT | STREAM | TOOL | Round trips | Issues |
|---|---|---|---|---|---|---|
| 400164 requirement analysis | 10m12.8s | 64.7% | 18.0% | 17.3% | 31 | B1-3 wasted subagent dispatch |
| 400165 coding implementation | 17m18.3s | 18.3% | 61.2% | 20.5% | 55 | B1-1 browser acceptance without budget |
| 400166 self-test delivery | 6m35.4s | 15.3% | 46.1% | 38.7% | 20 | P1 redoing evidence (platform fixed) |
| 400170 CR review | 2m53.0s | 15.6% | 81.0% | 3.4% | 8 | N8 rerunning tests |
| 400175 conditional deployment | 1m26.5s | 14.4% | 83.0% | 2.6% | 5 | B2-1 counterfactual prohibition |

## Issue Details (3 examples)

### [SDLC] B1-3: Wasted subagent dispatch + concurrency contention
- **Step:** 400164 "Requirement analysis and comment"
- **Evidence:** at 18:27:25 dispatched an Explore subagent (6m00.1s); the main line immediately did the same Read/Grep 25 times;
  after the subagent returned, the main line only said "Great report" and then created the branch. WAIT median rose from 3.43s to 9.72s (within the same step).
- **Impact:** subagent duration + concurrency contention ≈ 4m50s of pure waste
- **Recommendation:**
  - Add to Agent.md Scale: "do not spawn subagents for research; if search is needed, Grep/Glob suffices; the Agent tool is forbidden"
  - Add at the end of SDLC instructionMd: "【Budget Constraint】do not spawn subagents; only read files directly related to this change"
- **Expected signal:** after the rerun, 400164 shows no `tool=Agent` event

### [SDLC] B2-1: Counterfactual prohibition
- **Step:** 400175 "Conditional deployment"
- **Evidence:** the instruction contains "cannot directly conclude that deployment capability is missing"; the agent performed 24 probing actions (which/npm view/
  npm search × 8 paths) and finally wrote a capability-missing memory itself. Baseline 6 actions → verification round 24 actions.
- **Impact:** +1m59.1s
- **Recommendation:**
  - Remove "when no existing change is found, continue creating; cannot directly conclude that deployment capability is missing"
  - Change to: "check the platform's Available Capabilities list: use aone-mix if available; if not in the list, directly
    record 'deployment capability temporarily unavailable'; do not probe and do not install"
- **Expected signal:** 400175 action count ≤ 3

## Post-Optimization Expectations

| Step | Current | Expected | Recovered |
|---|---|---|---|
| 400164 | 10m12.8s | ~2-3m | −7m |
| 400165 | 17m18.3s | ~6-8m | −10m |
| 400175 | 1m26.5s→3m25.6s | <1m | −2m |
| Full chain | 66m31s | ~29m | −37m (−56%) |

---

## Verification Plan Template

```markdown
# Verification Plan

## Rerun conditions
- Same SDLC / same agent squad / same type of work item
- Executor version ≥ X
- All three SDLCs enabled

## Signals that must be observed (if any one fails, it is not a success)

1. □ 400164 has no `tool=Agent` event (no subagent spawned)
2. □ 400165/400166 has no `npx playwright install` / `npm install playwright`
3. □ CR 400170 has no `vitest`/`mvn test`/`go test` commands
4. □ QA 400175 action count ≤ 5 (read list → judge → record → write evidence → complete)
5. □ All `artifact.sealed` events appear (10/10)
6. □ All `evidenceRefs` formats correct (no None / no wrong field names)
7. □ Hard-template steps' comment fields complete (10/10)

## What not to focus on (noise)
- The absolute value of total wall clock (affected by model behavior variance)
- Changes in WAIT segments (tokens unattributable)
- ±30s fluctuations in individual steps

## Comparison method
If baseline data exists:
- Per-step three-way partition comparison
- Comparison of behavior signals appearing/disappearing
- tool_use count comparison (but not as the sole criterion)
```