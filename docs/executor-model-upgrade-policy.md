# Executor task model upgrade policy

Each executor can manage its task model upgrade policy independently in the executor details, or via the MCP
`autowonder.get_executor_launch_config` / `autowonder.update_executor_launch_config`.
The policy is read at the next task dispatch and does not change the executor process's default model.

```json
{
  "id": 123,
  "version": 4,
  "memoryMode": "platform",
  "model": "auto",
  "reasoningEffort": "medium",
  "contextWindow": "260000",
  "modelUpgradePolicy": {
    "enabled": true,
    "levels": [
      { "entryCount": 3, "model": "performance" },
      { "entryCount": 5, "model": "ultimate" }
    ]
  }
}
```

Model IDs are examples only; you must use actual IDs supported by that executor's provider. Qoder models are validated against the server-side catalog;
model IDs for other executors are entered by the user and verified by the corresponding provider at actual startup.
Entry counts must be increasing integers, the first item at least 2, and models must not repeat. Model order is user-defined; the platform does not infer a capability ranking.
No configuration or `enabled: false` both mean no upgrade; when an older client omits the entire policy field, the existing policy is preserved.
To disable and clear, pass `{ "enabled": false, "levels": [] }`.
To update only the policy, pass `id`, `version`, and `modelUpgradePolicy` via MCP; other launch parameters keep their current values.
The UI uses a separate `GET/PUT /api/executors/{id}/model-upgrade-policy` and does not modify the startup command.
Updating launch parameters at the same time still follows the existing full-save rules: read the configuration first and send back the other parameters to keep along with the version number.

The same work item or the same scheduled task run counts separately, distinguished by Agent ID: the first entry into QA does not upgrade; when QA returns to RD,
RD's entry count increases. Step progression, retries, recovery, and comment interactions within the same Agent do not increase the count.
After reaching the last level, it stays at the last level; a new task restarts counting and uses the default model.
The existing automatic handoff count limit and transfer-to-human logic remain in effect; the upgrade policy does not increase the handoff budget.

Each dispatch's selection result is written to `dispatch_model_selection`; subsequent sends reuse the frozen result to avoid repeated upgrades.
Startup logs include the actual model, entry count, hit threshold, policy version, and reason code:
`POLICY_DISABLED`, `THRESHOLD_NOT_REACHED`, `ENTRY_THRESHOLD_REACHED`, `INTERACTION`, `MODEL_UNAVAILABLE`.
Qoder upgrade models no longer available in the catalog are not dispatched; the executor's default configuration is used instead and `MODEL_UNAVAILABLE` is recorded.

## Rollout order

1. Run `docs/migration/V080__dispatch_model_selection.sql` to create the decision snapshot table.
2. Release and start a runtime that supports `TASK_MODEL_SELECTION_V1`.
3. Release the server and frontend, then enable executor policies as needed.

Old runtimes remain compatible when the upgrade threshold is not reached; an actual upgrade requires the runtime to declare the protocol capability above, otherwise it fails explicitly,
preventing the server from recording an upgrade while the executor still uses the old model. Verifying runtime logs and new-task default model behavior is not equivalent
to completing end-to-end startup acceptance with a real provider.
