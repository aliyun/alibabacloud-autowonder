# Runtime Usage — AutoWonder client runtime guide

The AutoWonder client runtime (Runtime) runs on the execution machine, connecting to the platform, claiming tasks, and invoking the local Qoder CLI or Qoder CLI CN. Since `0.3.33` the Runtime is distributed via [`@alicloud/autowonder`](https://www.npmjs.com/package/@alicloud/autowonder); earlier pinned versions use the `autowonder` package. The installed command is still called `autowonder`.

## 1. Environment requirements

| Item | Requirement |
|---|---|
| Node.js and npm | Qoder-family tasks require Node.js 20 or later. npm is needed when launching via `npx`. |
| Agent CLI | Install and sign in to the Qoder CLI or Qoder CLI CN matching the executor configuration on the execution machine. |
| Network | The execution machine can reach the npm registry and the platform's WebSocket endpoint. |

## 2. Connecting a platform executor

1. An administrator opens the target executor's "Startup command" under "Executor management". When creating an executor, choose the Qoder CLI or Qoder CLI CN that matches the execution machine.
2. Select the execution machine's system (macOS / Linux or Windows) and click "Copy startup command". The platform fills in the connection address, executor token, and launch parameters, and selects the npm package and exact version from the executor's pinned version or the deployment's recommended version.
3. Paste and run the full command in the execution machine's terminal. Windows uses PowerShell. Keep the process running and confirm on the platform that the executor is online.

## 3. Commands and common parameters

The table below uses the installed `autowonder` executable syntax. Platform connection and work item attachment operations can use the commands returned by the platform and MCP respectively.

| Command | Description |
|---|---|
| `autowonder connect` | Connects to the platform in the foreground. Use the full command copied in the previous section. |
| `autowonder start [--provider qoder]` | Starts the daemon in the background in local mode. |
| `autowonder stop` | Stops the background daemon. |
| `autowonder status` | Shows daemon status and health information. |
| `autowonder dispatch <assignment.json>` | Submits a task in local mode. |
| `autowonder install [--force]` | Installs or updates the daemon binary and starts it. |
| `autowonder workitem upload` | Uploads local attachments. Use the command with upload credentials returned by MCP. |
| `autowonder workitem download` | Downloads work item attachments. Use the command with download credentials returned by MCP. |

### Common launch parameters

| Parameter | Description |
|---|---|
| `--provider <name>` | `qoder` or `qodercn`. Specify `qodercn` explicitly when using Qoder CLI CN. |
| `--max-tasks <n>` | The executor's maximum concurrent tasks. The platform can configure 1–10 and passes 5 by default. When running `connect` directly, omit this parameter; the CLI defaults to 10. |
| `--workspace-root <path>` | The tasks' workspace root directory. When `connect` does not specify one, `~/autowonder_workspaces_<provider>_<executor-id>` is used. |
| `--model` / `--reasoning-effort` | Set the model and reasoning effort according to the executor's model configuration. |
| `--context-window <n>` | Context window; one of `1000000`, `400000`, `260000`. |
| `--memory-mode <mode>` | `platform` (default), `provider-local`, or `none`. |
| `--name <name>` | Runtime name; defaults to a combination of provider and executor ID. |
| `--debug` | Outputs daemon and agent activity to the console and logs for troubleshooting. |

## 4. Typical usage

### 4.1 Connecting to the server (resident execution machine)

Follow the steps in [Connecting a platform executor](#2-connecting-a-platform-executor) to copy and run the command. After the launch configuration or deployment-recommended version updates, copy again from the same entry point.

### 4.2 Local mode (submitting tasks manually)

If the required version is already installed, run the `autowonder` commands from the table above directly. When running via `npx`, specify the same published exact version for this group of operations. To match a particular deployment, read the package name and version from the launch command that platform generates. The Bash example below applies to `0.3.33` and later; enter the full version number at the prompt.

```bash
read -r -p 'Enter the Runtime version ' runtime_version && (
  runtime_package="@alicloud/autowonder@${runtime_version:?Specify the Runtime version}"
  npx -y "$runtime_package" start &&
    npx -y "$runtime_package" dispatch ./assignment.json &&
    npx -y "$runtime_package" status
)
```

### 4.3 Specifying the workspace directory (e.g. a non-C drive on Windows)

Open "Edit full command" in "Startup command", add or modify `--workspace-root`, and save. For example, add `--workspace-root 'D:\autowonder'` while editing. Return to the startup command panel, select the target system, and copy again. The platform generates the full command suited to that system. For more configuration operations see the [executor restart guide](executor-restart-controls.md#edit-and-apply-the-full-launch-command-online).

### 4.4 Uploading requirement/design documents to a work item

1. In a client with AutoWonder MCP configured, call `autowonder.workitem_cli_upload_token`, passing the work item ID as `id`. The returned POSIX and PowerShell commands use the deployment-recommended Runtime version and set an `AUTOWONDER_UPLOAD_TOKEN` valid for 30 minutes.
2. Pick the command matching your terminal and replace the `--file` placeholder with a local path. To upload multiple files, pass one `--file` parameter per file. After running, use `autowonder.list_workitem_documents` to confirm the attachments were uploaded.

For downloads, call `autowonder.workitem_cli_download_token` with the same work item ID and fill in `--output-dir` in the returned command. Use `--file` to select an attachment, or remove the parameter to download all attachments.

## 5. FAQ

### Q1. Windows task execution reports `symlink ... A required privilege is not held by the client`

This error can occur when the Runtime projects repositories into the workspace.

```
execute dispatch: project repo XXX into workspace: symlink
C:\...\repos\XXX → ...\workspace\repos\XXX:
A required privilege is not held by the client.
```

Creating directory symbolic links on Windows requires the corresponding privilege. First re-copy the startup command with the platform-recommended Runtime version. Newer Runtimes can project repositories using NTFS junctions, which ordinary users can create. To move the workspace to another drive, set `--workspace-root` per section 4.3.

### Q2. How do I set a custom workspace directory?

Set `--workspace-root` per section 4.3. When the parameter is omitted, `connect` defaults to `autowonder_workspaces_<provider>_<executor-id>` under the user's home directory.

### Q3. Startup reports `No agent CLI detected`

Confirm the execution machine's terminal can find the selected Qoder CLI or Qoder CLI CN, then run the corresponding startup command. When starting Qoder CLI CN manually, set `--provider qodercn` explicitly.

### Q4. Node.js version error with Qoder-family clients

Upgrade the execution machine's Node.js to 20 or later, then re-run the startup command.

### Q5. Launch parameters rejected

Check the parameters and values against section 3. For a platform executor, verify the launch configuration and copy the command again.

### Q6. How do I view detailed task execution logs?

Copy the debug-mode command from the startup command panel, run it, and inspect the console and log files. Restore the normal startup command after troubleshooting.

## 6. References

- [Community Runtime configuration](community/runtime-configuration.md)