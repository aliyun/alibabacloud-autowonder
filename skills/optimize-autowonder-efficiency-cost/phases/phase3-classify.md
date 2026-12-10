# Phase 3: Issue Classification and Attribution

## Four Attribution Categories

| Category | Criterion | Typical issues |
|---|---|---|
| **Platform** | defects in the platform executor code/mechanism; persist across clients | leftover processes / missing events / incomplete contract |
| **SDLC** | waste caused by step-instruction wording/structure/omissions | no budget / counterfactual prohibitions / prose output |
| **Agent definition** | insufficient constraints or declarations in Agent.md/Soul.md | no positive scale bounds / repeating the SDLC |
| **Environment** | missing configuration/toolchain on the execution machine | browser not preinstalled / npm dual registries / port conflicts |

## Attribution Principles

1. Every issue must have **empirical evidence** (timestamp + command + behavior + result); "there might be a problem" is not allowed
2. Prioritize by **whether real consequences have already occurred**, not by theoretical severity
3. Platform issues are **reported only, not fixed** — that is the platform team's job; for SDLC/Agent issues, **provide a plan**
4. Environment issues: **report + recommend configuration**; do not assume the user's environment
5. **Re-check every conclusion (hard requirement)** — before entering Phase 4, go back through the logs and re-verify **each and every** issue and conclusion you reached: reopen the corresponding execution logs/event data and confirm each one lands on a specific timestamp, command, or the agent's exact words, with data supporting every link in the causal chain; **if any item fails re-checking (insufficient evidence or a counterexample), downgrade its label or remove it**; do not carry un-re-checked conclusions into the optimization plan. Empirical case: the attribution "reading the contract caused 72s of WAIT" was falsified on re-check — another dispatch also read the full text but had no long WAIT tail; without re-checking, a wrong prohibition would have been written into the instruction

## Output

Create `~/aw-diagnosis-{date}/problem-taxonomy.md`:

```markdown
# Problem Classification

## A. Platform side (report only)
| No. | Issue | Evidence | Impact |
...

## B. SDLC (provide optimization plan)
| No. | Issue | Evidence | Impact | Recommendation |
...

## C. Agent definition (provide rewrite plan)
| No. | Issue | Evidence | Impact | Recommendation |
...

## D. Environment (report + configuration recommendations)
| No. | Issue | Evidence | Recommendation |
...

## Fix priority (ordered by real consequences)
1. ...
2. ...
```