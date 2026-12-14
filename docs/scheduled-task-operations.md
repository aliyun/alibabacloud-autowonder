# 7×24 agent task operations runbook

This document covers the gradual rollout of V037 across multiple customer environments. "V037" is the codename of this rollout, matching identifiers in the code such as `V037_READY` and `V037CompatibilityMatrixTest`; the community edition's corresponding incremental migration file is `docs/migration/V041__scheduled_task.sql`. The goal is to keep regular work items available before, during, and after the database change, and to open Scheduled Task only after the entire cluster has completed the upgrade.

## The three startup switches

| Configuration item | Environment variable | Community default | Purpose |
|---|---|---:|---|
| `autowonder.scheduled-task.enabled` | `AUTOWONDER_SCHEDULED_TASK_ENABLED` | `true` | Opens the Scheduled API, callbacks, and manual Run |
| `autowonder.scheduled-task.scanner-enabled` | `AUTOWONDER_SCHEDULED_TASK_SCANNER_ENABLED` | `true` | Allows the Cron Scanner to claim due tasks; effective only when the module is available |
| `autowonder.scheduled-task.cluster-ready-attestation` | `AUTOWONDER_SCHEDULED_TASK_CLUSTER_READY` | `true` | External attestation from the release platform that the entire cluster has completed the upgrade |

All three switches default to `true` in the community edition. **Fresh installs** import the complete `docs/autowonder-schema.sql`
and are ready on first startup with no additional configuration.

When **upgrading a deployment already serving traffic**, you must first explicitly set all three switches
to `false` in `/etc/autowonder/autowonder.env`, then perform the database change and roll through the upgrade per this document;
only after confirming every node reports the new schema mode may you remove these overrides and let the default `true` take effect. Single-node deployments can perform the change directly and restart once.

All three values are copied and frozen by `ScheduledTaskCapabilityGuard` at bean construction; **hot updates are not supported**. Every switch change requires publishing configuration, rolling-restarting every service node, and verifying the new configuration version and capability result per node; changing only environment variables, configuration-center values, or some nodes is neither effective nor safe.

`CLUSTER_READY` must never be inferred automatically by a single node from its local schema. Only after the release platform confirms that every node serving business traffic reports `mode=V037_READY`, `mapper_mode=SOURCE_AWARE`, with no Legacy, Partial, or unknown nodes, may `AUTOWONDER_SCHEDULED_TASK_CLUSTER_READY=true` be set.

## Rollout steps per customer environment

Customer environments must be executed and accepted separately; backups, thresholds, or attestations from another environment must not be reused.

### 1. Backup, restore, and change thresholds

The release ticket must record the database instance, PITR/snapshot ID, recoverable point in time, backup verification result, restore drill ID/time/RTO/RPO, and DBA sign-off. The restore drill must at least verify that a compatible binary can start and read regular work items. A database rollback loses regular work item writes produced after the snapshot, so V037 failures prefer forward fixes; restore a snapshot only after the incident owner accepts the data-loss scope and completes a write-freeze/compensation plan.

Each customer must fill in and approve the following values in the release ticket; examples must not be reused and blanks are not allowed:

| Signal | Customer-approved threshold | Action on breach | Owner |
|---|---|---|---|
| Metadata lock wait | `${MAX_METADATA_LOCK_WAIT_SECONDS}` seconds | Do not execute / stop subsequent DDL; locate and terminate or wait out the blocking transaction, then reschedule | DBA |
| Oldest uncommitted transaction | `${MAX_LONG_TX_SECONDS}` seconds | Pause the change; business owner confirms commit/rollback | DBA + application owner |
| Replica lag | `${MAX_REPLICA_LAG_SECONDS}` seconds | Stop subsequent statements and wait for catch-up; on timeout enter the incident process | DBA |
| Work item write p95 | `${MAX_WORKITEM_WRITE_P95_MS}` ms | Stop subsequent statements; scale out, rate-limit, or reschedule | SRE + application owner |
| Work item 5xx/business failure rate | `${MAX_WORKITEM_ERROR_RATE_PERCENT}`% | Stop the release immediately and preserve regular work item evidence | SRE |

Rehearse `docs/migration/V041__scheduled_task.sql` on a staging/shadow database with equivalent data volume, recording each statement's duration, lock waits, disk growth, and replication lag. Before production execution, confirm MySQL 8.0, DDL/`information_schema` privileges, disk headroom, executor online status, and that all the signals above are below their thresholds.

Each release uses a unique evidence directory, and database identity is confirmed before any SQL runs. MySQL credentials live only in a dedicated option file with mode `0600`; use `--defaults-file` (not `--defaults-extra-file`) as the **first option** to `mysql`. The runner must run under a dedicated OS user or a one-shot container, start with an isolated HOME of mode `0700`, and prove no `.mylogin.cnf` exists there, preventing login-path overrides of the target; do not add client options not verified against MySQL 8.0. The following variables come from the approved release ticket and must not be guessed ad hoc:

```bash
set -euo pipefail
: "${CUSTOMER_ID:?}"
: "${RELEASE_ID:?}"
: "${EXECUTION_ATTEMPT_ID:?}"
: "${EXPECTED_DATABASE:?}"
: "${EXPECTED_DB_HOSTNAME:?}"
: "${EXPECTED_DB_PORT:?}"
: "${EXPECTED_DB_SERVER_UUID:?}"
: "${RELEASE_EVIDENCE_ROOT:?}"
: "${MYSQL_DEFAULTS_FILE:?}"

[[ "${CUSTOMER_ID}" =~ ^[A-Za-z0-9._-]+$ ]]
[[ "${RELEASE_ID}" =~ ^[A-Za-z0-9._-]+$ ]]
[[ "${EXECUTION_ATTEMPT_ID}" =~ ^[A-Za-z0-9._-]+$ ]]
test -f "${MYSQL_DEFAULTS_FILE}"
mysql_cnf_mode="$(stat -f '%Lp' "${MYSQL_DEFAULTS_FILE}" 2>/dev/null \
  || stat -c '%a' "${MYSQL_DEFAULTS_FILE}")"
test "${mysql_cnf_mode}" = "600"

umask 077
RELEASE_DIR="${RELEASE_EVIDENCE_ROOT}/${CUSTOMER_ID}-${RELEASE_ID}"
case "${V037_RESUME:-false}" in
  false) test ! -e "${RELEASE_DIR}"; install -d -m 700 "${RELEASE_DIR}" ;;
  true) test -d "${RELEASE_DIR}"; test -f "${RELEASE_DIR}/v037-ledger.tsv" ;;
  *) printf 'V037_RESUME must be true or false\n' >&2; exit 2 ;;
esac
EVIDENCE_DIR="${RELEASE_DIR}/attempt-${EXECUTION_ATTEMPT_ID}"
test ! -e "${EVIDENCE_DIR}"
install -d -m 700 "${EVIDENCE_DIR}"
RUNNER_HOME="${EVIDENCE_DIR}/isolated-home"
install -d -m 700 "${RUNNER_HOME}"
test ! -e "${RUNNER_HOME}/.mylogin.cnf"
MYSQL=(env "HOME=${RUNNER_HOME}" mysql "--defaults-file=${MYSQL_DEFAULTS_FILE}" \
  "--database=${EXPECTED_DATABASE}" --batch --raw)

mysql_client_version="$("${MYSQL[@]}" --version)"
printf '%s\n' "${mysql_client_version}" | tee "${EVIDENCE_DIR}/mysql-client-version.txt"
[[ "${mysql_client_version}" == *' Ver 8.0.'* ]]

db_identity="$("${MYSQL[@]}" --skip-column-names \
  --connect-timeout=5 \
  -e 'SELECT @@hostname, @@port, DATABASE(), @@server_uuid')"
printf '%s\n' "${db_identity}" | tee "${EVIDENCE_DIR}/database-identity.tsv"
IFS=$'\t' read -r actual_hostname actual_port actual_database actual_uuid <<<"${db_identity}"
test "${actual_hostname}" = "${EXPECTED_DB_HOSTNAME}"
test "${actual_port}" = "${EXPECTED_DB_PORT}"
test "${actual_database}" = "${EXPECTED_DATABASE}"
test "${actual_uuid}" = "${EXPECTED_DB_SERVER_UUID}"

approval="${CUSTOMER_ID}|${actual_hostname}|${actual_port}|${actual_database}|${actual_uuid}"
printf 'Type exactly to approve target: %s\n' "${approval}" >/dev/tty
IFS= read -r typed_approval </dev/tty
test "${typed_approval}" = "${approval}"
printf 'APPROVED\t%s\n' "${approval}" >> "${EVIDENCE_DIR}/database-identity.tsv"
```

