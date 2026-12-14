# Memory review and cleanup

The everyday memory list (including grouping by agent) shows only pending-review and adopted memories when no status is specified. Explicitly filtering REJECTED shows historical rejection records; retrieval reuse still allows only ADOPTED.

Review disposition rules:

- Key assertions in the original text are evidenced and worth reusing: adopt.
- Only some assertions hold: trim or correct the body and adopt within the same review request. `editedContentMd` and the optional `editedType` are committed with the ADOPT transaction; ordinary edits do not automatically become fact reviews.
- Clearly wrong, outdated, superseded duplicates, or content with no reuse value: soft delete. The delete transaction cleans up the workspace's agent bindings and keeps the DELETE audit; historical execution packages are not written back.
- No evidence yet, or belonging to another system: keep pending review, and record per ID the evidence gap, fact source, recovery conditions, and who should take over; missing evidence must not be equated with being wrong.

You cannot infer that a Terraform repository's use of gomonkey means it must fail in a given environment, nor infer from tests reading environment variables that ACC did not inject them. Partial evidence can only support adopting the trimmed facts.

SDLC 10019 / agent 10040 have been updated via MCP: process after the scope is frozen, one outcome per ID, totals aligned with IDs; the wrap-up reuses evidence and submits the checklist, handoff, and completion against the current attempt. Snapshots before and after the online configuration change are saved in the local diagnostic directory `16888/policy-update`.

Compatible deployment: before the new platform is deployed, the old delete_memory may still reject memories that have agent bindings; the SDLC retires that entry and explicitly reports the bindings pending cleanup, without falsely claiming the deletion succeeded. The 39 historical pending-review entries are not automatically deleted by the configuration release.
