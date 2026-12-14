# From Multi-Work-Item Evidence to Verifiable Problems

## Build the Analysis Table

Each row represents one step attempt within one work item, with fields: workitemId, dispatchId, agentId/actual version, sdlcId/stepId, resumeMode, platform status, runtime error, business conclusion, input fingerprint, artifact references, start/end, credits with source/availability, trace coverage, and evidence location. When stepId is missing, align using step.started events, the current turn's actual inputs, and artifacts; mark mappings guessed from step names alone as uncertain.

Separate formal delivery from side interactions: COMMENT_INTERACTION, SIDE_INTERACTION, and CANONICAL_INTERACTION are interactions; COMMENT_REWORK, RECOVERY, RETURNING_WORKER, and null belong to formal delivery; unknown modes are listed separately. A final CANCELED does not erase earlier model failures; SUCCEEDED does not mean artifact acceptance PASS. A user-initiated cancellation is not automatically classified as a configuration fault.

Split elapsed time into active execution, tool calls, waiting/approval, queuing, and retry/recovery. Parent/child spans and concurrent calls must not be summed directly as wall-clock time; compute the union of intervals or use the top-level measured interval, and do not aggregate when overlap cannot be resolved. Long waits can only locate a bottleneck, not be attributed directly to instructions.

For credits, first check available/availability/source, then pick a single mutually exclusive level. The dispatch total is used for the grand total; sub-call details are used for distribution and must not be added to the total again. Retries are independent dispatches and may be summed; the same provider usage appearing in both a turn and an observation may only be counted once. When only the dispatch total exists, do not invent step costs by token or elapsed-time proportions. Group by different sources/units; list unreported and late-reported data separately. Report the known cost sum and the coverage denominator; when coverage is insufficient, do not rank overall costs. Never estimate credits from token unit prices.

## Two-Pass Analysis

The first pass looks for repeated signals across the full sample index; the second pass loads only candidate evidence and normal controls into the analysis context, keeping the remaining bodies local for retrieval by ID. All available traces must still be collected or marked incomplete. Group by work type, complexity, member/step, and configuration version to avoid treating natural differences between tasks as problems.

| Candidate signal | Required direct evidence | Common counter-evidence |
| --- | --- | --- |
| Input/artifact path mismatch | The actual step input requires A, the actual output is B, the gate error, the currently editable field; repeats across work items | The artifact was not delivered, the path was converted correctly, the current configuration is already fixed |
| Gate fails repeatedly | The same validation failure detail and an actual artifact that meets the business requirement; a simpler check can substitute with equivalent quality | The gate correctly catches a real defect and must not be removed |
| Conflicting/overly broad instructions | Conflicting fragments of two actually loaded requirements, and the input/output chain where the model repeatedly switches/fails because of them | The management-page text was never loaded; the task genuinely requires exploration |
| Stale memory | The actually read memory content/version contradicts current authoritative facts and leads to wrong actions | It is merely unused historical content; the memory has been updated |
| Repeated exploration/reads/tests | Identical input fingerprints, no new commits/environment/requirements, repeated commands with equivalent outputs; reusable artifacts are accessible | Independent review duties, changed commits, re-checking failed tests, environment isolation |
| Missing environment or capability configuration | Missing references/wrong bindings correspond to actual failures; a usable configuration fix has a clear path | Provider rate limiting/500s, platform recovery defects, or insufficient permissions |
| Wrong Skill method | The specific instructions of the actually loaded Skill, the repeated wrong behavior, and the corrected method | The Skill was not loaded, or the error comes from elsewhere |
| Ambiguous SDLC handoff | Multiple work items repeatedly ask about/rediscover the same fact; the current input omits clearly necessary information | The recipient lacks permission or the artifact is unavailable — a platform problem |

Do not automatically judge npm ci, HEAD verification, full test runs, review, or recovery as waste. First confirm workspace isolation, dependency caching, duty requirements, and the actual increment. Never substitute "shorter prompts" for precise conflict localization.

## Evidence Threshold and Review

Every candidate must fill in: comparable work item count N, same-cause work item count n, locations of the distinct cases, normal controls or the reason they are missing, configuration evidence at the time, whether the current configuration still applies, the causal chain, the specific fields the user can change, counter-evidence, and quality risk.

Only when n≥2 from distinct work items, causality is verifiable, the current configuration still has the same problem, and the user can resolve it through configuration maintenance does it become "actionable". When the whole sample is fewer than 5, note the low coverage and draw no overall trend conclusions. Two identical error texts with different causes are not merged; five retries of one work item still count as 1. n/N describes only this comparable sample, not the platform-wide incidence rate.

If the current configuration differs from the one at execution time: first check whether the problem is already fixed; if that cannot be confirmed, list it as "to verify" and do not suggest the same change again. Without historical content but with a clear current contradiction, it may be listed as a configuration-review observation, but never fabricate that it caused historical costs.

Do one independent reverse review (use an independent reviewer capability when available; otherwise argue counter-evidence item by item):
1. With the evidence removed, does the suggestion still read like a generic best practice? If so, add evidence or drop it.
2. Did each case actually load the relevant requirement? Can it be explained by factors other than configuration?
3. Is the change within the user's maintainable scope, and does it preserve business goals and acceptance quality?
4. Can the current executor run with only this input after the change? Is there any cross-file/future-step god's-eye view?
5. Does gatePolicy still use the platform's existing common checks, and does it add new failure surface?
6. Can verification detect a failed change and roll it back? Are the savings merely a guess?

Use only these categories: actionable, to verify, already fixed, platform/executor/provider problem, normal necessary work. Only actionable items produce diffs. When there is no actionable item, state clearly that "this sample found no general optimization with sufficient evidence that can be resolved through configuration maintenance", and list the coverage and gaps.

## Instruction Rewrite Example (illustrative, not real work item evidence)

If multiple independent work items prove that the report generation location and the validation path disagree, the report may say "modify the step's instructionMd and gatePolicyJson". The delivered text reads:

> After completing the tests, write the test commands, exit codes, failed items, artifact paths, and unverified scope into `artifacts/output/evidence/test-report.md`. Confirm the file exists and is non-empty, then submit that path as acceptance evidence. When tests fail, keep the failure records and provide a fix list.

Never write "follow soul.md's requirements and refer to the next step to complete the handoff". If it is only a normal quality failure, do not change the gate; if the evidence is a single case, the example above must not be applied directly either.