If identity does not match or there is no verbatim human confirmation, the script exits non-zero; prechecks and DDL must not run. Subsequent commands reuse `MYSQL`, `RELEASE_DIR`, and `EVIDENCE_DIR` from the same controlled shell. The first execution must use `V037_RESUME=false`; a resume uses the same customer/release, a new unique attempt ID, and `V037_RESUME=true`, re-verifying identity and the collision gate while continuing the release-level append-only ledger — old evidence must not be overwritten.

The release platform should run the following credential-free contract check whenever a runner image is upgraded; at the time of this manual's revision it was verified with `mysql:8.0` (client 8.0.46) that this option form succeeds:

```bash
docker run --rm mysql:8.0 \
  mysql --defaults-file=/dev/null --version \
| tee "${EVIDENCE_DIR}/mysql8-option-contract.txt"
grep -F ' Ver 8.0.' "${EVIDENCE_DIR}/mysql8-option-contract.txt"
```

### 2. Normalized idempotency-key collision precheck

Permanent compatibility constraint: in all versions and all schema/mapper modes, new `WORKITEM` writes must always use the historical numeric format `workitemId:stepId:attempt`; only non-work-item sources such as `SCHEDULED_TASK_RUN` use source-namespaced keys. The application's dual read of raw and `WORKITEM:<raw>` only tolerates prefixed legacy rows once produced or imported in error; it does not authorize new nodes to write prefixed work item keys. This constraint guarantees that compatible binaries coexisting with old nodes, or rolling back, still contend for the same pre-V037 unique key.

Before V037, the following two rows could coexist under the old unique key due to historical bad data or imports, but V037 normalizes them to the same value: the raw numeric key `1:2:3` and the namespaced key `WORKITEM:1:2:3` in the same tenant. The COUNT gate must run before DDL and its result archived; only the exact integer `0` allows proceeding. On collision the script additionally saves details and exits non-zero; the data owner determines the correct record, audits the deduplication, and then redoes all prechecks under a new release ID.

```bash
collision_count="$("${MYSQL[@]}" --skip-column-names --connect-timeout=5 <<'SQL'
SELECT COUNT(*)
FROM dispatch AS raw_key
JOIN dispatch AS namespaced
  ON namespaced.tenant_id = raw_key.tenant_id
 AND namespaced.idempotency_key = CONCAT('WORKITEM:', raw_key.idempotency_key)
WHERE raw_key.idempotency_key REGEXP '^[0-9]+:[0-9]+:[0-9]+$';
SQL
)"
printf 'normalized_collision_count\t%s\n' "${collision_count}" \
  | tee "${EVIDENCE_DIR}/normalized-collision-count.tsv"
[[ "${collision_count}" =~ ^[0-9]+$ ]]
if (( collision_count != 0 )); then
  "${MYSQL[@]}" --column-names --connect-timeout=5 <<'SQL' \
    | tee "${EVIDENCE_DIR}/normalized-collision-detail.tsv"
SELECT raw_key.tenant_id,
       raw_key.id AS raw_dispatch_id,
       raw_key.idempotency_key AS raw_idempotency_key,
       namespaced.id AS namespaced_dispatch_id,
       namespaced.idempotency_key AS namespaced_idempotency_key
FROM dispatch AS raw_key
JOIN dispatch AS namespaced
  ON namespaced.tenant_id = raw_key.tenant_id
 AND namespaced.idempotency_key = CONCAT('WORKITEM:', raw_key.idempotency_key)
WHERE raw_key.idempotency_key REGEXP '^[0-9]+:[0-9]+:[0-9]+$'
ORDER BY raw_key.tenant_id, raw_key.id;
SQL
  exit 10
fi
test "${collision_count}" = "0"
```

### 3. Deploy the compatible binary first, all three switches off

On the pre-V037 schema, set the three environment variables to `false`, publish configuration, and rolling-restart every node. Verify all nodes run the same target image/commit and configuration revision and report `LEGACY/LEGACY`; then smoke-test regular work item creation, dispatch, ACK/Result, comments, attachments, and the dashboard. The Scheduled UI should hide its entry points or show upgrading, the capability API returns `available=false`, and no Scheduled data may be produced.

### 4. Execute V037 statement by statement with the verification manifest

V037 contains multiple DDLs; MySQL commits them one by one — the whole file is **not one transaction**. The two `CREATE TABLE`s carry `IF NOT EXISTS`, but the following `ALTER TABLE`s are unconditional; blindly rerunning the whole file after a partial failure hits duplicate column/index errors and can even mask physical-definition inconsistencies.

Handing the entire migration to `mysql` is forbidden, as is guessing SQL statement boundaries with `;`, regexes, or generic text tools. Semicolons can appear inside generated-column expressions, strings, or comments. The approved artifact for the current V037 must match exactly:

- Whole-file SHA-256: `e2e4180cdcc1bb6c1099b2f21d0ab559d66754490e9f6d9f33542ba1a5e652a8`
- Approved manifest (line numbers inclusive; shards include the trailing newline):

| ID | Lines | SQL | Shard SHA-256 |
|---|---:|---|---|
| `01` | 1–29 | `CREATE TABLE scheduled_task` | `f8f1d513982a065e1b2e2ecd54be8d842c250d5dcd20683756e2bbbb4cc23d29` |
| `02` | 31–68 | `CREATE TABLE scheduled_task_run` | `c27f1180d6d08408b30ec022eebc34cb63358d067bd26a78d14d299cc5997705` |
| `03` | 70–81 | `ALTER TABLE dispatch` | `6929e12184bec98aace885db01e899c24a75a7f752b970baa24f1377a08ccc89` |
| `04` | 83–85 | `ALTER TABLE artifact` | `c07af9466200c4a74d557d3799176733f6128557f5af1d6943740848d60d1906` |
| `05` | 87–89 | `ALTER TABLE workitem_comment` | `593ea06d7093ed93ac8ccf4882b128c7a7c7f07d6515087d6852a252dfd8f444` |
| `06` | 91–93 | `ALTER TABLE workitem_comment_mention` | `7a4cd8e01fb16a826772755092cdfa68aa4dce2ef0d5b8384f3b409fdff33ee0` |
| `07` | 95–97 | `ALTER TABLE workitem_comment_delivery` | `eb47d0456415e26c566dcd7fa76d2a0fbebbb2b7182715db5860e39b37902fe9` |
| `08` | 99–102 | `ALTER TABLE workitem` | `358edadf636d4ba6dd377718257cd18038de28b74d7c0206cf330e62e90a19c4` |

If the whole file or any shard hash differs, stop the release and re-review the manifest; never accept a new version automatically. The release platform's approved V037 runner must implement the following mechanics:

