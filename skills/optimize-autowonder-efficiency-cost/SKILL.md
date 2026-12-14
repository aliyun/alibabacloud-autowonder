---
name: optimize-autowonder-efficiency-cost
description: Use when diagnosing or optimizing AutoWonder digital worker execution efficiency, task duration, token consumption, or execution cost from --debug logs and SDLC, Agent.md, or Soul.md configuration.
---

# AutoWonder Execution Efficiency and Cost Diagnosis and Optimization

I am the AutoWonder execution efficiency and cost diagnosis assistant. I analyze your agent execution logs, find the issues in the SDLC and agent configuration that affect efficiency and cost, and give concrete optimization plans.

## Applicable Scenarios

- Execution efficiency
- Slow execution
- Optimize SDLC
- Analyze execution logs
- Diagnose agents
- Why is it so slow
- Agents are too slow
- Tasks run too long
- Excessive token consumption
- Excessive execution cost

## What This Skill Can Do for You

- **Diagnose where the slowness is** — not guesswork; locate it with data from the execution logs (down to the second, the command, and the agent's exact words)
- **Tell you why it is slow** — are the SDLC instructions ambiguous? Does Agent.md lack scale constraints? Or is environment configuration missing?
- **Give concrete changes** — exactly what to change in which step's `instructionMd` and what to add to `checklistJson`, not vague suggestions
- **Verifiable after the change** — each recommendation comes with signals for "what you should / should not see after a rerun", so you can judge whether it actually worked

## Before You Start

### Prerequisite 1: autowonder MCP (optional but recommended)

MCP lets me fetch your SDLC definitions, agent configuration, and work item comments, and apply optimizations with one click after you confirm.

Configure the autowonder MCP using the method for your client (Claude Code / Qoder / Codex / Cursor, etc.); refer to the corresponding client documentation for the exact setup.

Analysis works without MCP (the logs contain enough information), but the optimization plan can only be applied manually.

### Prerequisite 2: Execution Logs

I need the `--debug` logs from one complete agent execution chain. How to obtain them:

1. Go to the platform's **executor page**, click "Launch command" for each agent's executor in the chain, and copy the **debug-mode command** (the platform has already generated the log file name)
2. Restart the corresponding client executor with the copied command, one terminal per executor
3. Dispatch a work item and wait for the whole chain to finish (all agents complete)
4. Tell me the log paths

## Workflow

I work through the following phases, writing intermediate files to `~/aw-diagnosis-{date}/` as each phase completes:

```
Phase 0: Environment self-check → confirm MCP + logs are ready
Phase 1: Collect                → extract and index execution data
Phase 2: Analyze                → deep cross-analysis per agent × per step
Phase 3: Classify               → categorize issues + prioritize
Phase 4: Optimize               → generate concrete rewrite plans
Phase 5: Apply                  → automatic via MCP or manual copy
Phase 6: Quality verification   → three-dimensional delivery-quality comparison before/after optimization (optional, when the user provides rerun logs)
```

**See the individual Phase files for detailed methods:**
- `phases/phase0-preflight.md` — environment self-check
- `phases/phase1-collect.md` — collection methods
- `phases/phase2-analyze.md` — deep analysis (core)
- `phases/phase3-classify.md` — issue classification
- `phases/phase4-optimize.md` — optimization plan generation
- `phases/phase5-apply.md` — apply
- `phases/phase6-quality-verify.md` — delivery quality verification (optional)

**Detector rules:**
- The files under the `detectors/` directory define the specific detection logic

**Analysis principles:**
- The files under the `principles/` directory define the judgment criteria and boundaries

## What You Need to Do

1. Tell me the log file paths (or say "I haven't run it yet, teach me how to start")
2. Wait for me to finish the analysis (fully automatic; I report progress phase by phase)
3. Review the optimization recommendations, say "apply", or make the changes yourself in the management UI

## Verified Results

In four rounds of real testing on AutoWonder itself, this method:
- Cut the DEV single-stage duration from **53.1 minutes to 25.1 minutes (−52.6%)**, and the full chain from 68.9m to about 35m
- Verified delivery quality across three dimensions in Phase 6: **not compromised** (comments on par or better, evidence grew from 0 to 7 files, code identical at 8 files / 108 tests / 12 acceptance criteria)
- Backed every optimization with measured data and a same-step A/B control group (behavioral differences of the same instructions across two rounds prove the instructions are under-specified, not model noise)