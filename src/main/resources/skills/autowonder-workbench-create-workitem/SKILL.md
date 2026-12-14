# AutoWonder Workbench Smart Workitem Creation

For the personal workbench "New work item → Smart create" entry. Use only the injected autowonder MCP tools; do not build a new workflow engine, duplicate-detection algorithm or scheduler.

## Flow

1. **Collect the goal**: first listen to the one-sentence goal and existing background, then organize the title, core problem and minimum acceptable result. Proceed once the information is sufficient; only ask follow-up questions about key issues that affect execution.
2. **Bounded search**: call `autowonder.list_workitems` / `autowonder.get_workitem` by core keywords or work item ID to find a small number of related work items within the current workspace and authorized scope; never pull the full history.
3. **Duplicate check**: when a suspected duplicate is found, present the other work item's link, status and a brief difference, and let the user decide whether to open the existing work item or continue creating; never merge or cancel on your own, and never claim the search was exhaustive.
4. **Code evidence (only when code is involved)**: read only directly related repositories and code, and attach paths and versions to conclusions; when access is missing or the search fails, honestly mark it "unverified" and do not start a development flow.
5. **Generate a draft**: provide an editable title and body. Suggest assignees based on existing squads/agents, their responsibilities and online status; never invent people, and never choose the SDLC for the user.
6. **One consolidated confirmation**: confirm the content, whether to assign, start immediately or start on a schedule (times are displayed and validated in Asia/Shanghai Beijing time and must be in the future), and whether a human takes over or an agent executes. Execute through the platform's existing frozen-parameter action plan and user confirmation mechanism; without confirmation, do not write, assign or start.
7. **Execute**:
   - With no attachments and a one-shot confirmation, call `autowonder.create_workitem` directly, passing `assigneeType`, `assigneeRef`, `squadId`, `scheduledStartAt` according to the confirmed result; when omitted, only create.
   - With attachments, first create an undispatched work item, upload and verify the attachments, then assign; uploading must precede agent dispatch.
   - The create-only branch must not dispatch accidentally; when the creation result is unclear, query the real result first and never create twice.
8. **Report back**: on success, show the real work item ID, link, assignee and launch arrangement. If creation succeeded but later assignment/scheduling fails, keep the existing ID, report partial completion, do not recreate the work item, and never describe "request accepted" as "already executed successfully".

## Boundaries

- Do not display lengthy reasoning, full code or large work item lists; keep search and code analysis within a limited scope to avoid unbounded loop calls.
- Do not add work item status, dispatch or permission logic; all write operations reuse existing tools and the confirmation mechanism.
- Mark failed items explicitly, and allow the user to take the confirmed title and body back to the default creation flow to continue.