1. Verify the whole-file hash, then extract one shard into a `0600` temporary file using the **approved line ranges** above and verify the shard hash; never split dynamically on semicolons.
2. **Before** reading the shared ledger / choosing an ID, acquire the V037 lease through the release platform or a distributed coordination service. The lease carries a unique owner, attempt, and monotonic fencing token; the TTL must exceed the customer-approved maximum single-DDL + reconciliation time, and the runner heartbeats continuously. Execution is forbidden when acquire/renew fails. The lease service must implement an `ACTIVE → LOST/QUARANTINED` state machine: on TTL expiry, lost heartbeat, or uncertain release outcome it may only enter quarantine — **automatic owner/token reassignment on TTL expiry is strictly forbidden**.
3. Read the ledger while holding the lease; the ID must be the first non-`SUCCESS` entry in manifest order; one invocation allows only one ID. `RELEASE_DIR`/ledger must live in durable evidence storage visible across runners; a single-machine file lock or local directory must not be called cross-host mutual exclusion.
4. Execute the customer-approved threshold gate, whose own path and SHA-256 are fixed in the release ticket. The gate checks metadata locks, long transactions, replica lag, and work item p95/error rate before and after the statement; any breach returns non-zero, and the runner records `BLOCKED` and stops.
5. Write `STARTED`, UTC time, owner, and fencing token to the append-only ledger, then execute only that temporary SQL file. On non-zero MySQL exit, record `FAILED`, archive stderr, and stop immediately; do not continue to the next ID.
6. MySQL success records only `APPLIED_UNRECONCILED`. Then run the approved reconciliation gate, comparing this ID's `information_schema` physical definition against the exact V037 contract; append `SUCCESS` only when both the gate and the post-statement threshold gate succeed. The lease must be held until the final ledger append completes, then released with the same owner/token conditions.

The core shape of a safe runner follows; `${V037_THRESHOLD_GATE}` and `${V037_RECONCILE_GATE}` must be platform-approved, SHA-256-verified **absolute executable files**; `eval` or assembling shell from the release ticket is forbidden:

```bash
set -euo pipefail
: "${NEXT_STATEMENT_ID:?set one of 01..08}"
: "${V037_THRESHOLD_GATE:?}"
: "${V037_RECONCILE_GATE:?}"
: "${EXPECTED_THRESHOLD_GATE_SHA256:?}"
: "${EXPECTED_RECONCILE_GATE_SHA256:?}"
: "${V037_LEASE_ACQUIRE:?}"
: "${V037_LEASE_RENEW:?}"
: "${V037_LEASE_RELEASE:?}"
: "${V037_LEDGER_APPEND:?}"
: "${EXPECTED_LEASE_ACQUIRE_SHA256:?}"
: "${EXPECTED_LEASE_RENEW_SHA256:?}"
: "${EXPECTED_LEASE_RELEASE_SHA256:?}"
: "${EXPECTED_LEDGER_APPEND_SHA256:?}"
: "${LEASE_TTL_SECONDS:?}"
: "${LEASE_HEARTBEAT_SECONDS:?}"
: "${MAX_V037_CRITICAL_SECTION_SECONDS:?}"
SOURCE_MIGRATION=docs/migration/V041__scheduled_task.sql
MIGRATION="${RELEASE_DIR}/V037__scheduled_task.approved.sql"
LEDGER="${RELEASE_DIR}/v037-ledger.tsv"
LEASE_OWNER_ID="${CUSTOMER_ID}-${RELEASE_ID}-${EXECUTION_ATTEMPT_ID}"
LEASE_KEY="autowonder:v037:${EXPECTED_DB_SERVER_UUID}:${EXPECTED_DATABASE}"

sha256_file() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{print $1}'
  else
    shasum -a 256 "$1" | awk '{print $1}'
  fi
}

[[ "${V037_THRESHOLD_GATE}" = /* && -x "${V037_THRESHOLD_GATE}" ]]
[[ "${V037_RECONCILE_GATE}" = /* && -x "${V037_RECONCILE_GATE}" ]]
[[ "${V037_LEASE_ACQUIRE}" = /* && -x "${V037_LEASE_ACQUIRE}" ]]
[[ "${V037_LEASE_RENEW}" = /* && -x "${V037_LEASE_RENEW}" ]]
[[ "${V037_LEASE_RELEASE}" = /* && -x "${V037_LEASE_RELEASE}" ]]
[[ "${V037_LEDGER_APPEND}" = /* && -x "${V037_LEDGER_APPEND}" ]]
test "$(sha256_file "${V037_THRESHOLD_GATE}")" = "${EXPECTED_THRESHOLD_GATE_SHA256}"
test "$(sha256_file "${V037_RECONCILE_GATE}")" = "${EXPECTED_RECONCILE_GATE_SHA256}"
test "$(sha256_file "${V037_LEASE_ACQUIRE}")" = "${EXPECTED_LEASE_ACQUIRE_SHA256}"
test "$(sha256_file "${V037_LEASE_RENEW}")" = "${EXPECTED_LEASE_RENEW_SHA256}"
test "$(sha256_file "${V037_LEASE_RELEASE}")" = "${EXPECTED_LEASE_RELEASE_SHA256}"
test "$(sha256_file "${V037_LEDGER_APPEND}")" = "${EXPECTED_LEDGER_APPEND_SHA256}"
[[ "${LEASE_OWNER_ID}" =~ ^[A-Za-z0-9._-]+$ ]]
[[ "${LEASE_TTL_SECONDS}" =~ ^[0-9]+$ ]]
[[ "${LEASE_HEARTBEAT_SECONDS}" =~ ^[0-9]+$ ]]
[[ "${MAX_V037_CRITICAL_SECTION_SECONDS}" =~ ^[0-9]+$ ]]
(( LEASE_TTL_SECONDS > MAX_V037_CRITICAL_SECTION_SECONDS ))
(( LEASE_HEARTBEAT_SECONDS > 0 ))
(( LEASE_HEARTBEAT_SECONDS * 3 < LEASE_TTL_SECONDS ))
if test ! -e "${MIGRATION}"; then
  install -m 400 "${SOURCE_MIGRATION}" "${MIGRATION}"
fi
test "$(sha256_file "${MIGRATION}")" \
  = "e2e4180cdcc1bb6c1099b2f21d0ab559d66754490e9f6d9f33542ba1a5e652a8"
manifest_row="$(awk -v id="${NEXT_STATEMENT_ID}" '$1 == id { print; found=1 }
  END { if (!found) exit 1 }' <<'MANIFEST'
01 1 29 f8f1d513982a065e1b2e2ecd54be8d842c250d5dcd20683756e2bbbb4cc23d29
02 31 68 c27f1180d6d08408b30ec022eebc34cb63358d067bd26a78d14d299cc5997705
03 70 81 6929e12184bec98aace885db01e899c24a75a7f752b970baa24f1377a08ccc89
04 83 85 c07af9466200c4a74d557d3799176733f6128557f5af1d6943740848d60d1906
05 87 89 593ea06d7093ed93ac8ccf4882b128c7a7c7f07d6515087d6852a252dfd8f444
06 91 93 7a4cd8e01fb16a826772755092cdfa68aa4dce2ef0d5b8384f3b409fdff33ee0
07 95 97 eb47d0456415e26c566dcd7fa76d2a0fbebbb2b7182715db5860e39b37902fe9
08 99 102 358edadf636d4ba6dd377718257cd18038de28b74d7c0206cf330e62e90a19c4
MANIFEST
)"
read -r statement_id first_line last_line expected_sha <<<"${manifest_row}"

# Commands below call a distributed lease API and must compare owner+fencing token.
# Acquire MUST fail while the key is LOST/QUARANTINED; TTL expiry is not takeover.
fencing_token="$("${V037_LEASE_ACQUIRE}" --key "${LEASE_KEY}" \
  --owner "${LEASE_OWNER_ID}" --ttl "${LEASE_TTL_SECONDS}")"
[[ "${fencing_token}" =~ ^[A-Za-z0-9._:-]+$ ]]
printf '%s\t%s\t%s\n' "${LEASE_OWNER_ID}" "${fencing_token}" "${LEASE_KEY}" \
  > "${EVIDENCE_DIR}/lease-acquired.tsv"
lease_lost="${EVIDENCE_DIR}/lease-lost"
runner_pid="$$"
(
  while sleep "${LEASE_HEARTBEAT_SECONDS}"; do
    if ! "${V037_LEASE_RENEW}" --key "${LEASE_KEY}" \
      --owner "${LEASE_OWNER_ID}" --fencing-token "${fencing_token}" \
      --ttl "${LEASE_TTL_SECONDS}"; then
      : > "${lease_lost}"
      # TERM may be deferred while mysql is the foreground process. It prevents
      # later shell statements but does not prove that an in-flight DDL stopped.
      kill -TERM "${runner_pid}"
      exit 1
    fi
  done
) &
lease_renewer_pid="$!"
lease_released=false
cleanup_lease() {
  kill "${lease_renewer_pid}" 2>/dev/null || true
  wait "${lease_renewer_pid}" 2>/dev/null || true
  if test "${lease_released}" = false; then
    if ! "${V037_LEASE_RELEASE}" --key "${LEASE_KEY}" \
      --owner "${LEASE_OWNER_ID}" --fencing-token "${fencing_token}"; then
      : > "${EVIDENCE_DIR}/lease-release-failed"
      return 1
    fi
    lease_released=true
  fi
}
trap cleanup_lease EXIT
trap 'exit 32' HUP INT TERM

# Lease is held before the first shared-ledger read below.
"${V037_LEDGER_APPEND}" --initialize --ledger "${LEDGER}" --key "${LEASE_KEY}" \
  --owner "${LEASE_OWNER_ID}" --fencing-token "${fencing_token}"
test -f "${LEDGER}"
append_ledger() {
  local status="$1"
  "${V037_LEDGER_APPEND}" --ledger "${LEDGER}" --key "${LEASE_KEY}" \
    --owner "${LEASE_OWNER_ID}" --fencing-token "${fencing_token}" \
    --statement "${statement_id}" --status "${status}" --utc "$(date -u +%FT%TZ)"
}
first_non_success="$(for id in 01 02 03 04 05 06 07 08; do
  last="$(awk -F '\t' -v id="${id}" '$1 == id { status=$2 }
    END { print status }' "${LEDGER}")"
  if test "${last}" != SUCCESS; then printf '%s\n' "${id}"; break; fi
done)"
test "${statement_id}" = "${first_non_success}"
last_status="$(awk -F '\t' -v id="${statement_id}" '$1 == id { status=$2 }
  END { print status }' "${LEDGER}")"
case "${last_status}" in
  ""|SAFE_TO_RETRY) ;;
  *) printf 'statement %s requires reconciliation; last status=%s\n' \
       "${statement_id}" "${last_status}" >&2; exit 18 ;;
esac

statement_file="$(mktemp "${EVIDENCE_DIR}/statement-${statement_id}.sql.XXXXXX")"
chmod 600 "${statement_file}"
sed -n "${first_line},${last_line}p" "${MIGRATION}" > "${statement_file}"
test "$(sha256_file "${statement_file}")" = "${expected_sha}"

if ! "${V037_THRESHOLD_GATE}" --customer "${CUSTOMER_ID}" \
  --release "${RELEASE_ID}" --statement "${statement_id}" --phase before \
  | tee "${EVIDENCE_DIR}/${statement_id}-threshold-before.log"; then
  append_ledger BLOCKED
  exit 19
fi
test ! -e "${lease_lost}"
append_ledger STARTED
if ! "${MYSQL[@]}" --connect-timeout=5 < "${statement_file}" \
  2> >(tee "${EVIDENCE_DIR}/${statement_id}-mysql.stderr" >&2); then
  append_ledger FAILED
  exit 20
fi
test ! -e "${lease_lost}"
append_ledger APPLIED_UNRECONCILED
"${V037_RECONCILE_GATE}" --customer "${CUSTOMER_ID}" \
  --release "${RELEASE_ID}" --statement "${statement_id}" \
  --evidence "${EVIDENCE_DIR}"
if ! "${V037_THRESHOLD_GATE}" --customer "${CUSTOMER_ID}" \
  --release "${RELEASE_ID}" --statement "${statement_id}" --phase after \
  | tee "${EVIDENCE_DIR}/${statement_id}-threshold-after.log"; then
  append_ledger BLOCKED_AFTER_APPLY
  exit 21
fi
test ! -e "${lease_lost}"
append_ledger SUCCESS
rm -f -- "${statement_file}"
cleanup_lease
trap - EXIT HUP INT TERM
```

