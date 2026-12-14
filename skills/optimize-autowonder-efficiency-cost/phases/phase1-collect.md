# Phase 1: Collection and Parsing

## Goal

Extract all raw data needed for analysis from the `--debug` logs and capsule directories.

## Steps

### 1.1 Locate the capsule directory from the logs

The `dispatch.prepare_started` event in the logs contains `packageDir`:
```
[HH:MM:SS.xxx] d=<dispatchId> event dispatch.prepare_started ... packageDir=<path>/package
```

The capsule root = the directory two levels above `packageDir`.

### 1.2 Extract events.jsonl

The event stream lives at `<capsule>/state/events.jsonl` during the run and is moved to `<capsule>/observability/events.jsonl` after completion. Check both locations.

### 1.3 Extract key configuration files

Read from each dispatch's capsule:

| File | Location | Content |
|---|---|---|
| SDLC definition | `<capsule>/package/sdlc.json` | step instructions, checklist, gatePolicy |
| Contract document | `<capsule>/bootstrap/runtime-contract.md` | platform-injected facts |
| Work item content | `<capsule>/package/workitem.md` | task description |
| Repository configuration | `<capsule>/package/repos.json` | repository list |
| MCP configuration | `<capsule>/package/skills.json` | declared capabilities |

### 1.4 Extract the system prompt (Agent.md + Soul.md)

From the `payload.systemPrompt` field of the first `turn.started` event in events.jsonl.

### 1.5 Fetch supplementary data via MCP (optional)

If MCP is available:
- `autowonder.get_agent` → fetch the latest Agent definition (may be newer than the one in the capsule)
- `autowonder.get_sdlc` → fetch the latest SDLC definition
- `autowonder.list_workitem_comments` → fetch work item comments (to assess comment quality)

### 1.6 Output

Create `~/aw-diagnosis-{date}/data-index.md`:

```markdown
# Data Index

## Dispatches
- DEV: dispatchId=XXXX, capsule=<path>, steps=[400164, 400165, ...]
- CR:  dispatchId=XXXX, capsule=<path>, steps=[400169, 400170, ...]
- QA:  dispatchId=XXXX, capsule=<path>, steps=[400173, 400175, ...]

## Configuration
- SDLC: sdlcId=XXXXX, steps=N
- Agent: id=XXXXX, name=<name>
- Work item: <title>

## Available Data
- events.jsonl: ✓/✗ (per dispatch)
- sdlc.json: ✓/✗
- system prompt: ✓/✗
- MCP supplement: ✓/✗
```