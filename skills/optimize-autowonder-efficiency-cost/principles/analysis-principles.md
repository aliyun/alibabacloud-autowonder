# Analysis Principles

## 1. Do not infer from code; execution data must corroborate
Every conclusion must point to:
- a specific seq number or timestamp
- specific command content or the agent's exact words
- a reproducible behavior pattern (not a one-off)

## 2. Distinguish "model behavior variance" from "structural problems"
- The same step behaves consistently across different work items → structural problem (SDLC/Agent configuration)
- The same step varies widely across different work items → model behavior, not attributable

## 3. Distinguish "agent choice differences" from "SDLC guidance errors"
- The agent chose an expensive approach on its own (e.g., downloading chromium) but the SDLC did not ask for it → agent choice
- The SDLC unconditionally triggered an expensive action with no fallback → SDLC guidance error

## 4. Platform facts vs business instructions
- The platform only declares facts (what exists / what does not exist / what will happen)
- The SDLC gives business values (which tool to use / which command to run / what output format)
- The two must not be mixed: the platform should not direct business behavior, and the SDLC should not declare the environment on the platform's behalf

## 5. Every recommendation must be verifiable
Do not say "optimizing the SDLC can improve efficiency"; say:
- "after the change, the `npx playwright install` command should not appear"
- "400164's tool_use should be ≤ 25 calls"
- "CR 400170 should not show vitest/mvn test commands"

## 6. You cannot verify an optimization's effect with a single rerun's total wall clock

**This is one of the most important methodological conclusions from three rounds of practice.**

Why:
- WAIT + STREAM = ~75% of the time is model behavior, affected by sampling noise
- The WAIT layer is permanently unattributable because the underlying provider does not expose token usage
- A single rerun's total duration is dominated by one large agent-choice difference (e.g., downloading chromium 5m29.6s)

The correct verification method:
1. **Look at binary event signals** — "a command appears / does not appear" is more credible than "total duration dropped X%"
2. **Look at the specific commands in the TOOL segments** — do not rely on WAIT/STREAM changes
3. **Look at whether the behavior pattern disappears** — "subagents no longer spawned" / "playwright install no longer appears" / "evidenceRefs all correct"

The four acceptance signals we actually used:
- the artifact.sealed event appears (step boundaries observable)
- the redo reasoning text disappears (grep the baseline keywords)
- evidenceRefs format is correct (not None / not a wrong field name)
- a misspelled field is rejected with 400 or written correctly the first time

## 7. STREAM can be compressed indirectly — it is not a fixed cost

The attribution document's original judgment "the platform alone cannot move STREAM (48.5%)" was partially overturned by round-two data:
- global STREAM dropped 12m39.1s (48.5% → 36.8%), the largest single change globally
- mechanism: STREAM is strongly coupled to "how many actions must be narrated"; reducing repeated work → less narration → STREAM drops

Implications for analysis and optimization:
- Do not assume "it cannot be changed" just because a step's STREAM is 60%
- Check whether that STREAM is narrating unnecessary work (e.g., redoing / probing / enumerating)
- Once that work is eliminated, STREAM naturally drops with it

## 8. The constraint's object must cover every literally-compliant path the agent can take

When a constraint is obeyed yet waste remains, the problem is not agent disobedience but an object that is too narrow. The agent is a literal complier — "do not run tests" cannot stop "running compilation"; "do not end the turn to wait" cannot stop "background + polling"; "do not rerun the baseline" cannot stop "rerunning those few failing cases on the current branch".

Method:
1. Observe what the agent actually did (go through bash.call one by one)
2. For each non-delivery action, ask: which word in the existing constraint blocks it?
3. If the answer is "no word blocks it" → the constraint is under-specified; widen the object
4. When widening the object, **explicitly list the banned command names or tool parameters** to close the "literally compliant but semantically violating" path

Empirical:
- "do not run tests" → did not block `mvn -DskipTests compile` → changed to "do not run mvn compile / mvn test / ..." → 0 compiles (−570s)
- "do not end the turn to wait for a notification" → did not block `run_in_background` + polling → named "do not use background-task mode (run_in_background)" → 0 bg (−107s)
- "independently rerun the baseline only when the conclusion is missing or doubtful" → did not block "rerunning those cases on the current branch" → changed to "do not rerun existing failing cases" → targeted reruns only on changed paths

**Relationship to principle 5 (verifiable):** after widening the object, the verification signals must widen too. At acceptance, do not only check "the agent did not run tests"; also check "the agent did not run compilation either".

## 9. Efficiency optimization must come with evidence that quality did not drop

A time reduction alone is not enough; speed and quality are a pair of dimensions that must be measured together. After the optimization report is complete (after Phase 5 apply), if the user provides new rerun logs, enter Phase 6 (quality verification) for a three-dimensional before/after comparison to confirm delivery quality was not compressed.

The core of this item: **all saved time must come from non-delivery activities** (repeated compilation, fighting the environment, background polling, make-up-turn redirection, reduced STREAM narration). If testing finds a delivery dimension regressed (e.g., fewer test cases, missing comment information, unmet acceptance criteria), that optimization must be rolled back.

Empirical:
- 50309→50314 time −52.6% (53.1m→25.1m)
- Comments: on par or better (50314 has an independent self-test comment; 50309 does not)
- Evidence: 0 files → 7 files (significant improvement)
- Code: 8 files / 108 tests / 12 acceptance criteria all identical
- **Conclusion: the 28 minutes saved all came from compilation (9.5m) + esbuild (6.0m) + polling (2.5m) + indirect STREAM compression, with zero delivery-quality loss**