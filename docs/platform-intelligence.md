# Internal invocation of platform intelligence

`PlatformIntelligenceService` wraps the current workspace's system platform agent (`kind=PLATFORM`, Chief of Staff out of the box) as a Spring internal service. Business modules can query availability, submit intelligence requests, and read results without knowing agent IDs, executor IDs, or the WebSocket protocol.

Calls use the identity and configured capabilities of the agent's current online version, reusing the existing conversation packaging, runtime dispatch, persistence, and failure-recovery mechanisms. No new model configuration is added, and no large model is called directly bypassing the agent.

## Interface

Package: `com.aliyun.autowonder.agent.PlatformIntelligenceService`.

| Method | Purpose |
| --- | --- |
| `getStatus(Long workspaceId)` | Read-only query of whether the capability is currently dispatchable |
| `invoke(Long workspaceId, UUID requestId, String prompt)` | Asynchronously submits a single independent request; returns the invocation record |
| `getResult(Long workspaceId, UUID requestId)` | Queries persisted status, reply, and error; returns `null` when absent |

`workspaceId` is the workspace ID, corresponding to `tenant_id` in existing tables. All entry points require a positive ID; invocation and result queries also require a non-null UUID, and invocation requires a non-blank prompt.

This is an internal service for trusted backend modules. Callers must complete business permission checks first and obtain the workspace ID from a trusted login context or background task record. Never pass arbitrary user-supplied IDs directly to this service. Intelligence execution inherits the agent's existing capability and permission configuration; prompts should contain only data the workspace is allowed to process.

## Invocation example

Inject the service via constructor, for example:

```java
@Service
public class SummaryService {
    private final PlatformIntelligenceService intelligence;

    public SummaryService(PlatformIntelligenceService intelligence) {
        this.intelligence = intelligence;
    }

    public PlatformIntelligenceService.InvocationResult submit(
            Long workspaceId, UUID requestId, String text) {
        return intelligence.invoke(workspaceId, requestId,
                "Summarize the main conclusions and action items of the following material:\n" + text);
    }
}
```

The business side generates and stores a `UUID.randomUUID()` for one logical request. After submission, query via a background task or a follow-up request **after the submitting transaction ends**:

```java
var result = intelligence.getResult(workspaceId, requestId);
if (result == null) {
    // No such invocation record in the current workspace.
} else if (!result.isTerminal()) {
    // Not finished yet; query again later. Never wait indefinitely in the request thread.
} else if ("SUCCESS".equals(result.status())) {
    String markdown = result.content();
    // Consume the reply. When model output is used structurally, the business side should parse and validate it.
} else {
    String reason = result.error();
    // FAILED or CANCELED; hand off to the business side.
}
```

Returned fields: `requestId`, `conversationId`, `turnId`, `status`, `content`, `error`. While running it is usually `PROCESSING` (the underlying layer also supports `QUEUED`); terminal states are `SUCCESS`, `FAILED`, `CANCELED`. Replies are text/Markdown; failures or cancellations may carry partial content, so judge success by status.

Within the same workspace, sequential retries with the same request ID and identical prompt read the existing result instead of submitting a new task, and remain readable even if the agent later goes offline. An existing request ID with a different prompt reports a parameter error. Different business requests use different UUIDs; concurrent calls should each use their own UUID and never submit the same ID concurrently. To re-execute a failed request, generate a new UUID.

Each logical request owns a dedicated `PLATFORM_INTERNAL` conversation and shares no chat history with IM, work item clarification, or other requests. The internal invocation's identity prompt appends API-mode constraints requiring direct text replies without interactive tools that need user answers.

## Availability and offline handling

`CapabilityStatus` contains `agentId` and `status`; `isAvailable()` is `true` only for `AVAILABLE`.

| status | Meaning |
| --- | --- |
| `AVAILABLE` | The agent is configured online, with a valid online version and a dispatchable executor |
| `NOT_CONFIGURED` | The current workspace has no valid platform agent |
| `AGENT_OFFLINE` | The agent's business status is not ONLINE |
| `VERSION_UNAVAILABLE` | The online version is missing, ownership mismatches, or the identity prompt is absent |
| `RUNTIME_UNAVAILABLE` | No dispatchable executor — possibly offline, at capacity, or in recovery isolation/cooldown |

Status queries create no agent, conversation, or task, and do not advance the executor polling cursor. `RUNTIME_UNAVAILABLE` is not equivalent to the agent being configured offline.

When unavailable for a new request, `invoke` throws `PlatformIntelligenceService.UnavailableException`; read the reason via `getCapabilityStatus()`. No pending conversation is created. Callers may show temporarily-unavailable, retry later, or choose their own fallback logic.

Status is an instant snapshot; it reserves no capacity and cannot guarantee model-provider health. The runtime may still drop after a status check; actual submission or subsequent execution may fail. Underlying dispatch/storage exceptions continue to propagate to the caller and are never disguised as success; when the submission outcome is uncertain, query with the original request ID or retry sequentially. Submitted turns reuse the existing recovery mechanism; the business side should set its own wait deadline — stopping polling does not cancel execution. Do not wait for the reply inside an uncommitted transaction wrapping `invoke`; actual delivery happens after the transaction commits.

## HTTP status endpoint

```http
GET /api/platform-intelligence/status
```

Reuses the project login state, current workspace context, and `READ_ONLY` workspace access permission, returning the standard `Result<CapabilityStatus>` wrapper. For example, its `data` part:

```json
{
  "agentId": 123,
  "status": "RUNTIME_UNAVAILABLE",
  "available": false
}
```

Clients do not pass workspaceId. This round exposes only the read-only status HTTP endpoint; intelligence invocation and result queries are integrated by business modules through the Spring internal service above.

## Implementation and verification

- Service: `src/main/java/com/aliyun/autowonder/agent/PlatformIntelligenceService.java`
- Status endpoint: `src/main/java/com/aliyun/autowonder/agent/PlatformIntelligenceController.java`
- Internal conversation channel: `src/main/java/com/aliyun/autowonder/conversation/PlatformIntelligenceChannelSink.java`
- Reuses existing conversation tables with no new database migration; results are already persisted by the conversation service, and the internal channel needs no IM message delivery.

Related regression tests:

```bash
mvn -q -DskipFrontend=true -DskipGitCommitId=true \
  -Dtest=PlatformIntelligenceServiceTest,PlatformIntelligenceControllerTest,AgentConversationServiceTest,ExecutorSelectorTest test
```

Tests cover status classification, offline rejection, sequential retries, workspace and channel isolation, terminal-state result reads, internal conversation API mode, and read-only dispatch probing.