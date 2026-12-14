# Three-Way Partition Precise Algorithm

## Event-line regex
```
^\[(\d\d:\d\d:\d\d\.\d{3}) \+[\d.]+s\] d=(\S+) agent (\S+) (.*)$
```

Or from events.jsonl:
```json
{"type": "agent.tool_use|agent.tool_result|agent.message|llm.thinking_started|llm.thinking_completed", ...}
```

## Classification rules (pseudocode)

```python
MODEL_EVENTS = {"thinking", "text", "tool_use", "message"}

for i in range(1, len(events)):
    prev_kind, curr_kind = events[i-1].kind, events[i].kind
    interval = events[i].time - events[i-1].time
    
    if prev_kind == "tool_result" and curr_kind in MODEL_EVENTS:
        bucket = "WAIT"      # thinking delay after the model receives a tool result
    elif prev_kind == "tool_use" and curr_kind == "tool_result":
        bucket = "TOOL"      # actual tool execution time
    elif prev_kind in MODEL_EVENTS and curr_kind in MODEL_EVENTS:
        bucket = "STREAM"    # token generation in progress
    elif prev_kind == "tool_result" and curr_kind == "tool_result":
        bucket = "TOOL"      # parallel batch draining
    else:
        bucket = "STREAM"    # fallback
```

## Known boundaries

1. **While a subagent runs** — the main line's WAIT is artificially elevated (concurrency-quota contention); it does not mean the model is really thinking
2. **First turn after resume** — the previous event is `agent status`, not `tool_result`; a naive classifier misattributes it to STREAM
3. **The `durationMs` field** — it is "per-batch cumulative", not "per-call"; it must never be summed