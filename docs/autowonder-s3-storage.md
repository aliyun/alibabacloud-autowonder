# AutoWonder S3 object storage usage and configuration

- Version: v1.0
- Date: 2026-08-09
- Scope: object storage speaking the standard S3 protocol (AWS S3 / MinIO / other S3-compatible self-hosted services).
- Positioning: S3 is a **pluggable object storage backend alongside Alibaba Cloud OSS**. Apart from configuration, S3 is a **fully independent module** that does not intrude on the existing OSS code path; the two are **mutually exclusive** — only one is enabled at a time.

---

## 1. When to use S3

| Scenario | Recommended backend |
|---|---|
| Deployment inside Alibaba Cloud's network with an existing OSS bucket | `oss` (default) |
| Private / local / non-Alibaba-Cloud environments | `s3` (against self-hosted MinIO or a cloud provider's S3) |
| Local development against the object storage path | `s3` + local MinIO |

> The Community application still defaults to OSS. The Alibaba Cloud deployment
> Skill delivers only the OSS architecture; S3 is for self-managed
> non-Alibaba-Cloud deployments, and switching requires no code changes.

---

## 2. Architecture and isolation conventions

- **Abstraction layer**: all business code depends only on the `ObjectStorage` interface (`put/get/presignGet/exists/delete`) and is unaware of the concrete backend.
- **Pluggable assembly** (`storage/ObjectStorageConfig.java`):
  - `oss.enabled=true` → assembles `AliyunOssObjectStorage`;
  - `s3.enabled=true` → assembles `S3ObjectStorage`;
  - neither enabled → falls back to `InMemoryObjectStorage` (test/placeholder only).
- **Mutual-exclusion guard**: when both `oss.enabled` and `s3.enabled` are `true`, startup throws `IllegalStateException` and fails fast.
- **Module independence**: `S3ObjectStorage` / `S3Properties` are new, independent classes; OSS-related classes have zero changes, and running OSS paths are unaffected.
- **Dual-client split** (consistent with the OSS implementation):
  - the service client uses the **internal `endpoint`** for put/get/head/delete;
  - the presigner uses the **externally reachable `public-endpoint`** to sign download URLs, ensuring clients outside the VPC can resolve the signed address.

---

## 3. Configuration reference (`s3.*`)

| Key | Description | Default |
|---|---|---|
| `s3.enabled` | Whether to enable the S3 backend (mutually exclusive with `oss.enabled`) | `false` |
| `s3.endpoint` | Internal endpoint for server-side reads/writes | none (required when enabled) |
| `s3.public-endpoint` | Externally reachable endpoint for signing download URLs; falls back to `endpoint` when blank | empty |
| `s3.region` | SigV4 region; a placeholder value suffices for MinIO | `us-east-1` |
| `s3.access-key-id` | Access Key | none (required when enabled) |
| `s3.access-key-secret` | Secret Key | none (required when enabled) |
| `s3.force-path-style` | Path-style addressing; must be `true` for MinIO/most self-hosted services | `true` |

> **Bucket names are not configured under `s3.*`.** Bucket names are backend-agnostic and uniformly reuse `oss.*`: `oss.task-pkg-bucket` (task packages), `oss.artifact-bucket` (artifacts). These `oss.*` bucket names remain in effect when S3 is enabled, consumed by `TaskPackager` (via `ObjectStorageConfig`) and the artifact services. `oss.skill-bucket` is an optional physically isolated skill bucket; when blank it falls back to `oss.artifact-bucket`.

### Startup validation (fail-fast)

When `s3.enabled=true`, `S3Properties.validate()` checks that `endpoint / region / access-key-id / access-key-secret` are all non-empty; startup fails if any is missing.

---

## 4. Configuration examples

### 4.1 Environment variables (disabled by default)

```bash
OSS_ENABLED=false
S3_ENABLED=true
S3_ENDPOINT=http://minio.internal:9000
S3_PUBLIC_ENDPOINT=https://s3.example.com
S3_REGION=us-east-1
S3_ACCESS_KEY_ID=xxxx
S3_ACCESS_KEY_SECRET=yyyy
S3_FORCE_PATH_STYLE=true
```

### 4.2 Local MinIO integration (`application-local.yml`)

```yaml
oss:
  enabled: false            # Disable OSS to avoid the mutual-exclusion conflict with s3
  task-pkg-bucket: autowonder-pkg
  artifact-bucket: autowonder-artifact
  skill-bucket: ""

s3:
  enabled: true             # endpoint/keys inherit the s3 block from application.yml or environment variables
```

> The Community base configuration sets `oss.enabled` to `true` by default. When
> enabling S3 you must write both `OSS_ENABLED=false` and `S3_ENABLED=true` into
> the runtime environment, otherwise startup fails fast because both backends
> are enabled at once.

### 4.3 Environment variable injection (recommended; no plaintext on disk)

```bash
export S3_ENDPOINT=http://minio.internal:9000
export S3_PUBLIC_ENDPOINT=https://s3.example.com
export S3_REGION=us-east-1
export S3_ACCESS_KEY_ID=xxxx
export S3_ACCESS_KEY_SECRET=yyyy
```

---

## 5. Bucket preparation

The S3 backend reuses the `oss.*` bucket configuration; the minimal set is:

- **task-package**: dispatch task package zips (server writes / executor reads).
- **artifact**: execution artifacts, user-uploaded skill zips (executor writes / server + frontend read).

On MinIO, simply **pre-create buckets with the same names** configured in `oss.task-pkg-bucket` / `oss.artifact-bucket` (e.g. `autowonder-pkg`, `autowonder-artifact`). The object key layout continues to use the tenant prefix `t/{tenantId}/...`.

---

## 6. MinIO / S3 compatibility notes

`S3ObjectStorage` includes the following adaptations for self-hosted S3 services (`storage/S3ObjectStorage.java`):

- **Path-style addressing**: `force-path-style=true`, avoiding virtual-hosted-style DNS resolution failures.
- **Checksum policy**: `RequestChecksumCalculation.WHEN_REQUIRED` + `ResponseChecksumValidation.WHEN_REQUIRED`, compatible with MinIO versions older than AWS SDK v2 2.30.0 (which switched the default from MD5 to CRC32), avoiding upload failures caused by unrecognized `x-amz-checksum`.
- **HTTP client**: uses `UrlConnectionHttpClient` (lightweight, no Netty/Apache5 transitive dependencies).
- **Dependencies**: AWS SDK for Java **v2** (`software.amazon.awssdk:s3`; version in `pom.xml` `aws-sdk-version`), with `apache5-client` and `netty-nio-client` excluded; `S3Presigner` ships with the `s3` artifact.

---

## 7. Local integration steps (MinIO)

1. Start MinIO (API `:9000`, Console `:9001`) and create buckets `autowonder-pkg`, `autowonder-artift`.
2. Configure `application-local.yml` per §4.2; endpoint/AK/SK come from environment variables.
3. Start with the `local` profile (port 7001).
4. Verify: trigger one task-packaging/artifact-upload path, confirm objects are written to MinIO, and confirm signed download URLs are accessible.

---

## 8. FAQ (Troubleshooting)

| Symptom | Cause / remedy |
|---|---|
| Startup reports `oss.enabled and s3.enabled are mutually exclusive` | Both backends enabled; check `oss.enabled` in the effective profile (especially `daily`/`local`) and ensure only one is `true`. |
| Startup reports `s3.endpoint/region/access-key-id/... is required` | `s3.enabled=true` but required fields are empty; fill in the endpoint and AK/SK. |
| Upload reports checksum / `x-amz-checksum` errors | Old MinIO version; upgrade MinIO, or confirm this module is in use (it sets `WHEN_REQUIRED`). |
| Signed download URL unreachable outside the VPC | `public-endpoint` was set to an internal address; change it to an externally reachable domain. |
| bucket not found | No bucket matching the `oss.*` bucket names was pre-created in MinIO. |

---

## 9. Security conventions

- Production AK/SK are **never stored in plaintext**; inject them uniformly via environment variables or external secret management. Real credentials must not be committed in `application-local.yml`.
- Downloads uniformly use **signed URLs + TTL**; long-lived AKs are never exposed.
- Like OSS, tenant key-prefix isolation (`t/{tenantId}/`) is enforced.