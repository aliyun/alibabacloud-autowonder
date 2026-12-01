# PRD and Prototype Design Trial

Use the GitHub branch `feature/prd-design` at an explicit commit for trial
deployments. The work item header opens the prototype and interaction design
workbench. It supports designs based on a repository or the bundled template,
live preview and element selection, review comments, and approved design
handoff to a Git repository and work item.

## Deployment and data

- Use the [Community runtime guide](README.md) for server setup. For a fresh
  database, import the [full schema](../autowonder-schema.sql). For a trial
  environment based on Community 1.4.1, back up the database and apply
  the pending migrations in version order through
  [V136](../migration/V136__environment_variable_storage_type.sql) before starting the trial server.
- Set `AUTOWONDER_PUBLIC_BASE_URL` to the HTTPS trial endpoint and configure
  HTTP and WebSocket forwarding under [both preview paths](../../deploy/design-preview/nginx.example.conf).
  The platform accepts local loopback HTTP for development. The executor
  requires an HTTPS presigned object-storage URL when downloading the starter.
- Use a Qoder-compatible executor that supports managed PRD preview and the Git
  repository operations needed for handoff. The
  [executor preview relay guide](../prd-preview-relay.md) covers the connection
  and binding configuration.
- Set `AUTOWONDER_PRD_GIT_HOSTS` to allow any additional Git host where users
  will publish reviewed designs. Executors need permission for the selected
  repository. The default allows `github.com` and `gitlab.com`.
- Live previews run on the trial platform's origin. Use prototypes from
  repositories and authors you trust with access to the trial environment.

Environment variables now support per-variable `PLAIN` and `SECRET` storage.
Existing values remain `SECRET`; preserve the existing encryption master key.
Apply V136 before deploying the updated server; allow a maintenance window for
the ciphertext-column expansion. Plain values are visible to
Workspace members with environment-variable read access, including READ_ONLY
members, and included as plaintext in project backups; protect
backup access accordingly. See the [environment variable operations guide](environment-variable-operations.md).

## Rollback

If you selected a theme preset added by this trial, switch to a preset
supported by 1.4.1, such as `aliyun-orange`. Save a custom primary color if
you want to retain your current color after rollback. Then stop trial workloads
and redeploy the 1.4.1 application and configuration.
Restore a previously supported IM channel and Feishu HTTP mode before rolling back a trial environment that enabled the new IM modes. Keep the additive tables and data. See the [IM operations guide](../platform-im-notifications.md).

Before rolling back to code without storage-type support, convert every `PLAIN`
variable to `SECRET` using the current server and verify the values remain
usable. Preserve the additive columns, encrypted values, and existing master key.
