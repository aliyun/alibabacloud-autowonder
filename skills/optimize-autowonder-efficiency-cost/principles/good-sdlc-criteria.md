# The Three Positive Criteria for a Good SDLC

## 1. Hard template (empirically effective)
- Fixed section headings
- Write "none" when there is no content
- Do not improvise

Measured effect: output volume is 1/4 of prose-style (752 vs 2944 characters), field completeness 10/10.

## 2. Clear branch criteria
- First-time/rework has clear criteria (e.g., "whether there is prior feedback")
- Each branch gives concrete actions
- No ambiguous gray area allowed

## 3. Environment constraints + fallback
- Make clear "what must not be done" (e.g., "do not start the whole Spring Boot")
- Give a fallback path for objective limitations (e.g., "mark as not applicable; do not judge failure based on it")
- Do not let a step get stuck because of a missing environment

## SDLC Self-Check Checklist

For each step, ask:
- [ ] Does every action have a scale constraint (budget notes)?
- [ ] Does every metric specify a tool and a basis?
- [ ] Is each named tool actually present in the execution environment/package?
- [ ] Are there counterfactual prohibitions?
- [ ] Is the output requirement a hard template?
- [ ] Is there a long fallback prose passage papering over platform gaps?
- [ ] Is reusable upstream output declared?
- [ ] Are checklist / gatePolicy non-empty?
- [ ] For steps with long commands, is there a sentence "get results within the current turn + encourage parallel launching + do not end the turn to wait"? (copy the template from pattern 8 in `detectors/sdlc-bad-patterns.md`; only this sentence — do not expand into turn budgets and failure consequences, and do not write "forbidden to use `&`", which would ban concurrency too)