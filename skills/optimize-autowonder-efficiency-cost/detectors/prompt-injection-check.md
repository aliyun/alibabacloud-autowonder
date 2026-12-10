# Prompt Injection Check

Verify that the platform-side fact injection is in place (check from the `prompt` field of `turn.started` or from `runtime-contract.md`):

| Check item | Marker | Description |
|---|---|---|
| `## Artifact Lifecycle` | P1 | where step-boundary outputs go |
| `## Available Capabilities` | P6 | list of actually available capabilities |
| `## Already Accepted Output` | P7 | list of previously accepted outputs (only present after the first step) |
| `## Upstream Delivery` | P7 | list of upstream deliverables (only present after the first dispatch) |
| `## Step Budget` or `【Budget Constraint】` | budget | scale guidance |
| `## Checklist` | checklist | delivery check items |
| `is a symlink to` | P3 | repository path is a symlink |
| `Copy this for the active step` | N4 | step-event example |
| `evidenceRefs, spelled exactly` | P2 | field-name warning |

**If missing → report as a platform-side issue (the user should upgrade the executor version).**