# Evidence Level Standards

## Three Tiers

### [Empirical]
Corroborated by logs/behavior/artifacts/data; re-checkable.
- a specific seq or timestamp
- specific command content
- the agent's exact words (reassembled from message/thinking events)
- the actual existence of a file (ls/stat)

### [Phenomenon empirical · root cause inferred]
The phenomenon has data support, but the root cause is inferred from reading code only (not runtime-verified).
- must be labeled "not runtime-verified"
- not used as a final verdict, only as reference

### [Zero current impact]
The defect is real but caused no observable consequence this round.
- not reported as an urgent issue
- recorded as a latent risk
- explain under what conditions it becomes a real problem

## Rules

1. Issue classification and priority are **based only on empirical evidence**
2. Inferred conclusions **must be labeled**
3. "There might be a problem" **does not go in the report** — either there is evidence or it is not mentioned
4. Fix priority is ordered by "whether real consequences have already occurred", not by theoretical severity
5. **Final conclusion review** — before the report is finalized, each issue/conclusion must be re-checked against the logs one by one and confirmed before it is kept; if re-checking finds the evidence does not hold or is overturned by a counterexample, downgrade it to [Phenomenon empirical · root cause inferred] or remove it outright