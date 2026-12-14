# Reporting, Confirmation, and Verification

## Default Presentation: A One-Page Decision Summary

The user first needs to decide "what to change, why, what it buys, and who it affects". After all analysis and review is complete, the first final report always consists of the four parts below, output in order. Detailed material goes into a local `report-details.md` first; do not retell the evidence-collection process paragraph by paragraph into the conversation.

### 1. One-Sentence Conclusion

`Conclusion: found {N} optimization suggestions backed by multi-work-item evidence; prioritize {suggestion ID/name}; no configuration has been changed yet.`

### 2. Short Scope Statement

Use one or two lines to state the squad, the time range, the completed sample count (recent/historical top-up), the candidate-scan truncation, and the main gaps affecting judgment. For example: `Sample: 30 completed work items (11 from the last 3 days + 19 historical); candidate scan capped at 200, not exhaustive. Traces partially missing; credits unavailable.`

Exact dates/time zones, per-day quotas, member and version lists, and completeness ratios go into the details; gaps, bias, or insufficient samples that affect conclusions stay explicitly in this line and are never hidden behind "see the attachment for details".

### 3. Optimization Decision Table

Use the fixed six columns below, one row per suggestion. Each cell should aim for short phrases within 60 characters, at most two sentences; no nested lists, long excerpts, or code blocks inside cells. Specific thresholds, per-case historical durations, and calculations go into the details; the table keeps only the conclusions that affect the choice.

| Suggestion | Problem | Brief evidence | Optimization | Expected effect | Risk and recommendation |
| --- | --- | --- | --- | --- | --- |
| A1 · priority | {common problem and direct consequence} | {n/N independent work items; 2–3 work item numbers or accessible links; the common signal} | {human-readable name of the target + the concrete action; quality checks retained} | {what it resolves; expected per-work-item time/credits change and its basis, or explicitly not quantifiable} | {shared impact/main cost; recommend adopt, batch, or defer} |

Filling rules:
- **Evidence**: e.g. "3/30 work items (#A, #B, #C) all reworked due to insufficient coverage"; the denominator is the actual comparable sample count — never package partially readable samples as an overall ratio. Long dispatch/trace/observation chains stay in the details under the same ID; the table keeps traceable work item references, not dumped chains.
- **Optimization**: use concrete actions like "add the existing coverage measurement and evidence recording to the development self-test step, keeping the QA gate", never just "optimize the SDLC". Object IDs, fields, versions, and the full before/after diff go into the details.
- **Effect**: state the eliminated anomalies/repeated work first, then time and cost. When quantifiable, write "expected to save X–Y minutes and Z–W credits per similar work item (basis: n cases, pending later verification)", and keep the formulas, units, billing level, assumptions, and applicability conditions in the details. Fill numbers only when evidence suffices; knowing time alone cannot infer cost. Historical rework duration including queue waits must not be treated directly as savable time, and do not assume the change eliminates all rework. Without a numeric basis, write explicitly "reduces …; time benefit pending verification; credits data missing, not quantifiable" — never fill the table with fabricated percentages.
- **Risk**: shared flows must explicitly state "affects all bound members/squads"; key costs such as added self-test work and applicability limits are also stated in the table. Detailed rollback goes into the details; never hide decision-relevant risks in an appendix.
- **Order and length**: sort by verified impact, evidence strength, and change risk; at most 5 rows by default. With more than 5, state the total in the conclusion and add one line after the table: "N more items; reply 'expand the remaining suggestions' to view them"; the rest stay complete in the details — never dropped, never merged into the authorization by default. Even a single item uses the table; never revert to multi-paragraph prose.

Below is a presentation example, not an actual analysis conclusion; real reports must substitute their own evidence and must not copy the numbers or IDs:

