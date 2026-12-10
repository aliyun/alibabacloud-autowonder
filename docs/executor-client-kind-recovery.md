# Troubleshooting and recovery guide for legacy executors missing a client type

## Background

When executors were created in version 0.8 and earlier, the backend did not enforce writing `executor.client_kind`, and the database column allowed NULL. After upgrading, legacy records therefore exist whose `client_kind` is NULL, an empty string, or pure whitespace. For such records, opening the "Startup command" dialog does not show the Qoder model configuration, and copying the startup command reports 17011 "Executor client type is missing".

This fix (fix/executor-client-kind-recovery-20260920) performs no unfounded bulk backfill: the type can only be explicitly re-selected by an administrator based on the executor's actual affiliation. This document explains how to investigate affected records and how to complete recovery through the UI.

Impact boundary: only executors whose `client_kind` is NULL/empty/whitespace; executors that already have a type, or newly created ones, are unaffected and are never touched by recovery writes (the SQL guard `client_kind IS NULL OR TRIM(client_kind) = ''` ensures only rows whose type is still empty are modified).

## 1. SQL for investigating affected records

> Note: the investigation condition must use `TRIM(client_kind) = ''`, not `client_kind = ''`. The executor table is utf8mb4 without an explicit COLLATE; MySQL 8 resolves it by default to `utf8mb4_0900_ai_ci` (NO PAD, trailing spaces participate in comparison), so `'  ' = ''` is false — the equality form would miss pure-whitespace records, which is exactly the defective semantics before the fix.

Count affected records per tenant:

```sql
SELECT tenant_id, COUNT(*) AS affected
FROM executor
WHERE is_deleted = 0
  AND (client_kind IS NULL OR TRIM(client_kind) = '')
GROUP BY tenant_id;
```

List affected details:

```sql
SELECT id, tenant_id, agent_id, name, status,
       client_kind IS NULL AS kind_null,
       HEX(client_kind) AS kind_hex,
       launch_config IS NULL AS config_missing,
       config_version, gmt_create
FROM executor
WHERE is_deleted = 0
  AND (client_kind IS NULL OR TRIM(client_kind) = '')
ORDER BY tenant_id, id;
```

`kind_hex` distinguishes NULL, empty string (`''`), and pure whitespace (trailing space bytes such as `2020`); `config_missing = 1` means `launch_config` is also missing and must be filled in within the same recovery flow.

## 2. Recovery steps in the UI

1. Go to the "Executor management" list, find the affected executor (e.g. "Standard squad - project manager executor"), and open its "Startup command" dialog.
2. The dialog shows a prominent warning that this executor has no client type, and a required "Client type" dropdown appears (Qoder / Qoder CN).
3. Select the type matching the CLI the executor actually connects to; once selected, the model, reasoning effort, context window, and memory mode are populated with the selected type's defaults and can be adjusted as needed.
4. Click Save. Saving persists the re-selected `client_kind` together with the launch parameters in a single write (with optimistic-lock `config_version` validation; under concurrency the later writer receives 17005 — just refresh and retry).
5. After a successful save, the warning in the dialog disappears and the list refreshes; reopening the dialog shows the model configuration, and both normal and Debug startup commands can be previewed and copied (providers `qoder` / `qodercn` respectively).

Records whose `launch_config` is also missing follow the same flow: re-select the type first, then fill in the required parameters when saving; the two kinds of missing-data errors are distinguishable (see the table below).

## 3. Error code reference

| Error code | Meaning | Handling |
|---|---|---|
| 17011 | Executor client type is missing | Select a type in the startup command dialog and save |
| 17009 | Invalid client type (only QODER_CLI/QODER_CN_CLI are supported) | Choose from the dropdown; do not type other values |
| 17007 | Startup configuration is incomplete | Fill in the model and other parameters in the same dialog and save |
| 17005 | Launch configuration has changed (optimistic-lock conflict) | Refresh and retry saving |
| 10001 | The executor already has a client type; it cannot be changed through launch configuration | If a change is truly needed, go through the manual DBA change process |

## 4. Boundaries and notes

- No automatic migration/backfill: there is no reliable basis for inferring the true type of legacy executors; any bulk UPDATE must be manually confirmed first.
- Recovery writes, like regular writes, are subject to tenant isolation and ADMIN permission; soft-deleted records are not recovered.
- After a successful re-selection save, `client_kind` can no longer be changed through the launch configuration API (the guard rejects it); a wrong selection requires DBA intervention to correct.
- The MCP tool `update_executor_launch_config` uses the same path as the UI and likewise supports recovery writes with `clientKind`.
- The new-executor entry now requires the type, so new data will no longer produce records missing a type.
