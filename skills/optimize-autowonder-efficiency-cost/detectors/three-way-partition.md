# Three-Way Partitioner

## Algorithm

Walk the agent event stream (from `events.jsonl` or the `--debug` logs) and classify each time interval by the adjacent event pair:

| Previous event | Next event | Classification |
|---|---|---|
| `tool_result` | model output (`thinking`/`text`/`tool_use`) | **WAIT** |
| `tool_use` | `tool_result` | **TOOL** |
| model output | model output | **STREAM** |
| `tool_result` | `tool_result` | **TOOL** (parallel batch) |
| other | other | **STREAM** |

Model output events = `thinking`, `text`, `tool_use`, `message`

## Output Metrics

Per step:
- Wall clock (seconds)
- WAIT total + share + segment count + median + max
- STREAM total + share
- TOOL total + share
- Round-trip count (= WAIT segment count)

Global:
- Ten-step total
- Total by role (DEV/CR/QA)

## Interpretation Criteria

| Pattern | Meaning | Direction |
|---|---|---|
| WAIT > 60% | model reasoning dominates; possible concurrency contention (subagents) | check for Agent tool calls |
| STREAM > 50% | large model output volume; possibly no output constraint | check for a hard template |
| TOOL > 40% | long tool execution time; possibly unnecessary commands | check the Top-5 most time-consuming commands |
| WAIT median > 5s | above normal (normal ~2-4s) | possible concurrency contention or oversized context |

## Notes

- While a subagent runs, the main line's WAIT is abnormally high (contention for the same provider's concurrency quota)
- The first round trip after each resume may be misclassified (the previous event is `agent status`, not `tool_result`)
- `durationMs` is batch-cumulative and **must not be summed** (parallel tools' durationMs each include wait time)