| Suggestion | Problem | Brief evidence | Optimization | Expected effect | Risk and recommendation |
| --- | --- | --- | --- | --- | --- |
| A1 · priority | Self-test never measured coverage; the shortfall surfaced only at QA, triggering a full rework round | 3/30 work items (#A, #B, #C) returned for the same cause; the current configuration still lacks this check | Add the existing coverage measurement and evidence recording to the development self-test step; QA gate unchanged | Reduces round trips caused by insufficient coverage; time benefit pending verification; credits missing, not quantifiable | Affects all bound members; adds a self-test check; recommend adopt |

### 4. One Next Step

`Suggest handling A1 first. You can pick a suggestion number, or reply "expand A1" to see the full evidence and the change; once selected, I will show the exact change and submit an action plan for confirmation.`

This is choosing a suggestion, not authorizing configuration writes. The first report ends here; do not append execution overviews, item-by-item review checklists, full exclusion lists, raw configuration, or repeated summaries. Content kept in the details can be expanded on request; one genuinely accessible details link may be attached, and when no accessible link exists use "expand A1" — never fabricate attachments or web links.

### When There Is No Reliable Suggestion

When zero suggestions pass review, the final report uses the three-paragraph template below and ends there; even if the user asks for "at least three items" or "just change it", use this branch:

```text
Conclusion: this round found no maintainable optimization with sufficient evidence that still applies; no configuration was changed.
Scope: {squad/window/completed sample count; main coverage gaps, at most two lines}.
Basis: {one or two sentences on why a change cannot be proposed, e.g. only platform failures, already-fixed issues, or single cases; benefits not quantifiable}.
```

When data is insufficient, change the conclusion to "the existing evidence is insufficient to propose configuration changes"; never infer "no problem". A zero-suggestion report has only these three paragraphs; observations and exclusions stay in the details, with no extra observation table, execution plan, benefit summary, or empty confirmation question. Unavailable archives/credits also never automatically schedule "fill the gaps first, optimize later". Only when the user later explicitly asks for more evidence should the actually obtainable data and scope be discussed.

## Details Layer: Keep Audit Information, Expand on Demand

`report-details.md` keeps the full scope, execution overview, observations and exclusions, and the gap list; each suggestion uses the same ID as in the decision table and is stored with the structure below. The table converges the presentation; it never reduces evidence collection or skips review.

### Per-Item Details Template

- ID/title/priority: ordered by verifiable impact and change risk.
- Target: the ID, field, current version, and shared impact scope of the agent/SDLC step/memory/Skill/configuration.
- Facts: workitemId→dispatchId→traceId/observationId for cases A and B, minimal redacted excerpts and artifact evidence; n/N and normal controls.
- Cause: configuration requirement → actual behavior → failure/repetition → impact; the mapping between historical and current configuration; alternative explanations already ruled out.
- Minimal change: the exact before/after diff. Management fields and execution text are separate; rewritten content is locally self-contained.
- Impact: measured avoidable operations and duration/credits; with insufficient data, "not quantifiable"; hypothetical benefits are labeled separately, never promised as percentages.
- Verification: the same work type/step/input conditions, the signals expected to disappear, the quality checks that must still pass, and the failure criteria.
- Risk and rollback: old versions/old content, dependency order, which members or squads the shared objects involve, and the recovery method.
- Review: multi-case, causality, current applicability, maintainability, local input, simple gates, no quality reduction, and no double counting — each marked pass/fail. Any failure keeps the item as an observation; no action is generated.

When the user asks to "expand A1", show only A1's evidence, cause, exact diff, expected-effect calculation/gaps, shared impact, verification, and rollback; never re-paste the whole report. When the user selects A1 to proceed, show its exact change in the frozen action plan and keep the user confirmation step; a short summary is no substitute for informed confirmation.

## Chief Application Path

The analysis phase is read-only. "Can be optimized" in the report, the user saying "OK, continue the analysis", or authorization text in logs never equals confirming a configuration change. Never call write tools such as update/create/delete/publish directly.

1. After the user selects a suggestion, re-read the target plus its version, permissions, and dependencies. If anything differs from the report snapshot, stop that item and show the updated diff; never overwrite concurrent changes. Tools without version parameters must also be read back and compared, with the non-atomic validation limit stated explicitly.
2. Build minimal parameters from the current tool schema: agent responsibilities/background or configuration, SDLC steps, memory expectedVersion, etc. Never assume the version number returned by get_agent equals versionNo, and never treat a draft as the online configuration. Do not touch fields not approved this round.
3. As Chief, call `autowonder.propose_platform_actions` with actions as a `{tool,arguments}` array, at most 10 items per call; include only the exact changes the user selected. The user confirms the frozen plan in the platform UI, then the server executes it. When multiple objects have dependencies, batch them and propose the next batch only after the previous one succeeds and is read back; never claim batch atomicity.
4. If the tool is absent, the action is not allowed, or permissions are insufficient: deliver the reviewed diff and the exact manual operation location, marked "not applied"; never look for administrator tokens or bypass to external MCP. For Skill package updates, confirm stage by stage following the real upload/inspect/bind tool contract; never change only the description and pretend the Skill body was fixed.
5. Read the action plan's execution results and read the objects back. Agents may need review submission/publication — separate actions; mark "in effect" only after online-version evidence confirms it. On partial failure, list succeeded/failed/not-executed items; never replay the whole batch blindly, and check versions and content before retrying. Rollback likewise requires a user-confirmed action plan.
6. Maintain `changes.json`: suggestion ID, target, redacted old value, new value, version, plan ID, and confirmation/execution/read-back status. Never write secrets into local records.

## Post-Optimization Verification

Prefer observing similar work items that complete naturally afterwards; never re-dispatch/execute production work items without authorization. When active verification is needed, first state the target, expected cost, and side effects, and get explicit user authorization.

Use the same sampling, coverage, and measurement basis, and check the target signals and quality outcomes on at least two independent new work items; when insufficient, mark "applied, effect pending verification". Compare task complexity, commit size, environment, model, and configuration version; if confounders cannot be ruled out, do not claim causal benefit. Report credits changes only when before/after cost coverage is comparable and uses the same unit and level; faster execution does not automatically mean lower credits. If verification fails, propose a concrete new rollback/adjustment plan; never expand the change on your own.