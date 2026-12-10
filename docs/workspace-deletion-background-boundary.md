# Workspace soft delete = background execution boundary

Work item #59363. After a workspace (`org` row) is logically deleted, no background business of that workspace runs anymore, and no notifications of that workspace are sent.
All historical data and audit records are retained; other valid workspaces are unaffected.

## 1. Covered entry points

| Category | Entry point | Boundary implementation |
| --- | --- | --- |
| External sync (inbound) | `AoneCommentPoller` (3s), `AoneInboundPoller` (3s), `AoneReconcilePoller` (5min) | `ExternalProjectBindingDao.listEnabled` inlines `INNER JOIN org ... is_deleted = 0`; each binding's workspace validity is re-checked before processing |
| External sync (outbound) | `AoneOutboxDispatcher` (3s) | Validates the workspace before dispatching each outbox row; deleted workspaces fail terminally with no further external calls |
| Business writes | `AoneInboundSyncService#syncWorkitems / syncLinkedWorkitem / syncLinkedComments / reconcileLinkedWorkitems` | Entry validation; late batches return empty results directly: no comments/links written, no guidance triggered, no notifications produced |
| Notifications | `NotifyService` (in-app + IM channels) | `WORKSPACE`-domain events are validated before persistence; re-validated before `AFTER_COMMIT` deferred IM delivery. The `PLATFORM` domain is unaffected |
| Scheduled tasks | `ScheduledTaskScheduler`, `ScheduledTaskRunCompensationTask` | Validated before scan/compensation; on hitting a deleted workspace, ACTIVE tasks are set to PAUSED and skipped |
| Auto dispatch | `DispatchAdmissionService`, `DispatchCompensationTask` | Terminal admission returns `WORKSPACE_DELETED` (no longer degrading to `AGENT_OFFLINE`); compensation no longer re-drives |
| Deletion linkage | `WorkspaceDeletionLinkage` | Adds `disableExternalBindings`: `enabled=1 -> 0` inside the deletion transaction (`enabled=1` is an optimistic condition; repeatable) |
| Legacy data | `WorkspaceBackgroundGovernanceTask` | Hourly governance scan converging enabled bindings / ACTIVE tasks / non-terminal dispatches left over from before deletion |

Platform-shared bot bindings (feishu/dingtalk `SHARED`) keep their existing behavior on deletion: disabled inside the transaction.
`LEGACY` bindings hold their own credentials and still require explicit operator disabling (an existing design boundary).

## 2. Race handling

- **Between scheduling and execution**: `listEnabled` is the authoritative filter; after the deletion commits, no new polling cycle picks up the binding.
  The poller re-validates each binding, covering "binding already fetched, deletion commits mid-poll".
- **Between deletion and notification**: `NotifyService` validates before writing and re-validates before `AFTER_COMMIT` deferred IM delivery;
  in-app notifications already persisted are part of the committed transaction and are not rolled back.
- **Between deletion and dispatch**: `DispatchAdmissionService` validates the workspace before the `PACKAGING -> DISPATCHED` CAS;
  if the deletion commits first, sending is refused; otherwise the post-deletion linkage stops in-flight dispatches.
- **Late results**: the four background entry points of `AoneInboundSyncService` validate the workspace; batches arriving after deletion write no business data.

## 3. Legacy data governance (repeatable)

`WorkspaceBackgroundGovernanceTask` (hourly by default, Redis cluster lock, batch 100):

1. Selects workspaces "logically deleted but still with background residue": external bindings with `enabled=1`, `ACTIVE` scheduled tasks,
   or non-terminal dispatches. All three SQL branches inline-join `org.is_deleted = 1`, so valid workspaces can never be selected;
2. For each workspace, reuses the deletion linkage's three actions: disable external bindings, pause ACTIVE tasks, stop in-flight dispatches;
3. Once residue is cleared, the workspace automatically leaves the candidate set, so repeated execution is an idempotent no-op and never affects valid workspaces.

The historical workspace 10010 from the work item is converged automatically by this task in the next cycle after deployment; no business data or audit records are deleted.

Verification SQL (operations check, read-only):

```sql
-- Whether the workspace still has background residue (all three rows should be 0)
SELECT
  (SELECT COUNT(*) FROM external_project_binding
    WHERE tenant_id = 10010 AND enabled = 1 AND is_deleted = 0) AS enabled_bindings,
  (SELECT COUNT(*) FROM scheduled_task
    WHERE workspace_id = 10010 AND status = 'ACTIVE' AND is_deleted = 0) AS active_tasks,
  (SELECT COUNT(*) FROM dispatch
    WHERE tenant_id = 10010 AND is_deleted = 0
      AND status IN ('PENDING','PACKAGING','WAITING_FOR_PAUSE','DISPATCHED','ACKED','RUNNING','PAUSING','PAUSE_FAILED')
  ) AS in_flight_dispatches;

-- Binding rows after governance (data retained, only enabled=0)
SELECT id, tenant_id, provider, external_project_id, enabled, is_deleted, version
FROM external_project_binding WHERE tenant_id = 10010;
```

The stop reason can be confirmed directly from `org.deleted_at/deleted_by`, the `ORG_DELETED` audit at deletion time (detail includes
counts such as `disabledExternalBindings`), and the governance task log
(`workspace background governance tenantId=... disabledExternalBindings=... pausedScheduledTasks=... stoppedDispatches=...`).

## 4. Known external side effects (irreversible)

- In-app notifications already sent, IM messages already delivered, and external requests already sent to Aone cannot be recalled;
  this change only guarantees no new deliveries after the deletion commits.
- The tiny race window between deletion and delivery is narrowed by "validate before delivery + next idempotent cleanup", without distributed locks.
- The Aone comment watermark's skip window during deletion is not replayed: after restore, sync continues from the new window.

## 5. Restore policy (requires human confirmation)

`WorkspaceService.restoreWorkspace` only restores the `org` row to valid; it does **not automatically restore**:

- external project bindings stay `enabled=0`;
- scheduled tasks stay `PAUSED`;
- shared/LEGACY bot bindings stay disabled/in their original state;
- stopped dispatches do not restart automatically.

After confirmation, the operator must explicitly re-enable bindings and tasks. The audit detail records
`scheduledTasksResumed=false` and `externalBindingsResumed=false`; restore causes no message flooding.