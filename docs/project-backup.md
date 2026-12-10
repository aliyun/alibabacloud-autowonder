# Project configuration backups

In the project sidebar under "Configuration → Project configuration backups", click "Back up to cloud now". Creating, viewing history, and downloading all require current-project ADMIN permission. The API only uses the workspace from the login context; another project cannot be specified via parameters. The current implementation provides manual export and download, with no automatic restore or scheduled backups.

## Release preparation

1. Manually run `docs/migration/V057__project_backup.sql` on the target database; the application does not create the table automatically. `docs/autowonder-schema.sql` for fresh databases already includes this table. Existing environments should already have the current version's other tables and migrations (including V048 executor configuration).
2. Reuse the existing OSS connection configuration. Set `oss.backup-bucket` to designate a backup bucket; when unset, `oss.artifact-bucket` and then `oss.bucket` are used in order, preferring the current environment's artifact bucket to avoid selecting an old default bucket in a different region from the base configuration. The bucket must already exist and be in the same region as `oss.endpoint` (and `oss.public-endpoint`, used for signed downloads), and the service account must have read, write, and delete permissions on that path. Deployments using the existing S3 backend can use the same backup capability; in-memory storage is rejected to avoid losing backups after a restart.
3. Backup object path: `project-backups/{workspaceId}/{backupId}.zip`. A private bucket is recommended; downloads use signed links valid for 300 seconds. History persists only object references, never signed URLs.

Configuration example (merged with the existing OSS configuration):

```yaml
oss:
  backup-bucket: your-private-backup-bucket
```

## Backup rules (format version 1)

Rules are centralized in `ProjectBackupRules`, explicitly specifying each table's columns, project scope, and soft-delete filtering; automatic database-scan exports are forbidden. When adding a configuration type, explicitly add rules, check sensitive fields and association scope, and update the format version/tests/documentation. Configuration reads use a read-only REPEATABLE READ transaction; the OSS upload happens after the database snapshot transaction ends.

| Scope | Content |
| --- | --- |
| Project and permissions | Project profile, background, owner, members, and access levels/identity tags; excludes account passwords and login tokens |
| SDLC and state machine | SDLCs, steps, routes, instructions, manifests, gates, status templates, nodes, and transition rules |
| Agents | Agents and configuration versions, repository permissions, skill bindings, memory bindings; excludes version reviewers/comments/review times |
| Squads | Squads, members, project-custom and platform-shared squad templates |
| Repositories and knowledge | Repository metadata, relationships, accumulated repository conclusions, memory bodies and source references at each scope; does not recursively export source work items or conversations |
| Skills | Installation configuration, metadata, and original OSS skill package files; a missing file or MD5 mismatch fails the entire backup |
| Executors | Agent bindings, names, client kinds, launch configuration; excludes tokens, online status, heartbeats, connection IPs |
| Project settings | AI quotas, notification preferences, system settings; excludes AI usage and notification messages |
| Integrations | External project bindings, status mappings, bot configuration; excludes sync cursors, runtime watermarks, errors, and callback secrets |
| Scheduled tasks | Instructions, schedules, and related configuration; excludes run records and last/next trigger times. A future restore should disable tasks first, then recompute schedules |

Work items, comments, executions/dispatches, conversations and messages, artifacts, review records, self-evolution proposals, audit logs, notifications, usage, integration process records, access requests, and login/MCP tokens are not exported. Soft-deleted configuration entities are not exported. Historical versions of agent configuration are configuration and are retained for tracing version references.

System settings whose `value_json` is marked as secret are exported as null, keeping `is_secret` and `credential_ref`; other integration credentials likewise keep only references, with no key-center decryption. Feishu bindings do not export the credential bundle containing callback verification credentials; after restore, re-enter App Secret, Verification Token, and Encrypt Key. When migrating environments, re-bind credentials, set bot callback secrets, and reissue executor tokens. Content users wrote themselves — free text, repository URLs, memories, and skill packages — is preserved as-is. Repository source code, avatars, and other external URL resources are not downloaded; the backup scope is project configuration and accumulated knowledge.

## Files and statuses

- `manifest.json`: format version, project ID, operator, snapshot time, per-table row counts, excluded scopes, credential-handling notes, file SHA-256s, and skill package original-object references with in-package path mappings.
- `config/{table}.json`: configuration snapshots. Original IDs and association IDs are preserved; cross-project migration requires mapping IDs, user accounts, and credential references — rows cannot be inserted directly under their original IDs.
- `packages/skill-{id}.zip`: original skill packages.
- History stores backup ID, project, operator, status, object reference, size, whole-package SHA-256, timestamps, and failure reason. `RUNNING → SUCCEEDED / FAILED`; only successful records allow download; a missing file returns an explicit error.

Backups are currently synchronous: at most 100000 rows per table and at most 64 MiB total uncompressed configuration plus skill packages; exceeding the limits fails explicitly. The page request timeout is 5 minutes, and the gateway must allow a corresponding request duration. After a request timeout, refresh history first and confirm the result before retrying. If the process crashes during a backup, the record may stay RUNNING; confirm the original instance has terminated, have operations mark it failed, then back up again. Backups have no automatic deletion policy; retention is managed by bucket lifecycle rules, and history records of expired objects are kept.

APIs: `POST /api/workspaces/current/backups` creates; `GET` on the same path queries with pagination (page/size, default 1/20, size max 100); `GET /api/workspaces/current/backups/{id}/download` obtains a temporary download link.