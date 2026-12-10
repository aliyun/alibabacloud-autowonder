# Human input during execution

Apply `V061__dispatch_requests.sql` first, deploy the platform, then upgrade the Runtime. Workflows with `gatePolicy.humanApprovalRequired` or `gatePolicy.askWhenUnclear` enabled are dispatched only to Runtimes that declare `DISPATCH_REQUESTS_V1`; workflows with neither enabled can still use older Runtimes. V061 only adds tables, so older databases that have not applied the optional V037 remain supported.

## Deterministic human gates

Turning on "Require human approval after completion" on the SDLC step edit page is equivalent to setting `humanApprovalRequired: true` in `gatePolicyJson`. Approvers default to the work item creator; specific members and identity tags can also be multi-selected. When a request is created, they resolve to workspace members with write access and the list is saved. Approval by any one designated approver is sufficient; other members can view but cannot act, and administrators cannot bypass the list either. Current write access is re-checked on every response. Example custom configuration:

```json
{"humanApprovalRequired":true,"humanApprovers":{"includeCreator":true,"userIds":[123],"identityTags":["acceptance"]}}
```

When `humanApprovers` is not configured, the work item creator is used; with explicit configuration, the union of the creator, the selected members, and members matching the tags is used. If nobody qualifies, creating the approval is rejected and the gate cannot be skipped. After the Runtime validates and uploads this step's artifacts, the work item page shows the full step name and "Approve and continue / Request changes", sends an in-app notification to the approvers, and notifies people with bound accounts through the platform IM channel. The approval note may be empty; requesting changes requires a non-empty note. Approvals have no time limit; canceling the execution or closing the work item still ends the wait. Approval is bound to the dispatch, step attempt, and artifact fingerprint; changed artifacts, rejection, or cancellation all prevent approval from passing. Rejection is handled against the original step's fix budget. Ordinary Q&A answers and agent credentials cannot approve.

While a valid human approval or question is unanswered, the work item's dashboard category, list filter, and detail view all show "Pending decision"; after an answer, it is reclassified by the existing execution status. The work item remains owned by the original agent, keeping its dispatch and execution slot while waiting; pending decision is not implemented by reassigning the owner or advancing business nodes.

Gates constrain step progression; to control external operations such as releases, put that operation in a separate step after the gate. Changing workflow configuration during a run does not change task packages already dispatched.

## Q&A within the same execution

"Ask the user when facts are unclear in this step" is off by default; only the current step with `gatePolicyJson.askWhenUnclear: true` explicitly set may ask questions. Both the Runtime and the server intercept requests when it is off — even if key facts are unclear, no ad hoc Q&A can be started; the agent should continue with known facts or report a blocker. When enabled, describe which facts need follow-up questions in the step execution instructions or skills; the agent generates the questions and options. The old `askWhenUnclearGuidance` field is no longer used and is removed when edits are saved. If no answer arrives, the agent continues with known facts and its authorization, never treating silence as consent; this setting adds no completion gate and is independent of human approval.

`POST /dispatches/{id}/request-input` example:

```json
{"key":"environment-1","message":"Please select an environment","schema":{"type":"object","properties":{"environment":{"type":"string","enum":["development","testing"]}},"required":["environment"]}}
```

The endpoint waits for a real human and returns `{"action":"accept","content":{"environment":"user input"}}` or `{"action":"decline"}`. Single choice uses `string + enum` or `oneOf`; multiple choice uses `array + items.enum` or `items.anyOf`; choice questions also allow a custom "Other ideas" answer. Never treat a decline or an error as default consent. Use a new key for each question; network retries reuse the original key. String, boolean, numeric, and string-array fields are supported; questions and answers are limited to 32 KiB each.

Any real human with workspace write access can answer. The work item creator, the current human owner, human commenters/mentioners, and Q&A and approval responders all count as human participants; new questions notify these participants, reusing the in-app notification center and the platform IM queue. Pages and notifications show the full step name. Retrying a request does not send duplicate notifications.

Q&A keeps the original dispatch, tool calls, and execution slot, and heartbeats continue; the wait has its own 30-minute limit and does not consume the model work timeout. The tool's own timeout should also cover this wait. Codex native `requestUserInput` / form elicitation and Qoder form elicitation are bridged; other providers can call the same local API. There is no ACCTest-, Terraform-, or Jarvis-specific logic here.

## Multilingual and original content

The system UI, approval/Q&A notifications, and request validation errors support Chinese and English. Notifications are generated per recipient's `ui.locale` and then persisted; the same language snapshot is enqueued with the IM task, and later preference changes do not rewrite this delivery or historical notifications. Error responses are rendered in the request language, preserving the original error code, HTTP status, and diagnostic logs.

Generic titles generated by Codex native Q&A are explicitly marked in the schema with `"x-autowonder-message-kind":"CONFIRMATION_REQUIRED"`; the frontend and notifications translate the title by that intent; questions, options, and answers are kept verbatim. This optional extension is saved with the existing schema and remains valid when Q&A is restored; older platforms ignore the extension and show the original title. For old records without a mark or with an unknown mark, and for user and AI text, translation intent is not inferred from the original text. Platform-generated approver names are marked with `nameKind: "USER_ID"`; real names are kept as-is even if identical to the default copy; default step-name marks in old records are rendered as-is.

Verification: `mvn -DskipGitCommitId=true -DskipFrontend=true -Dtest=McpToolServiceTest,DispatchRequestServiceTest,DispatchServiceRecoveryTest,DispatchRequestNotificationListenerTest test`. After starting an isolated server per `e2e-tests/AGENT_GUIDE.md`, you can run `python3 e2e-tests/dispatch-requests-e2e.py --runtime-json <runtime.json> --daemon <new Runtime binary>`.