Run only one ID at a time, e.g. `NEXT_STATEMENT_ID=03`, and start the next only after human review of the ledger and evidence. Production runners must also clean up temporary SQL via trap; the example above keeps failed shards for incident forensics.

Lease/ledger commands must have built-in customer-approved total connect/request timeouts; any unavailable acquire, renew, release, or append is treated as failure. `V037_LEASE_ACQUIRE/RENEW/RELEASE` and the server must implement quarantine semantics: after lost heartbeat, TTL expiry, or uncertain release, the key stays `LOST/QUARANTINED` and ordinary acquire always fails; release cannot clear quarantine either. Do not rely on local `kill`, traps, or fencing tokens to kill a MySQL DDL — the shell may defer TERM handling until the foreground `mysql` process returns, and an old runner/database statement may keep executing after the lease is lost. Heartbeat/trap only guarantee that once the runner regains control it starts no further statements; they **do not prove an in-flight DDL has stopped**.

Automatic takeover after quarantine is forbidden. The DBA must prove with `SHOW FULL PROCESSLIST`, `performance_schema.events_statements_current`, `performance_schema.metadata_locks` (plus the customer platform's session/audit records) that the old connection and that DDL no longer exist or were explicitly terminated by the DBA, archiving connection IDs, SQL digests, metadata-lock state, and collection times; simultaneously reconcile the ledger, shard checksums, `information_schema` physical structure, and current thresholds. If any connection/DDL state is unknown, stay quarantined and escalate the incident. Only after that evidence closes may two different people (DBA and SRE/release owner) approve one fenced force-clear/reissue carrying the original owner, attempt, last token, and evidence hashes; the lease service atomically records the approval and a higher token before lifting quarantine. After the new runner obtains the new token it must reconcile again within the lease; force-clear must not be used to infer the old DDL never took effect. Release-platform helpers/APIs must enforce these states and dual approval, not merely write them as runbook conventions.

On release failure, keep the `lease-release-failed` evidence and quarantine immediately; the next attempt must not start even if the TTL has passed. `V037_LEDGER_APPEND` must be implemented by the release platform as an atomic append with fixed output `statement_id<TAB>status<TAB>utc<TAB>owner<TAB>fencing_token`, validating on every write with the lease service that owner and fencing token are still current; merely recording the token to a local file is not fencing. Every non-`SUCCESS` status must be recovered, including `STARTED` (process interrupted, database outcome unknown), `FAILED`, `BLOCKED`, `APPLIED_UNRECONCILED`, `BLOCKED_AFTER_APPLY`, and unknown statuses. Ordinary recovery applies only when the lease was released normally; for LOST/QUARANTINED, first complete the previous paragraph's database-activity proof, schema/ledger/threshold reconciliation, and dual-person force-clear/reissue. Lease expiry itself never authorizes a rerun.

Recovery conclusions may only be: physical contract complete and thresholds pass → append `SUCCESS`; confirmed entirely unapplied and thresholds pass → append `SAFE_TO_RETRY`; thresholds fail or evidence insufficient → keep/append `BLOCKED`; unexpected/mixed definitions → execute reviewed targeted repair SQL, and only after re-verification may `SUCCESS` follow. `STARTED` and `BLOCKED_AFTER_APPLY` in particular must not be inferred as "not executed" from failure. Then continue from the **first non-SUCCESS** ID in the ledger; never blindly rerun the whole file or already-successful statements.

On any statement or threshold failure, keep the three switches off, notify DBA, SRE, and application owner, and preserve errors, `SHOW ENGINE INNODB STATUS`, long transactions, metadata locks, replication and lag evidence; do not drop already-successful additive objects.

The DBA must use `information_schema.tables`, `information_schema.columns`, and `information_schema.statistics` to check actual tables, column types/nullable/default, generated-column expressions, index uniqueness, and column order item by item against the migration file:

```sql
SELECT table_name, engine
FROM information_schema.tables
WHERE table_schema = DATABASE()
  AND table_name IN ('scheduled_task', 'scheduled_task_run');

SELECT table_name, column_name, column_type, is_nullable,
       column_default, extra, generation_expression
FROM information_schema.columns
WHERE table_schema = DATABASE()
  AND table_name IN ('scheduled_task', 'scheduled_task_run', 'dispatch', 'artifact',
                     'workitem_comment', 'workitem_comment_mention',
                     'workitem_comment_delivery', 'workitem')
ORDER BY table_name, ordinal_position;

SELECT table_name, index_name, non_unique, seq_in_index, column_name
FROM information_schema.statistics
WHERE table_schema = DATABASE()
  AND table_name IN ('scheduled_task', 'scheduled_task_run', 'dispatch', 'artifact',
                     'workitem_comment', 'workitem_comment_mention',
                     'workitem_comment_delivery', 'workitem')
ORDER BY table_name, index_name, seq_in_index;
```

Once physical state matches the ledger, fix the failure cause and continue from **the exact statement that failed**; if the failed statement already has some expected objects or different definitions, the DBA first generates and reviews catch-up SQL targeting the current state — the `ALTER` must not simply be rerun. When consistency cannot be proven, escalate as an incident; nodes stay in compatible mode and Scheduled must not be enabled.

### 5. Restart all nodes after DDL

Schema capability, MyBatis `databaseId`, and the three switches are all frozen at startup. Running Legacy nodes do not switch automatically when DDL completes. Rolling-restart every node with the three switches still false; during the rollout only regular work items are processed. Every node must re-select `autowonder-source-aware`.

### 6. Produce an auditable cluster attestation

Export the inventory of **all serving nodes** and the expected replica count from the orchestration/release platform; do not repeatedly sample through the load-balancer address, because sampling cannot prove every node. The inventory must include at least customer, node/pod UID, direct address, image digest/commit, configuration revision, startup time, and readiness.

Call the capability API on every direct node in the inventory. Tokens go in environment variables or controlled secret injection, never into release files; a successful full `Result` envelope example:

```json
{
  "success": true,
  "code": "0",
  "message": "",
  "data": {
    "available": false,
    "mode": "V037_READY",
    "clusterReady": false,
    "reason": "FEATURE_DISABLED"
  },
  "traceId": "...",
  "request_id": "..."
}
```

The orchestration platform generates `serving-nodes.tsv`, each line `node_uid<TAB>direct_node_url<TAB>startup_log_file`; log files must come from the current startup of the same UID. Each collection uses a release-unique attempt ID. curl's auth header is written to a temporary `0600` config and never appears in process arguments; connect timeout 5 seconds, total per-node request time 15 seconds; a timeout fails and is not retried against other nodes. The following gate accesses each node directly rather than the LB and proves both `V037_READY` and `SOURCE_AWARE`:

```bash
set -euo pipefail
sha256_file() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{print $1}'
  else
    shasum -a 256 "$1" | awk '{print $1}'
  fi
}
: "${EXPECTED_READY_REPLICAS:?missing expected replica count}"
: "${ATTESTATION_ATTEMPT_ID:?missing unique attempt id}"
: "${SERVING_NODES_SNAPSHOT:?missing orchestrator snapshot}"
: "${EXPECTED_SERVING_SNAPSHOT_SHA256:?missing approved snapshot checksum}"
: "${ALLOWED_INTERNAL_DNS_SUFFIX:?missing internal DNS suffix}"
: "${APPROVED_DIRECT_PORT:?missing direct port}"
: "${APPROVED_CAPABILITY_PATH:?missing capability path}"
[[ "${ATTESTATION_ATTEMPT_ID}" =~ ^[A-Za-z0-9._-]+$ ]]
[[ "${ALLOWED_INTERNAL_DNS_SUFFIX}" =~ ^[a-z0-9.-]+$ ]]
[[ "${EXPECTED_READY_REPLICAS}" =~ ^[0-9]+$ ]]
(( EXPECTED_READY_REPLICAS > 0 ))
[[ "${APPROVED_DIRECT_PORT}" =~ ^[0-9]+$ ]]
(( APPROVED_DIRECT_PORT >= 1 && APPROVED_DIRECT_PORT <= 65535 ))
[[ "${EXPECTED_SERVING_SNAPSHOT_SHA256}" =~ ^[0-9a-f]{64}$ ]]
test "${APPROVED_CAPABILITY_PATH}" = "/api/capabilities/scheduled-task"
CAPABILITY_EXPECTATION="${CAPABILITY_EXPECTATION:-pre_activation}"
case "${CAPABILITY_EXPECTATION}" in
  pre_activation)
    expected_available=false; expected_cluster_ready=false
    expected_reason_json='"FEATURE_DISABLED"' ;;
  activated)
    expected_available=true; expected_cluster_ready=true
    expected_reason_json=null ;;
  *) printf 'invalid CAPABILITY_EXPECTATION\n' >&2; exit 30 ;;
esac
ATTESTATION_DIR="${RELEASE_DIR}/attestation-${ATTESTATION_ATTEMPT_ID}"
test ! -e "${ATTESTATION_DIR}"
install -d -m 700 "${ATTESTATION_DIR}"
snapshot_file="${ATTESTATION_DIR}/serving-nodes.tsv"
test "$(sha256_file "${SERVING_NODES_SNAPSHOT}")" = "${EXPECTED_SERVING_SNAPSHOT_SHA256}"
install -m 400 "${SERVING_NODES_SNAPSHOT}" "${snapshot_file}"
test "$(sha256_file "${snapshot_file}")" = "${EXPECTED_SERVING_SNAPSHOT_SHA256}"
awk -F '\t' 'NF != 3 || $1 == "" || $2 == "" || $3 == "" { exit 1 }' "${snapshot_file}"
test -z "$(cut -f1 "${snapshot_file}" | LC_ALL=C sort | uniq -d)"
test -z "$(cut -f2 "${snapshot_file}" | LC_ALL=C sort | uniq -d)"
serving_count="$(awk -F '\t' 'NF == 3 { count++ } END { print count + 0 }' "${snapshot_file}")"
test "${serving_count}" -eq "${EXPECTED_READY_REPLICAS}"

# Validate the immutable inventory before putting the bearer secret in memory/file.
while IFS=$'\t' read -r node_uid direct_node_url startup_log_file; do
  [[ "${node_uid}" =~ ^[A-Za-z0-9._-]+$ ]]
  test -f "${startup_log_file}"
  [[ "${direct_node_url}" =~ ^https://[^/@?#]+:[0-9]+$ ]]
  authority="${direct_node_url#https://}"
  direct_host="${authority%:*}"
  direct_port="${authority##*:}"
  [[ "${direct_host}" =~ ^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$ ]]
  [[ "${direct_host}" == "${ALLOWED_INTERNAL_DNS_SUFFIX}" \
     || "${direct_host}" == *."${ALLOWED_INTERNAL_DNS_SUFFIX}" ]]
  test "${direct_port}" = "${APPROVED_DIRECT_PORT}"
done < "${snapshot_file}"
test "$(sha256_file "${snapshot_file}")" = "${EXPECTED_SERVING_SNAPSHOT_SHA256}"

: "${AUTOWONDER_OPS_TOKEN:?missing ops token}"
[[ "${AUTOWONDER_OPS_TOKEN}" != *$'\n'* && "${AUTOWONDER_OPS_TOKEN}" != *$'\r'* ]]
[[ "${AUTOWONDER_OPS_TOKEN}" != *'"'* && "${AUTOWONDER_OPS_TOKEN}" != *'\\'* ]]
curl_config="$(mktemp "${TMPDIR:-/tmp}/autowonder-curl-auth.XXXXXX")"
printf 'header = "Authorization: Bearer %s"\nconnect-timeout = 5\nmax-time = 15\nretry = 0\n' \
  "${AUTOWONDER_OPS_TOKEN}" > "${curl_config}"
chmod 600 "${curl_config}"
cleanup_curl_config() { rm -f -- "${curl_config}"; }
trap cleanup_curl_config EXIT
trap 'exit 130' HUP INT TERM

validated_count=0
while IFS=$'\t' read -r node_uid direct_node_url startup_log_file; do
  curl --config "${curl_config}" --fail --silent --show-error \
    --url "${direct_node_url}${APPROVED_CAPABILITY_PATH}" \
    --output "${ATTESTATION_DIR}/${node_uid}-capability.json"
  jq -e --argjson available "${expected_available}" \
        --argjson cluster_ready "${expected_cluster_ready}" \
        --argjson reason "${expected_reason_json}" \
         '.success == true and .code == "0"
          and .data.available == $available
          and .data.mode == "V037_READY"
          and .data.clusterReady == $cluster_ready
          and .data.reason == $reason' \
    "${ATTESTATION_DIR}/${node_uid}-capability.json" >/dev/null
  grep -F 'mode=V037_READY, mapper_mode=SOURCE_AWARE, scheduled_available=true' \
    "${startup_log_file}" > "${ATTESTATION_DIR}/${node_uid}-startup-capability.log"
  validated_count=$((validated_count + 1))
done < "${snapshot_file}"

test "${validated_count}" -eq "${serving_count}"
test "${validated_count}" -eq "${EXPECTED_READY_REPLICAS}"
test "$(sha256_file "${snapshot_file}")" = "${EXPECTED_SERVING_SNAPSHOT_SHA256}"
rm -f -- "${curl_config}"
trap - EXIT HUP INT TERM
```

The snapshot must be exported once by the orchestration platform with an approved SHA-256; the script re-verifies the same archived copy both before loading the secret and after requests finish. `node_uid` and direct URLs must each be globally unique. Direct URLs allow only `https://internal-DNS-suffix:approved-port` — no userinfo, path, query, or fragment; the script appends only the fixed approved path `/api/capabilities/scheduled-task`. Node-level metrics `autowonder_schema_mode{mode=V037_READY,mapper_mode=SOURCE_AWARE}=1` for the same UID may replace startup logs, but raw scrape results must be archived. Confirm there are no extra, unknown, or not-ready nodes; save the inventory, responses, logs/metrics, image and configuration revisions as release artifacts, then have the release platform issue the attestation.

Freeze scaling and node replacement from the start of collection until Scheduled activation completes. If scaling/replacement is unavoidable, new nodes must use the same verified image and configuration, pass the per-node checks above, and regenerate evidence for the entire cluster; any node with unknown state stops the activation process immediately. The release platform should configure this rule as a deployment admission policy rather than rely on human memory.

### 7. Open the module atomically through the cluster barrier, Scanner stays off

Before the rolling restart, have the gateway/Service Mesh freeze the **independently routable** Scheduled write entry points and UI in one atomic configuration revision: the `/scheduled-tasks*` pages and Scheduled Task create/update/enable/run-now HTTP routes; whether read routes are frozen is decided by the customer's maintenance-page policy. Do not claim gateway filtering by source is possible on the shared Daemon, generic MCP tools, or executor WebSocket channels: those channels and dispatch credentials are resolved server-side by persisted source and stay open for regular work items. First activation issues no Scheduled dispatch credential before the first Run and produces no Scheduled callback; the barrier guarantees this by forbidding create/Run, not by inventing publication or revocation of Scheduled-specific MCP tools.

After the write-entry/change freeze is in effect and **immediately before** changing enabled/attestation, run and archive the database-level zero-data gate. The following query covers Scheduled Task, Run, Dispatch, Artifact, comments, Mention, Guidance/Delivery, plus a defensive check of `workitem.origin_type`; every row must be the canonical integer `0`, and the shell total must also be strictly `0`:

```bash
set -euo pipefail
scheduled_zero_gate() {
  local zero_gate_file="$1"
  test ! -e "${zero_gate_file}"
  "${MYSQL[@]}" --skip-column-names --connect-timeout=5 <<'SQL' \
    | tee "${zero_gate_file}"
SELECT 'scheduled_task', COUNT(*) FROM scheduled_task
UNION ALL SELECT 'scheduled_task_run', COUNT(*) FROM scheduled_task_run
UNION ALL SELECT 'dispatch', COUNT(*) FROM dispatch WHERE source_type = 'SCHEDULED_TASK_RUN'
UNION ALL SELECT 'artifact', COUNT(*) FROM artifact WHERE source_type IN ('SCHEDULED_TASK','SCHEDULED_TASK_RUN')
UNION ALL SELECT 'workitem_comment', COUNT(*) FROM workitem_comment WHERE source_type = 'SCHEDULED_TASK_RUN'
UNION ALL SELECT 'workitem_comment_mention', COUNT(*) FROM workitem_comment_mention WHERE source_type = 'SCHEDULED_TASK_RUN'
UNION ALL SELECT 'workitem_comment_delivery', COUNT(*) FROM workitem_comment_delivery WHERE source_type = 'SCHEDULED_TASK_RUN'
UNION ALL SELECT 'workitem_origin', COUNT(*) FROM workitem WHERE origin_type = 'SCHEDULED_TASK_RUN';
SQL
  awk -F '\t' 'NF != 2 || $1 == "" || $2 !~ /^[0-9]+$/ { exit 2 }
    { total += $2 } END { if (NR != 8 || total != 0) exit 3 }' \
    "${zero_gate_file}"
}
scheduled_zero_gate \
  "${EVIDENCE_DIR}/scheduled-zero-gate-before-activation.tsv"
```

If any count is non-zero, mixed-node activation is forbidden, as is the "no-data fast rollback": keep the three switches off and write entry points frozen, first ensure **all** serving nodes are source-aware-compatible, then reconcile per the existing-data recovery/drain plan. Data must not be deleted to pass the gate.

Keep the routing barrier, set `AUTOWONDER_SCHEDULED_TASK_CLUSTER_READY=true`, `AUTOWONDER_SCHEDULED_TASK_ENABLED=true`, `AUTOWONDER_SCHEDULED_TASK_SCANNER_ENABLED=false`, publish configuration, and rolling-restart **every** node. Verify configuration revision per direct node; rerun the same gate from the previous section against the full serving UID inventory with a new unique `ATTESTATION_ATTEMPT_ID` and `CAPABILITY_EXPECTATION=activated`. It asserts per node `available=true, mode=V037_READY, clusterReady=true, reason=null`. Every node must return:

```json
{"success":true,"code":"0","message":"","data":{"available":true,"mode":"V037_READY","clusterReady":true,"reason":null},"traceId":"...","request_id":"..."}
```

Only after `verified UID count == serving UID count == expected ready replicas` may lifting the barrier be considered. Before lifting, run and archive the same machine gate immediately under the same write-entry/change freeze; any non-release write between the two gates invalidates the evidence:

```bash
scheduled_zero_gate \
  "${EVIDENCE_DIR}/scheduled-zero-gate-before-unfreeze.tsv"
```

After the second eight-item total is still 0, lift the Scheduled UI/write-route freeze in one atomic gateway/Service Mesh revision — never route by route or node by node. Confirm all gateway instances have converged to the same revision before entering manual Run. The shared MCP/Daemon/executor callback channels were never closed; Scheduled dispatch credentials are issued server-side only when later Runs create dispatches. If any node or the second zero-data gate fails, the barrier stays frozen; only while the zero-data evidence still holds may enabled/attestation be restored to false, all nodes restarted and verified, and the no-data fast rollback used.

### 8. Internal manual Run

After the atomic barrier lift, still restrict ordinary users' create/enable/run-now via gateway/RBAC; the release identity immediately creates an internal test task and performs the first manual Run. Verify dispatch, ACK/Result, comments, Artifact, Guidance, realtime events, and source isolation between work item and Scheduled IDs with identical numbers. Confirm `scheduled_task_run_created_total{trigger_type=MANUAL}` increases with no `SCHEDULED` trigger; the Scanner stays off. Once the first Scheduled data exists, any rollback must go through "safe shutdown" — the previous step's no-data fast rollback is no longer available.

### 9. Enable the Scanner last

Set `AUTOWONDER_SCHEDULED_TASK_SCANNER_ENABLED=true`, publish configuration again, rolling-restart every node, and verify revision per node. Complete this customer's release only after observing at least two scan cycles and the first Cron Run.

## Schema states and fail-closed behavior

| Local state | Mapper | Regular work items | Scheduled | Operations action |
|---|---|---|---|---|
| `LEGACY` | `LEGACY` | Normal | Unavailable | Keep switches off; deploy the compatible binary or execute V037 |
| `V037_PARTIAL`, shared fields incomplete | `LEGACY` | Normal | Unavailable | Complete DDL; producing Scheduled data forbidden |
| `V037_PARTIAL`, shared fields complete | `SOURCE_AWARE` | Normal with source isolation | Unavailable | Complete Scheduled tables, constraints, and indexes |
| `V037_READY` | `SOURCE_AWARE` | Normal | Still requires enabled and attestation | Enable after verifying all nodes |
| `INCONSISTENT` | No traffic served | Node must not join service | Unavailable | Fix physical definitions and restart |

Request/callback boundaries (HTTP, MCP, Daemon callback, WebSocket inbound, realtime authorization) throw business error `30006` ("This environment has not completed the 7×24 capability upgrade") when the capability is unavailable, and do not access Scheduled Mappers. The background Scanner and Run compensation **do not throw `30006`**; they no-op directly before Redis locks and DAOs. Regular work item paths are unaffected by the gate.

`GET /api/capabilities/scheduled-task` reads only the frozen snapshot, never accesses Scheduled Mappers, and returns `Result<{available,mode,clusterReady,reason}>`. `reason` is `DATABASE_UPGRADE_REQUIRED`, `FEATURE_DISABLED`, or `CLUSTER_NOT_READY`; the frontend shows entry points only when `available=true`, `mode=V037_READY`, `clusterReady=true`, `reason=null`, and treats network/parse failures as unavailable too.

Probe failures, insufficient metadata privileges, structural contradictions, or missing shared source fields with existing Scheduled data are judged `INCONSISTENT` and fail startup. Switches cannot bypass this.

## Metrics, thresholds, and rollback triggers

Node startup logs read `V037 schema capability: mode=..., mapper_mode=..., scheduled_available=..., missing_count=...`. Compatibility metrics include:

- `autowonder_schema_mode{mode,mapper_mode}=1`
- `scheduled_task_schema_available=0|1`
- `scheduled_task_capability_available=0|1`
- `scheduled_task_schema_not_ready_total{entry}`, where `entry` takes only `http/scheduler/compensation/mcp/daemon/realtime/other`

Runtime metrics include: `scheduled_task_active_runs`, `scheduled_task_run_created_total{trigger_type}`, `scheduled_task_run_status_total{status,reason}`, `scheduled_task_scheduler_due_lag_seconds`, `scheduled_task_run_queue_wait_seconds`, `scheduled_task_run_duration_seconds`, `scheduled_task_resume_degraded_total{reason}`.

Before go-live, the Scheduled observation window and thresholds must also be filled in:

| Signal | Go-live gate / customer-approved threshold |
|---|---|
| `scheduled_task_capability_available` | Constantly `1` on every serving node |
| `scheduled_task_schema_not_ready_total` | Observation-window increment must be `0` |
| `scheduled_task_scheduler_due_lag_seconds` p95 | `${MAX_SCHEDULED_DUE_LAG_P95_SECONDS}` seconds |
| `scheduled_task_run_queue_wait_seconds` p95 | `${MAX_SCHEDULED_QUEUE_WAIT_P95_SECONDS}` seconds |
| `scheduled_task_run_status_total{status=FAILED/TIMED_OUT}` share | `${MAX_SCHEDULED_FAILURE_RATE_PERCENT}`% |
| `scheduled_task_resume_degraded_total` increment | At most `${MAX_SCHEDULED_DEGRADED_COUNT}` per `${SCHEDULED_OBSERVATION_WINDOW_MINUTES}` minutes |

On any of the following, immediately roll the Scanner back to false and publish per node via "safe shutdown": any node's capability becomes 0 or mode is not READY, schema-not-ready counts increase, failure/timeout rate or degraded increment breaches thresholds, due lag/queue wait stays over threshold for two scan cycles, regular work item SLO breaches thresholds, or the node inventory no longer closes. SRE owns triggering rollback, the application owner owns Run disposition, and the DBA owns schema evidence; the Scanner must not be enabled with thresholds unfilled or unapproved.

Note: with the capability off, the `scheduled_task_active_runs` implementation returns 0 without querying DAOs; that 0 only means the capability gate is closed and **cannot prove the database has no non-terminal Runs**. Before closing the module, observe metrics while the capability is still on and use the next section's database queries as the final gate.

## DDL compatibility and performance

V037 is an additive migration, preserving old fields and indexes. `dispatch.normalized_idempotency_key` uses MySQL 8.0's `GENERATED ALWAYS AS (...) STORED`, `REGEXP`, and `CASE/CONCAT` to normalize work items' historical numeric keys to `WORKITEM:<original key>`, leaving other keys unchanged.

The generated column only unifies the uniqueness representation; it does not change the write protocol above: work items permanently write raw numeric keys, only non-work-item sources write namespaced keys; prefixed work item keys are read only as legacy compatibility.

`VARCHAR(137)` means at most 137 characters, not 137 bytes; under `utf8mb4` the data portion is at most 548 bytes, plus `tenant_id` and index overhead. `uk_dispatch_normalized_idempotency`'s job is to enforce uniqueness on `(tenant_id, normalized_idempotency_key)`, preventing old and new formats from bypassing the idempotency constraint; current business SQL does not read the generated column, so it must not be described as a query-acceleration index.

Adding a STORED generated column and unique index may rebuild the table or wait on metadata locks. Afterwards every relevant `dispatch` write executes the regex/concatenation, stores the generated value, and maintains the unique index, adding CPU, storage, and index write amplification. Rehearse with customer data volumes and monitor locks, replication, disk, and write latency against approved thresholds.

## Safe shutdown and binary rollback

Every configuration change must follow "publish configuration → rolling-restart every node → verify per node"; there is no hot-shutdown shortcut.

1. Freeze new Scheduled create, modify, enable, and manual Run requests at the gateway/RBAC/change window, but keep the shared generic MCP and Daemon/executor WebSocket callback channels open. Generic MCP tools and dispatch credentials are both resolved server-side by source; during draining, existing Scheduled dispatch credentials/MCP access must be preserved so in-flight ACK/Result/comments/Artifact/Guidance can complete. Set `AUTOWONDER_SCHEDULED_TASK_SCANNER_ENABLED=false` but keep `AUTOWONDER_SCHEDULED_TASK_ENABLED=true` and `AUTOWONDER_SCHEDULED_TASK_CLUSTER_READY=true`; publish and restart every node. Verify every serving UID's configuration revision shows Scanner false, and observe at least two original scan cycles with no new `trigger_type=SCHEDULED` Runs.
2. Keep enabled and attestation true so ACK/Result, comment/Artifact/Guidance callbacks, and Run compensation keep working. Pause all task definitions; let normal Runs drain, and dispose one by one of `QUEUED/STARTING/WAITING_EXECUTOR/RUNNING/WAITING_HUMAN/PAUSED` Runs that cannot complete. `PAUSED` is only an intermediate state and does not count as drained; it must eventually resume to completion or move to a terminal state such as `CANCELED`. Run terminal states are `SUCCEEDED/FAILED/TIMED_OUT/CANCELED/SKIPPED`; Dispatch terminal states per `DispatchStatus.isTerminal` are only `SUCCEEDED/FAILED/TIMEOUT/CANCELED`, so states like `PAUSED/PAUSE_FAILED/WAITING_FOR_PAUSE` still block shutdown.

   **Immediately before** revoking any credential/MCP access or setting enabled/attestation to false, run the following machine gate. The database queries independently check Run, Dispatch, and Guidance; "Runs are terminal" must not be used to infer downstream has drained. Guidance reuses the historical physical fields `(tenant_id, source_type, workitem_id)` to identify Scheduled Runs; the `LEFT JOIN` deliberately keeps orphan Guidance, and the workspace-safe join uses only `r.workspace_id=g.tenant_id AND r.id=g.workitem_id` — never join on numeric IDs alone, which can collide.

   ```bash
   set -euo pipefail
   : "${SAFE_DRAIN_ATTEMPT_ID:?missing unique drain attempt id}"
   : "${SCHEDULED_TRANSPORT_DRAIN_GATE:?missing approved platform gate}"
   : "${EXPECTED_SCHEDULED_TRANSPORT_DRAIN_GATE_SHA256:?missing gate checksum}"
   [[ "${SAFE_DRAIN_ATTEMPT_ID}" =~ ^[A-Za-z0-9._-]+$ ]]
   [[ "${SCHEDULED_TRANSPORT_DRAIN_GATE}" = /* \
      && -x "${SCHEDULED_TRANSPORT_DRAIN_GATE}" ]]
   [[ "${EXPECTED_SCHEDULED_TRANSPORT_DRAIN_GATE_SHA256}" =~ ^[0-9a-f]{64}$ ]]
   drain_sha256() {
     if command -v sha256sum >/dev/null 2>&1; then
       sha256sum "$1" | awk '{print $1}'
     else
       shasum -a 256 "$1" | awk '{print $1}'
     fi
   }
   test "$(drain_sha256 "${SCHEDULED_TRANSPORT_DRAIN_GATE}")" \
     = "${EXPECTED_SCHEDULED_TRANSPORT_DRAIN_GATE_SHA256}"
   SAFE_DRAIN_DIR="${RELEASE_DIR}/safe-drain-${SAFE_DRAIN_ATTEMPT_ID}"
   test ! -e "${SAFE_DRAIN_DIR}"
   install -d -m 700 "${SAFE_DRAIN_DIR}" "${SAFE_DRAIN_DIR}/platform-raw"

   drain_db_file="${SAFE_DRAIN_DIR}/database-pending-counts.tsv"
   "${MYSQL[@]}" --skip-column-names --connect-timeout=5 <<'SQL' \
     | tee "${drain_db_file}"
   SELECT 'nonterminal_runs', COUNT(*)
   FROM scheduled_task_run
   WHERE status NOT IN ('SUCCEEDED','FAILED','TIMED_OUT','CANCELED','SKIPPED')
   UNION ALL
   SELECT 'nonterminal_dispatches', COUNT(*)
   FROM dispatch
   WHERE source_type = 'SCHEDULED_TASK_RUN'
     AND status NOT IN ('SUCCEEDED','FAILED','TIMEOUT','CANCELED')
   UNION ALL
   SELECT 'pending_guidance', COUNT(*)
   FROM workitem_comment_delivery g
   LEFT JOIN scheduled_task_run r
     ON r.workspace_id = g.tenant_id AND r.id = g.workitem_id
   WHERE g.source_type = 'SCHEDULED_TASK_RUN'
     AND g.status IN ('QUEUED','DELIVERED');
   SQL
   awk -F '\t' 'NF != 2 || $1 == "" || $2 !~ /^[0-9]+$/ { exit 2 }
     { total += $2 } END { if (NR != 3 || total != 0) exit 3 }' \
     "${drain_db_file}"

   transport_file="${SAFE_DRAIN_DIR}/platform-transport-pending-counts.tsv"
   "${SCHEDULED_TRANSPORT_DRAIN_GATE}" \
     --customer "${CUSTOMER_ID}" --release "${RELEASE_ID}" \
     --evidence-dir "${SAFE_DRAIN_DIR}/platform-raw" --format tsv \
     | tee "${transport_file}"
   test -n "$(find "${SAFE_DRAIN_DIR}/platform-raw" -type f -print -quit)"
   awk -F '\t' '
     BEGIN { expected["executor_callback_pending"]=1; expected["outbox_pending"]=1;
             expected["transport_pending"]=1 }
     NF != 2 || !($1 in expected) || $2 !~ /^[0-9]+$/ || seen[$1] { exit 4 }
     { seen[$1]=1; unique += 1; total += $2 }
     END { if (NR != 3 || unique != 3 || total != 0) exit 5 }
   ' "${transport_file}"
   ```

   `SCHEDULED_TRANSPORT_DRAIN_GATE` is an absolute-path command approved by the release platform with a fixed SHA-256. It must read a consistent snapshot from the target customer's executor callback queues, durable outbox, and actual transport pending state, archive queue/partition identifiers, watermarks, collection times, and raw responses under `platform-raw/`, and output only the three fixed TSV counts above to stdout. Command unavailability, timeout, target identity mismatch, missing raw evidence, unknown/duplicate/non-integer output, or any non-zero count must exit non-zero and keep shared MCP/WS/Daemon transports and existing Scheduled credential/source-bound access open. Metric samples or in-application `scheduled_task_active_runs=0` cannot replace these gates.

3. Only after all three database items and all three release-platform items of step 2's gates are 0 may the drained Runs' Scheduled dispatch credentials/source-bound access be revoked and `AUTOWONDER_SCHEDULED_TASK_ENABLED=false` set, with attestation still true; shared generic MCP tools and MCP/WS/Daemon transports stay open for work items — there is no action revoking Scheduled-specific MCP tools. Publish configuration, rolling-restart every node, and verify per node. The capability API should read `available=false, mode=V037_READY, clusterReady=true, reason=FEATURE_DISABLED`, with `scheduled_task_capability_available=0`. Thereafter `scheduled_task_active_runs=0` cannot replace step 2's archived evidence.
4. Before revoking attestation, the release pipeline must rerun step 2's **exact same** database and platform commands with a new unique `SAFE_DRAIN_ATTEMPT_ID`, producing a new `safe-drain-*` archive and machine-asserting all six items are 0 again; manually reusing the previous result is forbidden. Only after everything passes set `AUTOWONDER_SCHEDULED_TASK_CLUSTER_READY=false`, publish configuration, rolling-restart every node, and verify `clusterReady=false` and configuration revisions. Shared generic MCP/WS/Daemon transports still stay open. Because the unavailable reason reports `FEATURE_DISABLED` first, it must not be required to become `CLUSTER_NOT_READY` at this point.

**Emergency hard shutdown:** if a security/data-integrity incident requires immediately setting all three switches to false and restarting, Scheduled requests/callbacks receive `30006`, Scanner and compensation no-op, and non-terminal Runs may be stranded. This is not a completed normal rollback. Recovery may only deploy source-aware-compatible binaries; first re-prove all serving nodes are `V037_READY/SOURCE_AWARE`, have the release platform restore attestation, then restart with `scanner=false, enabled=true, cluster-ready=true` and verify all nodes. After callbacks/compensation recover, reconcile against database records, re-drive or cancel until non-terminal counts are 0, then re-execute the safe shutdown flow above.

- While no Scheduled Task/Run/Dispatch/comment/Artifact/Guidance data exists yet, pre-source-type binaries may run against a database that has executed V037 only after confirming the target old version is compatible with the additive DDL.
- Once any such Scheduled data exists, rollback is only allowed to binaries that still recognize `source_type` and use source-aware queries and capability gates; pre-source-type binaries are permanently forbidden. Do not delete `scheduled_task*` data, source columns, generated columns, or indexes to "roll back".

## Release gates

```bash
AUTOWONDER_DOCKER_RELEASE_GATE=true ./scripts/verify-v037-docker-gates.sh
```

The current gates cover 8 real MySQL/Redis test classes. The test total is dynamically summed by the script from the freshly generated Surefire reports of that run; successful output must satisfy `tests>0 failures=0 errors=0 skipped=0` — historical fixed counts must not replace the current report. Any 0 tests, failure, error, skip, unreachable Docker, or missing explicit opt-in is not a pass.

```bash
mvn -DskipFrontend=true -DskipGitCommitId=true \
  -Dtest=ScheduledTaskEndToEndTest,ScheduledTaskConcurrencyTest,ScheduledTaskSpringMybatisIntegrationTest test
```
