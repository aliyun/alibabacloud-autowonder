#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
UPGRADE_SKILL_DIR=$(cd -- "$SCRIPT_DIR/../.." && pwd)
source "$UPGRADE_SKILL_DIR/scripts/lib.sh"

operation_scope=${AUTOWONDER_OPERATION_SCOPE:-}
[[ "$operation_scope" == deployment || "$operation_scope" == upgrade ]] || \
  die "internal operations require a bounded skill entrypoint"

usage() { cat <<'EOF'
Usage: initialize-and-verify.sh SUBCOMMAND --manifest FILE [options]
Subcommands: upgrade-inventory, upgrade-backup, rollback-upgrade, maintenance-stop, database, database-migrate, runtime-config, rolling-start, rolling-upgrade, business-init, acceptance, handoff
Options: --env-file FILE --terraform-dir DIR --handoff-file FILE --acceptance-evidence FILE --confirm-received --confirm-migrations --confirm-rolling-compatible --confirm-rollback --reviewed-v075-report SHA256
Secrets are read from protected files; they are never accepted as argument values.
EOF
}
[[ ${1:-} == --help || ${1:-} == -h ]] && { usage; exit 0; }
subcommand=${1:-}; [[ -n "$subcommand" ]] || { usage >&2; exit 2; }; shift
case "$operation_scope:$subcommand" in
  deployment:database|deployment:runtime-config|deployment:rolling-start|deployment:business-init|deployment:acceptance|deployment:handoff) ;;
  upgrade:upgrade-inventory|upgrade:upgrade-backup|upgrade:maintenance-stop|upgrade:rollback-upgrade|upgrade:database-migrate|upgrade:runtime-config|upgrade:rolling-upgrade|upgrade:acceptance) ;;
  *) die "operation is outside the selected skill boundary" ;;
esac
manifest= env_file= terraform_dir= handoff_file= acceptance_evidence= confirm_received=false confirm_migrations=false confirm_rolling_compatible=false confirm_rollback=false reviewed_v075_report=
require_no_secret_args "$@"
while (($#)); do
  case "$1" in
    --manifest) manifest=${2:-}; shift 2;;
    --env-file) env_file=${2:-}; shift 2;;
    --terraform-dir) terraform_dir=${2:-}; shift 2;;
    --handoff-file) handoff_file=${2:-}; shift 2;;
    --acceptance-evidence) acceptance_evidence=${2:-}; shift 2;;
    --confirm-received) confirm_received=true; shift;;
    --confirm-migrations) confirm_migrations=true; shift;;
    --reviewed-v075-report) reviewed_v075_report=${2:-}; [[ "$reviewed_v075_report" =~ ^[0-9a-f]{64}$ ]] || die "invalid reviewed V075 report digest"; shift 2;;
    --confirm-rolling-compatible) confirm_rolling_compatible=true; shift;;
    --confirm-rollback) confirm_rollback=true; shift;;
    --help|-h) usage; exit 0;;
    *) die "unknown argument";;
  esac
done
require_file "$manifest"; require_command jq; require_command curl
json_validate "$manifest"; reject_secret_keys "$manifest"
configure_cloud_profile "$manifest"
region=$(json_string "$manifest" '.region'); commit=$(json_string "$manifest" '.repositoryCommit'); short_commit=${commit:0:12}
instances=()
while IFS= read -r instance; do instances+=("$instance"); done < <(jq -er '(.resources.ecs_instance_ids // .resources.ecsInstanceIds)[]' "$manifest")
((${#instances[@]} > 0)) || die "ECS inventory is empty"
export ALIBABA_CLOUD_REGION_ID="$region"

if [[ "$operation_scope" == upgrade ]]; then
  UPGRADE_SKILL_DIR=$(cd -- "$SCRIPT_DIR/../.." && pwd)
  source "$UPGRADE_SKILL_DIR/scripts/upgrade-lib.sh"
  case "$subcommand" in
    upgrade-inventory) require_current_target_verification "$manifest" ;;
    *) require_upgrade_approval "$manifest" ;;
  esac
fi

decode_b64() { if printf '' | base64 -d >/dev/null 2>&1; then base64 -d; else base64 -D; fi; }
run_cloud() {
  local instance=$1 script=$2 response invocation result status exit_code output deadline encoded_script command_content
  require_command aliyun
  encoded_script=$(printf '%s' "$script" | base64 | tr -d '\r\n')
  command_content="printf '%s' '$encoded_script' | base64 -d | /usr/bin/env bash"
  require_remote_submission_settled "$manifest"
  atomic_jq "$manifest" --arg instance "$instance" '.remoteSubmission={instanceId:$instance,status:"unknown",preparedAt:(now|todateiso8601)}'
  response=$(aliyun_cli ecs RunCommand --region "$region" --RegionId "$region" --InstanceId.1 "$instance" --Type RunShellScript --Timeout 1800 --CommandContent "$command_content") || die "Cloud Assistant submission failed"
  unset encoded_script command_content
  invocation=$(cloud_assistant_invocation_id <<<"$response") || die "Cloud Assistant invocation ID missing"
  atomic_jq "$manifest" --arg id "$invocation" --arg instance "$instance" \
    '.remoteSubmission=null | .remoteInvocations=((.remoteInvocations // []) + [{invokeId:$id,instanceId:$instance,status:"submitted",submittedAt:(now|todateiso8601)}])'
  deadline=$((SECONDS + 1860))
  while ((SECONDS < deadline)); do
    sleep 2
    result=$(aliyun_cli ecs DescribeInvocationResults --region "$region" --RegionId "$region" --InvokeId "$invocation") || continue
    status=$(cloud_assistant_status <<<"$result")
    case "$status" in
      Finished|Success)
        exit_code=$(cloud_assistant_exit_code <<<"$result")
        [[ "$exit_code" == 0 ]] || die "Cloud Assistant command failed"
        output=$("${AUTOWONDER_PYTHON:-python3}" "${AUTOWONDER_OPERATIONS_CLI%/*}/cloud_assistant.py" poll <<<"$result" | jq -er '.output') \
          || die "Cloud Assistant result failed validation"
        atomic_jq "$manifest" --arg id "$invocation" '(.remoteInvocations[] | select(.invokeId==$id)).status="finished"'
        jq -n --arg invocationId "$invocation" --arg output "$output" '{invocationId:$invocationId,output:$output}'
        return 0;;
      Failed|PartialFailed|Stopped|Stopping|TimedOut|Cancelled|Invalid|Aborted|Terminated) die "Cloud Assistant invocation reached terminal failure";;
    esac
  done
  atomic_jq "$manifest" --arg id "$invocation" '(.remoteInvocations[] | select(.invokeId==$id)).status="poll-timeout"'
  die "Cloud Assistant polling timed out; remote state is unknown, inspect the recorded invocation before retrying"
}

remote_db_prelude=$(cat <<'REMOTE_DB_PRELUDE'
set -euo pipefail
command -v python3 >/dev/null 2>&1
read_env_value() {
  python3 - "$1" <<'PY'
import re
import sys

key = sys.argv[1]
value = None
with open("/etc/autowonder/autowonder.env", encoding="utf-8") as env_file:
    for raw_line in env_file:
        line = raw_line.rstrip("\r\n")
        if not line or line.lstrip().startswith("#"):
            continue
        if not re.fullmatch(r"[A-Z][A-Z0-9_]*=.*", line):
            raise SystemExit("invalid environment file syntax")
        current_key, current_value = line.split("=", 1)
        if current_key == key:
            if value is not None:
                raise SystemExit("duplicate environment key")
            if len(current_value) >= 2 and current_value[0] == current_value[-1] and current_value[0] in "\"'":
                current_value = current_value[1:-1]
            value = current_value
if value is None:
    raise SystemExit("required environment key missing")
print(value, end="")
PY
}
SPRING_DATASOURCE_URL=$(read_env_value SPRING_DATASOURCE_URL)
SPRING_DATASOURCE_USERNAME=$(read_env_value SPRING_DATASOURCE_USERNAME)
SPRING_DATASOURCE_PASSWORD=$(read_env_value SPRING_DATASOURCE_PASSWORD)
connection=${SPRING_DATASOURCE_URL#jdbc:mysql://}
authority=${connection%%/*}
database=${connection#*/}; database=${database%%\?*}
host=${authority%%:*}; port=${authority##*:}; test "$host" != "$port" || port=3306
export MYSQL_PWD="$SPRING_DATASOURCE_PASSWORD"
REMOTE_DB_PRELUDE
)

maintenance_check_script() {
  local plan
  plan=$(jq -er '.upgrade.planFingerprint | select(test("^[0-9a-f]{64}$"))' "$manifest")
  cat <<EOF
set -euo pipefail
test "\$(cat /opt/autowonder/maintenance-plan)" = '$plan'
test "\$(systemctl show -p ActiveState --value autowonder.service)" = inactive
test "\$(systemctl show -p MainPID --value autowonder.service)" = 0
test -z "\$(ss -ltnH 'sport = :7001')"
printf 'MAINTENANCE_STATUS=stopped\n'
EOF
}
require_maintenance_checkpoint() {
  jq -e '
    .upgrade as $u | ($u.maintenance // {}) as $m |
    $u.executionMode == "maintenance" and $m.status == "stopped" and
    $m.planFingerprint == $u.planFingerprint and
    ($m.instanceIds | sort) == ((.resources.ecs_instance_ids // .resources.ecsInstanceIds) | [.[]] | sort)
  ' "$manifest" >/dev/null || die "maintenance checkpoint must cover approved plan and every target"
}
maintenance_passed_node() {
  jq -e --arg node "$1" '
    .rollingUpgrade.planFingerprint == .upgrade.planFingerprint and
    .rollingUpgrade.targetCommit == .upgrade.toCommit and
    ([.rollingUpgrade.nodes[]? | select(.instanceId == $node and .status == "passed")] | length) == 1
  ' "$manifest" >/dev/null
}
maintenance_passed_script() {
  local plan jar env unit
  plan=$(jq -er '.upgrade.planFingerprint' "$manifest")
  jar=$(jq -er '.deployment.lastRun.jarSha256' "$manifest")
  env=$(jq -er '.deployment.lastRun.envSha256' "$manifest")
  unit=$(jq -er '.deployment.lastRun.unitSha256' "$manifest")
  cat <<EOF
set -euo pipefail
target=/opt/autowonder/releases/$short_commit
test "\$(cat /opt/autowonder/maintenance-plan)" = '$plan'
test "\$(readlink -f /opt/autowonder/current)" = "\$target"
test "\$(sha256sum "\$target/auto-wonder.jar" | cut -d ' ' -f 1)" = '$jar'
test "\$(sha256sum /etc/autowonder/autowonder.env | cut -d ' ' -f 1)" = '$env'
test "\$(sha256sum /etc/systemd/system/autowonder.service | cut -d ' ' -f 1)" = '$unit'
systemctl is-active --quiet autowonder.service
test -n "\$(ss -ltnH 'sport = :7001')"
test "\$(curl --fail --silent --connect-timeout 2 --max-time 5 http://127.0.0.1:7001/checkpreload.htm)" = success
curl --fail --silent --connect-timeout 2 --max-time 5 http://127.0.0.1:7001/api/platform/branding/public >/dev/null
printf 'ROLLING_STATUS=passed\nPREVIOUS_RELEASE=%s\nACTIVE_RELEASE=%s\n' "\$target" "\$target"
EOF
}

verify_maintenance_nodes() {
  require_maintenance_checkpoint
  local node result
  for node in "${instances[@]}"; do
    if [[ ${1:-} == allow-passed ]] && maintenance_passed_node "$node"; then
      result=$(run_cloud "$node" "$(maintenance_passed_script)")
      jq -er '.output' <<<"$result" | grep -qx 'ROLLING_STATUS=passed' || die "previous target node failed live verification"
      continue
    fi
    result=$(run_cloud "$node" "$(maintenance_check_script)")
    jq -er '.output' <<<"$result" | grep -qx 'MAINTENANCE_STATUS=stopped' || die "maintenance node verification failed"
  done
}

case "$subcommand" in
  upgrade-inventory)
    atomic_jq "$manifest" '.upgradeInventory={status:"checking",nodes:[]}'
    node_json='[]'; active_prefix= active_jar_sha= active_migrations_sha=
    for instance in "${instances[@]}"; do
      result=$(run_cloud "$instance" 'set -euo pipefail
active=$(readlink -f /opt/autowonder/current)
test -d "$active"
release=${active##*/}
test -f "$active/auto-wonder.jar"
test -f "$active/autowonder-migrations.tar.gz"
jar_sha=$(sha256sum "$active/auto-wonder.jar" | cut -d " " -f 1)
migrations_sha=$(sha256sum "$active/autowonder-migrations.tar.gz" | cut -d " " -f 1)
printf "ACTIVE_RELEASE=%s\nJAR_SHA256=%s\nMIGRATIONS_SHA256=%s\n" "$release" "$jar_sha" "$migrations_sha"')
      node_prefix=$(jq -r '.output' <<<"$result" | sed -n 's/^ACTIVE_RELEASE=//p' | tail -1)
      node_jar_sha=$(jq -r '.output' <<<"$result" | sed -n 's/^JAR_SHA256=//p' | tail -1)
      node_migrations_sha=$(jq -r '.output' <<<"$result" | sed -n 's/^MIGRATIONS_SHA256=//p' | tail -1)
      [[ "$node_prefix" =~ ^[0-9a-f]{12}$ ]] || die "active release directory is not an expected commit prefix"
      [[ "$node_jar_sha" =~ ^[0-9a-f]{64}$ && "$node_migrations_sha" =~ ^[0-9a-f]{64}$ ]] || die "active release artifact hashes are unavailable"
      [[ -z "$active_prefix" || "$node_prefix" == "$active_prefix" ]] || die "ECS nodes run different active releases"
      [[ -z "$active_jar_sha" || "$node_jar_sha" == "$active_jar_sha" ]] || die "ECS nodes have different active JAR content"
      [[ -z "$active_migrations_sha" || "$node_migrations_sha" == "$active_migrations_sha" ]] || die "ECS nodes have different active migration archives"
      active_prefix=$node_prefix
      active_jar_sha=$node_jar_sha
      active_migrations_sha=$node_migrations_sha
      node_json=$(jq --arg instance "$instance" --arg prefix "$node_prefix" --arg jar "$node_jar_sha" --arg migrations "$node_migrations_sha" \
        '. + [{instanceId:$instance,activeCommitPrefix:$prefix,jarSha256:$jar,migrationsSha256:$migrations}]' <<<"$node_json")
    done
    expected_active=$(resolve_active_commit_from_prefix "$manifest" "$active_prefix")
    atomic_jq "$manifest" --arg commit "$expected_active" --argjson nodes "$node_json" \
      '.deployment.activeCommit=$commit | .repositoryCommit=$commit | .upgradeInventory={status:"verified",activeCommit:$commit,nodes:$nodes,targetVerificationFingerprint:.upgrade.targetVerification.fingerprint,resourceSetFingerprint:(.upgradeInfo.resourceSetFingerprint // ""),verifiedAt:(now|todateiso8601),verifiedEpoch:now} | .phase="upgrade-inventory" | .status="ready"'
    ;;
  upgrade-backup)
    [[ $(jq -r '.mode // empty' "$manifest") == upgrade ]] || die "upgrade backup requires upgrade mode"
    [[ $(jq -r '.upgradeInventory.status // empty' "$manifest") == verified ]] || die "verified upgrade inventory is required before backup"
    backup_plan=$(jq -er '.upgrade.planFingerprint | select(test("^[0-9a-f]{64}$"))' "$manifest")
    backup_from=$(jq -er '.upgrade.fromCommit | select(test("^[0-9a-f]{40}$"))' "$manifest")
    backup_nodes='[]'
    backup_normalizer=$(cat "$UPGRADE_SKILL_DIR/scripts/remote/normalize_backup.py")
    for instance in "${instances[@]}"; do
      expected_backup_sha=$(jq -r --arg plan "$backup_plan" --arg instance "$instance" '
        .upgrade.rollbackBackup | select(.planFingerprint == $plan) |
        .nodes[]? | select(.instanceId == $instance and .status == "passed") | .sha256' "$manifest")
      [[ -z "$expected_backup_sha" || "$expected_backup_sha" =~ ^[0-9a-f]{64}$ ]] || die "invalid recorded backup checksum"
      result=$(run_cloud "$instance" "set -euo pipefail
plan='$backup_plan'
expected_release='${backup_from:0:12}'
expected_sha='$expected_backup_sha'
normalize_legacy_backup() { python3 - \"\$1\" <<'PY_BACKUP_COMPAT'
$backup_normalizer
PY_BACKUP_COMPAT
}
"'backup_archive=/opt/autowonder/upgrade-rollback-backup.tar.gz
backup_tmp="$backup_archive.tmp.$$"
backup_dir=$(mktemp -d /opt/autowonder/.upgrade-backup.XXXXXX)
verify_dir=$(mktemp -d /opt/autowonder/.upgrade-backup-verify.XXXXXX)
cleanup() { rm -rf "$backup_dir" "$verify_dir" "$backup_tmp"; }
trap cleanup EXIT
if test -n "$expected_sha"; then
  test -f "$backup_archive"
  test "$(sha256sum "$backup_archive" | awk "{print \$1}")" = "$expected_sha"
fi
if test -f "$backup_archive"; then
  tar -xzf "$backup_archive" -C "$verify_dir"
  normalize_legacy_backup "$verify_dir"
  (cd "$verify_dir" && sha256sum -c CHECKSUMS >/dev/null)
  if test "$(cat "$verify_dir/plan-fingerprint")" = "$plan"; then
    test "$(cat "$verify_dir/release-name")" = "$expected_release"
    backup_sha=$(sha256sum "$backup_archive" | awk "{print \$1}")
    printf "BACKUP_STATUS=passed\nBACKUP_SHA256=%s\nACTIVE_RELEASE=%s\n" "$backup_sha" "$expected_release"
    exit 0
  fi
fi
# An existing checkpoint may be reused, never silently replaced.
test -z "$expected_sha"
active=$(readlink -f /opt/autowonder/current)
test -d "$active"
test -f /etc/autowonder/autowonder.env
test -f /etc/systemd/system/autowonder.service
release_name=${active##*/}
test "$release_name" = "$expected_release"
install -d -m 0700 "$backup_dir/release"
cp -a "$active/." "$backup_dir/release/"
install -m 0640 -o root -g root /etc/autowonder/autowonder.env "$backup_dir/autowonder.env"
install -m 0644 -o root -g root /etc/systemd/system/autowonder.service "$backup_dir/autowonder.service"
printf "%s\n" "$release_name" >"$backup_dir/release-name"
printf "%s\n" "$plan" >"$backup_dir/plan-fingerprint"
(cd "$backup_dir" && find . -type f ! -name CHECKSUMS -print0 | LC_ALL=C sort -z | xargs -0 sha256sum >CHECKSUMS)
tar -C "$backup_dir" -czf "$backup_tmp" .
tar -tzf "$backup_tmp" >/dev/null
tar -xzf "$backup_tmp" -C "$verify_dir"
(cd "$verify_dir" && sha256sum -c CHECKSUMS >/dev/null)
chmod 0600 "$backup_tmp"
mv -f "$backup_tmp" "$backup_archive"
find /opt/autowonder/releases -type f \( -name autowonder.env.previous -o -name autowonder.service.previous \) -delete
backup_sha=$(sha256sum "$backup_archive" | awk "{print \$1}")
printf "BACKUP_STATUS=passed\nBACKUP_SHA256=%s\nACTIVE_RELEASE=%s\n" "$backup_sha" "$release_name"')
      invocation=$(jq -r '.invocationId' <<<"$result")
      output=$(jq -r '.output' <<<"$result")
      backup_status=$(sed -n 's/^BACKUP_STATUS=//p' <<<"$output" | tail -1)
      backup_sha=$(sed -n 's/^BACKUP_SHA256=//p' <<<"$output" | tail -1)
      active_release=$(sed -n 's/^ACTIVE_RELEASE=//p' <<<"$output" | tail -1)
      [[ "$backup_status" == passed && "$backup_sha" =~ ^[0-9a-f]{64}$ && "$active_release" == "${backup_from:0:12}" ]] || die "upgrade backup result is invalid"
      backup_nodes=$(jq --arg instance "$instance" --arg invocation "$invocation" --arg sha "$backup_sha" --arg release "$active_release" \
        '. + [{instanceId:$instance,invocationId:$invocation,sha256:$sha,activeRelease:$release,status:"passed"}]' <<<"$backup_nodes")
    done
    atomic_jq "$manifest" --argjson nodes "$backup_nodes" \
      '.upgrade.rollbackBackup={status:"passed",path:"/opt/autowonder/upgrade-rollback-backup.tar.gz",retentionPerEcs:1,nodes:$nodes,planFingerprint:.upgrade.planFingerprint,fromCommit:.upgrade.fromCommit,targetCommit:.upgrade.toCommit,createdAt:(now|todateiso8601)} | .phase="upgrade-backup" | .status="ready"'
    ;;
  rollback-upgrade)
    [[ "$confirm_rollback" == true ]] || die "explicit rollback confirmation is required; rerun with --confirm-rollback only after the user confirms"
    require_current_upgrade_backup "$manifest"
    require_unmutated_database_for_rollback "$manifest"
    rollback_nodes='[]'
    backup_normalizer=$(cat "$UPGRADE_SKILL_DIR/scripts/remote/normalize_backup.py")
    for instance in "${instances[@]}"; do
      expected_backup_sha=$(jq -er --arg instance "$instance" '.upgrade.rollbackBackup.nodes[] | select(.instanceId == $instance) | .sha256' "$manifest")
      if ! result=$(run_cloud "$instance" "set -euo pipefail
expected_sha='$expected_backup_sha'
normalize_legacy_backup() { python3 - \"\$1\" <<'PY_BACKUP_COMPAT'
$backup_normalizer
PY_BACKUP_COMPAT
}
"'backup_archive=/opt/autowonder/upgrade-rollback-backup.tar.gz
test -f "$backup_archive"
test "$(sha256sum "$backup_archive" | awk "{print \$1}")" = "$expected_sha"
restore_dir=$(mktemp -d /opt/autowonder/.upgrade-restore.XXXXXX)
cleanup() { rm -rf "$restore_dir"; }
trap cleanup EXIT
tar -xzf "$backup_archive" -C "$restore_dir"
normalize_legacy_backup "$restore_dir"
(cd "$restore_dir" && sha256sum -c CHECKSUMS >/dev/null)
release_name=$(cat "$restore_dir/release-name")
case "$release_name" in (*[!0-9a-f]*|"") exit 1;; esac
restore_target=/opt/autowonder/releases/$release_name
if test -d "$restore_target"; then
  test "$(sha256sum "$restore_target/auto-wonder.jar" | awk "{print \$1}")" = "$(sha256sum "$restore_dir/release/auto-wonder.jar" | awk "{print \$1}")"
else
  mv "$restore_dir/release" "$restore_target"
fi
install -m 0640 -o root -g autowonder "$restore_dir/autowonder.env" /etc/autowonder/autowonder.env.tmp
mv -f /etc/autowonder/autowonder.env.tmp /etc/autowonder/autowonder.env
install -m 0644 -o root -g root "$restore_dir/autowonder.service" /etc/systemd/system/autowonder.service.tmp
mv -f /etc/systemd/system/autowonder.service.tmp /etc/systemd/system/autowonder.service
ln -sfn "$restore_target" /opt/autowonder/current.new
mv -Tf /opt/autowonder/current.new /opt/autowonder/current
systemctl daemon-reload
systemctl restart autowonder.service
for attempt in $(seq 1 60); do
  body=$(curl --fail --silent --connect-timeout 2 --max-time 5 http://127.0.0.1:7001/checkpreload.htm 2>/dev/null || true)
  if systemctl is-active --quiet autowonder.service && test "$body" = success; then
    printf "ROLLBACK_STATUS=passed\nACTIVE_RELEASE=%s\n" "$restore_target"
    exit 0
  fi
  sleep 2
done
exit 1'); then
        rollback_nodes=$(jq --arg instance "$instance" '. + [{instanceId:$instance,status:"failed"}]' <<<"$rollback_nodes")
        atomic_jq "$manifest" --argjson nodes "$rollback_nodes" --arg failedInstanceId "$instance" \
          '.upgrade.rollback={status:"partial",nodes:$nodes,failedInstanceId:$failedInstanceId,confirmed:true,failedAt:(now|todateiso8601)} | .phase="rollback" | .status="failed"'
        die "rollback failed on one ECS; partial rollback state was recorded and no further nodes were changed"
      fi
      invocation=$(jq -r '.invocationId' <<<"$result")
      output=$(jq -r '.output' <<<"$result")
      rollback_status=$(sed -n 's/^ROLLBACK_STATUS=//p' <<<"$output" | tail -1)
      active_release=$(sed -n 's/^ACTIVE_RELEASE=//p' <<<"$output" | tail -1)
      if [[ "$rollback_status" != passed ]]; then
        rollback_nodes=$(jq --arg instance "$instance" '. + [{instanceId:$instance,status:"failed"}]' <<<"$rollback_nodes")
        atomic_jq "$manifest" --argjson nodes "$rollback_nodes" --arg failedInstanceId "$instance" \
          '.upgrade.rollback={status:"partial",nodes:$nodes,failedInstanceId:$failedInstanceId,confirmed:true,failedAt:(now|todateiso8601)} | .phase="rollback" | .status="failed"'
        die "rollback returned invalid evidence; partial rollback state was recorded"
      fi
      rollback_nodes=$(jq --arg instance "$instance" --arg invocation "$invocation" --arg release "$active_release" \
        '. + [{instanceId:$instance,invocationId:$invocation,activeRelease:$release,status:"passed"}]' <<<"$rollback_nodes")
    done
    atomic_jq "$manifest" --argjson nodes "$rollback_nodes" \
      '.upgrade.rollback={status:"passed",nodes:$nodes,confirmed:true,completedAt:(now|todateiso8601)} | .deployment.activeCommit=.upgrade.fromCommit |
       ((if .upgrade.previousReleaseBaseline.releaseId == .upgrade.fromCommit then .upgrade.previousReleaseBaseline
         elif .deployment.activeReleaseBaseline.releaseId == .upgrade.fromCommit then .deployment.activeReleaseBaseline else null end) as $previous |
        if $previous != null then .deployment.activeReleaseBaseline=$previous | .releaseVersion=$previous.releaseVersion |
          .source=$previous.source | .artifacts=$previous.artifacts else . end) |
       ((.localContext.previousActiveEnvFile // .localContext.activeEnvFile) as $activeEnv |
        if $activeEnv != null then .localContext.activeEnvFile=$activeEnv |
          .localContext.protectedEnvFile=$activeEnv else . end) | (if (.upgrade.previousRepositoryUrl // "") != "" then .repositoryUrl=.upgrade.previousRepositoryUrl else . end) | .upgradeInventory.status="stale" | .phase="rollback" | .status="ready"'
    ;;
  runtime-config)
    require_file "$env_file"; require_mode_600 "$env_file"; require_command openssl; require_command terraform
    chmod 600 "$manifest"
    if [[ $(jq -r '.mode // empty' "$manifest") == upgrade ]]; then
      active_env=$(jq -er '.localContext.activeEnvFile // .localContext.protectedEnvFile // empty' "$manifest") || die "active protected environment is required"
      python3 -B "$SCRIPT_DIR/../upgrade_plan.py" check-candidate --original-env-file "$active_env" --env-file "$env_file" || die "candidate master key continuity check failed"
    fi
    candidate_hash=$(sha256_file "$env_file")
    jq -e --arg hash "$candidate_hash" '
      .upgrade.environmentPlanSha256 == $hash or
      (.runtimeConfig.planFingerprint == .upgrade.planFingerprint and
       .runtimeConfig.envSha256 == $hash)
    ' "$manifest" >/dev/null || die "candidate environment differs from the approved plan or prepared checkpoint"
    [[ -d "$terraform_dir" ]] || die "runtime-config requires --terraform-dir"
    validate_env_file_syntax "$env_file"
    candidate_env_path="$(cd -- "$(dirname -- "$env_file")" && pwd -P)/$(basename -- "$env_file")"
    atomic_jq "$manifest" --arg path "$candidate_env_path" '.localContext.candidateEnvFile=$path'
    if [[ $(jq -r '.mode // empty' "$manifest") == upgrade ]]; then
      jq -e '
        .upgrade.environment as $environment |
        if (($environment.added | type) != "array" or
            ($environment.required | type) != "array") then false
        else
          (all($environment.required[];
            type == "string" and test("^[A-Z][A-Z0-9_]*$"))) and
          (($environment.required | unique | length) == ($environment.required | length))
        end
      ' "$manifest" >/dev/null ||
        die "upgrade environment requirement contract is missing or invalid; regenerate the upgrade plan"
    fi
    load_alicloud_profile_credentials "$region"
    initialize_runtime_terraform "$manifest" "$terraform_dir"
    terraform_identity_file=$(mktemp); TEMP_FILES+=("$terraform_identity_file"); chmod 600 "$terraform_identity_file"
    terraform -chdir="$terraform_dir" output -json expected_tags >"$terraform_identity_file" || \
      die "cannot bind Terraform state to this deployment"
    jq -e --arg deployment "$(json_string "$manifest" '.deploymentId')" \
      --arg environment "$(json_string "$manifest" '.environment')" \
      '.DeploymentId == $deployment and .Environment == $environment and .Project == "AutoWonder" and .ManagedBy == "Terraform"' \
      "$terraform_identity_file" >/dev/null || die "Terraform state belongs to a different deployment"
    application_access_key_id_file=$(mktemp); application_access_key_secret_file=$(mktemp)
    TEMP_FILES+=("$application_access_key_id_file" "$application_access_key_secret_file")
    chmod 600 "$application_access_key_id_file" "$application_access_key_secret_file"
    terraform -chdir="$terraform_dir" output -raw application_access_key_id >"$application_access_key_id_file" || \
      die "cannot read Terraform application AccessKey ID output"
    terraform -chdir="$terraform_dir" output -raw application_access_key_secret >"$application_access_key_secret_file" || \
      die "cannot read Terraform application AccessKey secret output"
    [[ -s "$application_access_key_id_file" && -s "$application_access_key_secret_file" ]] || \
      die "Terraform application AccessKey outputs must be non-empty"
    application_access_key_id=$(<"$application_access_key_id_file")
    application_access_key_secret=$(<"$application_access_key_secret_file")
    [[ "$application_access_key_id" != *$'\n'* && "$application_access_key_id" != *$'\r'* ]] || \
      die "Terraform application AccessKey ID output is malformed"
    [[ "$application_access_key_secret" != *$'\n'* && "$application_access_key_secret" != *$'\r'* ]] || \
      die "Terraform application AccessKey secret output is malformed"
    application_access_key_id_quoted=$(printf '%s' "$application_access_key_id" | jq -Rr @sh)
    application_access_key_secret_quoted=$(printf '%s' "$application_access_key_secret" | jq -Rr @sh)
    normalized_env=$(mktemp "${env_file}.tmp.XXXXXX"); TEMP_FILES+=("$normalized_env")
    seen_oss_id=false; seen_oss_secret=false; seen_sls_id=false; seen_sls_secret=false
    while IFS= read -r line || [[ -n "$line" ]]; do
      case "$line" in
        OSS_ACCESS_KEY_ID=*) [[ "$seen_oss_id" == true ]] || printf 'OSS_ACCESS_KEY_ID=%s\n' "$application_access_key_id_quoted"; seen_oss_id=true;;
        OSS_ACCESS_KEY_SECRET=*) [[ "$seen_oss_secret" == true ]] || printf 'OSS_ACCESS_KEY_SECRET=%s\n' "$application_access_key_secret_quoted"; seen_oss_secret=true;;
        SLS_ACCESS_KEY_ID=*) [[ "$seen_sls_id" == true ]] || printf 'SLS_ACCESS_KEY_ID=%s\n' "$application_access_key_id_quoted"; seen_sls_id=true;;
        SLS_ACCESS_KEY_SECRET=*) [[ "$seen_sls_secret" == true ]] || printf 'SLS_ACCESS_KEY_SECRET=%s\n' "$application_access_key_secret_quoted"; seen_sls_secret=true;;
        *) printf '%s\n' "$line";;
      esac
    done <"$env_file" >"$normalized_env"
    [[ "$seen_oss_id" == true ]] || printf 'OSS_ACCESS_KEY_ID=%s\n' "$application_access_key_id_quoted" >>"$normalized_env"
    [[ "$seen_oss_secret" == true ]] || printf 'OSS_ACCESS_KEY_SECRET=%s\n' "$application_access_key_secret_quoted" >>"$normalized_env"
    [[ "$seen_sls_id" == true ]] || printf 'SLS_ACCESS_KEY_ID=%s\n' "$application_access_key_id_quoted" >>"$normalized_env"
    [[ "$seen_sls_secret" == true ]] || printf 'SLS_ACCESS_KEY_SECRET=%s\n' "$application_access_key_secret_quoted" >>"$normalized_env"
    chmod 600 "$normalized_env"
    mv -f -- "$normalized_env" "$env_file"
    unset application_access_key_id application_access_key_secret application_access_key_id_quoted application_access_key_secret_quoted
    unset application_access_key_id_file application_access_key_secret_file normalized_env line
    unset seen_oss_id seen_oss_secret seen_sls_id seen_sls_secret
    if ! grep -q '^AUTOWONDER_SECRET_MASTER_KEY=' "$env_file"; then
      require_secret_creation_allowed "$manifest"
      value=$(openssl rand -base64 32 | tr -d '\r\n' | jq -Rr @sh); printf 'AUTOWONDER_SECRET_MASTER_KEY=%s\n' "$value" >>"$env_file"; unset value
    fi
    if ! grep -q '^AUTOWONDER_JWT_SECRET=' "$env_file"; then
      require_secret_creation_allowed "$manifest"
      value=$(openssl rand -base64 48 | tr -d '\r\n' | jq -Rr @sh); printf 'AUTOWONDER_JWT_SECRET=%s\n' "$value" >>"$env_file"; unset value
    fi
    if ! grep -q '^AUTOWONDER_PUBLIC_BASE_URL=' "$env_file"; then
      value=$(jq -er '.applicationBaseUrl // empty' "$manifest") || die "applicationBaseUrl missing"
      value=$(printf '%s' "$value" | jq -Rr @sh)
      printf 'AUTOWONDER_PUBLIC_BASE_URL=%s\n' "$value" >>"$env_file"
      unset value
    fi
    recommended_runtime_version=$(jq -er '
      .upgrade.targetRecommendedRuntimeVersion // empty |
      select(test("^[0-9]+\\.[0-9]+\\.[0-9]+(?:-[0-9A-Za-z.-]+)?$"))
    ' "$manifest") || die "target recommended runtime version is missing from the approved upgrade plan"
    normalized_env=$(mktemp "${env_file}.tmp.XXXXXX"); TEMP_FILES+=("$normalized_env")
    awk -v key="AUTOWONDER_RUNTIME_RECOMMENDED_VERSION" -v value="$recommended_runtime_version" '
      index($0, key "=") == 1 { if (!written) print key "=" value; written=1; next }
      { print }
      END { if (!written) print key "=" value }
    ' "$env_file" >"$normalized_env"
    chmod 600 "$normalized_env"
    mv -f -- "$normalized_env" "$env_file"
    release_version=$(jq -er '
      .releaseVersion // empty |
      select(test("^[0-9]+\\.[0-9]+\\.[0-9]+(?:-[0-9A-Za-z.-]+)?$"))
    ' "$manifest") || die "releaseVersion must be a semantic version"
    normalized_env=$(mktemp "${env_file}.tmp.XXXXXX"); TEMP_FILES+=("$normalized_env")
    awk -v key="AUTOWONDER_VERSION" -v value="$release_version" '
      index($0, key "=") == 1 { if (!written) print key "=" value; written=1; next }
      { print }
      END { if (!written) print key "=" value }
    ' "$env_file" >"$normalized_env"
    chmod 600 "$normalized_env"
    mv -f -- "$normalized_env" "$env_file"
    unset recommended_runtime_version release_version normalized_env
    for key in SPRING_DATASOURCE_URL SPRING_DATASOURCE_USERNAME SPRING_DATASOURCE_PASSWORD REDIS_HOST REDIS_PORT REDIS_PASSWORD OSS_ENDPOINT OSS_PUBLIC_ENDPOINT OSS_BUCKET OSS_ACCESS_KEY_ID OSS_ACCESS_KEY_SECRET AUTOWONDER_SECRET_MASTER_KEY AUTOWONDER_JWT_SECRET AUTOWONDER_PUBLIC_BASE_URL AUTOWONDER_VERSION AUTOWONDER_RUNTIME_RECOMMENDED_VERSION SLS_ENDPOINT SLS_PROJECT SLS_SYS_LOGSTORE SLS_BIZ_LOGSTORE SLS_METRIC_LOGSTORE SLS_ACCESS_KEY_ID SLS_ACCESS_KEY_SECRET; do
      grep -q "^${key}=" "$env_file" || die "required environment key missing: $key"
      require_nonempty_env "$env_file" "$key"
    done
    if [[ $(jq -r '.mode // empty' "$manifest") == upgrade ]]; then
      while IFS= read -r key; do
        [[ -n "$key" ]] || continue
        grep -q "^${key}=" "$env_file" || die "new required upgrade environment key missing: $key"
        require_nonempty_env "$env_file" "$key"
      done < <(jq -r '.upgrade.environment.required[]' "$manifest")
    fi
    master_key=$(unquote_simple "$(env_raw_value "$env_file" AUTOWONDER_SECRET_MASTER_KEY)")
    [[ "$master_key" =~ ^[A-Za-z0-9+/]{43}=$ ]] || die "master key must be strict single-line Base64"
    [[ $(printf '%s' "$master_key" | decode_b64 | wc -c | tr -d ' ') == 32 ]] || die "master key must decode to 32 bytes"
    unset master_key
    public_base_url=$(unquote_simple "$(env_raw_value "$env_file" AUTOWONDER_PUBLIC_BASE_URL)")
    [[ "$public_base_url" =~ ^https?://[^[:space:]]+$ ]] || die "AUTOWONDER_PUBLIC_BASE_URL must be an absolute HTTP(S) URL"
    unset public_base_url
    oss_endpoint=$(unquote_simple "$(env_raw_value "$env_file" OSS_ENDPOINT)")
    oss_host=${oss_endpoint#http://}; oss_host=${oss_host#https://}; oss_host=${oss_host%/}
    [[ "$oss_host" == "oss-${region}-internal.aliyuncs.com" ]] || die "OSS_ENDPOINT must use the regional intranet endpoint oss-${region}-internal.aliyuncs.com"
    oss_public_endpoint=$(unquote_simple "$(env_raw_value "$env_file" OSS_PUBLIC_ENDPOINT)")
    [[ "$oss_public_endpoint" == "https://oss-${region}.aliyuncs.com" ]] || die "OSS_PUBLIC_ENDPOINT must use the regional public HTTPS endpoint https://oss-${region}.aliyuncs.com"
    unset oss_endpoint oss_host oss_public_endpoint
    grep -q '^AUTOWONDER_AONE_ENABLED=false$' "$env_file" || die "Aone must be disabled"
    grep -q '^AUTOWONDER_SLS_ENABLED=true$' "$env_file" || die "SLS must be enabled"
    grep -q '^AUTOWONDER_SIGAR_ENABLED=true$' "$env_file" || die "SIGAR must be enabled"
    atomic_jq "$manifest" --arg version "$(unquote_simple "$(env_raw_value "$env_file" AUTOWONDER_RUNTIME_RECOMMENDED_VERSION)")" \
      --arg applicationVersion "$(unquote_simple "$(env_raw_value "$env_file" AUTOWONDER_VERSION)")" \
      --arg envHash "$(sha256_file "$env_file")" \
      --arg envFile "$(cd -- "$(dirname -- "$env_file")" && pwd -P)/$(basename -- "$env_file")" \
      --arg terraformDir "$(cd -- "$terraform_dir" && pwd -P)" \
      '.runtimeConfig={prepared:true,fileMode:"0600",valuesValidated:true,recommendedRuntimeVersion:$version,applicationVersion:$applicationVersion,applicationCredentialSource:"terraform-sensitive-outputs",envSha256:$envHash,planFingerprint:.upgrade.planFingerprint}
       | .localContext.protectedEnvFile=$envFile | .localContext.terraformDirectory=$terraformDir
       | (if .mode == "upgrade" then .upgrade.environmentValidated=true | .upgrade.environmentCandidateSha256=$envHash else . end)
       | .phase="runtime-config" | .status="prepared"'
    ;;
  database)
    imported=$(jq -r '.database.imported // false' "$manifest")
    templates_imported=$(jq -r '.database.templatesImported // false' "$manifest")
    pre=$(run_cloud "${instances[0]}" "$remote_db_prelude
count=\$(mysql -h \"\$host\" -P \"\$port\" -u \"\$SPRING_DATASOURCE_USERNAME\" -Nse 'SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE()' \"\$database\")
printf 'TABLE_COUNT=%s\\n' \"\$count\"")
    count=$(jq -r '.output' <<<"$pre" | sed -nE 's/^TABLE_COUNT=([0-9]+)$/\1/p' | tail -1)
    [[ "$count" =~ ^[0-9]+$ ]] || die "database precondition result is invalid"
    if [[ "$imported" != true ]]; then
      [[ "$count" == 0 ]] || die "database is not empty; import refused"
      import_result=$(run_cloud "${instances[0]}" "$remote_db_prelude
mysql -h \"\$host\" -P \"\$port\" -u \"\$SPRING_DATASOURCE_USERNAME\" \"\$database\" < /opt/autowonder/releases/$short_commit/autowonder-schema.sql
printf 'SCHEMA_IMPORTED\\n'")
      atomic_jq "$manifest" --arg invocation "$(jq -r '.invocationId' <<<"$import_result")" '.database.imported=true | .database.importInvocationId=$invocation | .database.postcheck=false'
    fi
    if [[ "$templates_imported" != true ]]; then
      template_result=$(run_cloud "${instances[0]}" "$remote_db_prelude
mysql -h \"\$host\" -P \"\$port\" -u \"\$SPRING_DATASOURCE_USERNAME\" \"\$database\" < /opt/autowonder/releases/$short_commit/autowonder-community-templates.sql
printf 'TEMPLATES_IMPORTED\n'")
      atomic_jq "$manifest" --arg invocation "$(jq -r '.invocationId' <<<"$template_result")" '.database.templatesImported=true | .database.templatesImportInvocationId=$invocation | .database.postcheck=false'
    fi
    post=$(run_cloud "${instances[0]}" "$remote_db_prelude
count=\$(mysql -h \"\$host\" -P \"\$port\" -u \"\$SPRING_DATASOURCE_USERNAME\" -Nse 'SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE()' \"\$database\")
for table in user org workitem agent executor; do mysql -h \"\$host\" -P \"\$port\" -u \"\$SPRING_DATASOURCE_USERNAME\" -Nse \"SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='\$table'\" \"\$database\" | grep -qx 1; done
template_count=\$(mysql -h \"\$host\" -P \"\$port\" -u \"\$SPRING_DATASOURCE_USERNAME\" -Nse \"SELECT COUNT(*) FROM squad_template WHERE tenant_id IS NULL AND status='ACTIVE' AND is_deleted=0 AND JSON_VALID(content_json)=1 AND ((name='独立开发者' AND JSON_LENGTH(content_json, '\$.agents')=1) OR (name='开发+评审双人组' AND JSON_LENGTH(content_json, '\$.agents')=2) OR (name='标准研发交付小队' AND JSON_LENGTH(content_json, '\$.agents')=3) OR (name='全链路研发协作小队' AND JSON_LENGTH(content_json, '\$.agents')=7))\" \"\$database\")
test \"\$template_count\" = 4
printf 'TABLE_COUNT=%s\\nTEMPLATE_COUNT=%s\\nPOSTCHECK=passed\\n' \"\$count\" \"\$template_count\"")
    atomic_jq "$manifest" --arg invocation "$(jq -r '.invocationId' <<<"$post")" '.database.postcheck=true | .database.postcheckInvocationId=$invocation | .phase="database" | .status="initialized"'
    ;;
  maintenance-stop)
    [[ $(jq -r '.upgrade.executionMode // empty' "$manifest") == maintenance ]] || die "approved maintenance execution mode is required"
    require_current_upgrade_staging "$manifest"
    require_current_upgrade_backup "$manifest"
    plan=$(jq -er '.upgrade.planFingerprint | select(test("^[0-9a-f]{64}$"))' "$manifest")
    atomic_jq "$manifest" '.upgrade.maintenance={status:"stopping",planFingerprint:.upgrade.planFingerprint,instanceIds:((.resources.ecs_instance_ids // .resources.ecsInstanceIds) | [.[]])}'
    for instance in "${instances[@]}"; do
      result=$(run_cloud "$instance" "set -euo pipefail
systemctl stop autowonder.service
printf '%s\\n' '$plan' > /opt/autowonder/maintenance-plan
$(maintenance_check_script)")
      jq -er '.output' <<<"$result" | grep -qx 'MAINTENANCE_STATUS=stopped' || die "maintenance stop failed"
    done
    atomic_jq "$manifest" '.upgrade.maintenance.status="stopped"'
    verify_maintenance_nodes
    ;;
  database-migrate)
    require_current_upgrade_staging "$manifest"
    [[ $(jq -r '.mode // empty' "$manifest") == upgrade ]] || die "database migration requires upgrade mode"
    [[ $(jq -r '(.upgrade.blockedReasons // []) | length' "$manifest") == 0 ]] || die "upgrade plan has blocking findings"
    [[ $(jq -r '.upgrade.databaseMigration.status // empty' "$manifest") != running && $(jq -r '.upgrade.databaseMigration.status // empty' "$manifest") != failed ]] || die "interrupted or failed migration requires reviewed recovery"
    pending=$(jq -c '(.upgrade.pendingMigrations // []) | sort_by(.version)' "$manifest")
    pending_count=$(jq 'length' <<<"$pending")
    has_v075=$(jq 'any(.[]; .file == "docs/migration/V075__unify_status_kanban.sql")' <<<"$pending")
    if [[ "$has_v075" == true ]]; then
      [[ $(jq -r '.upgrade.executionMode // empty' "$manifest") == maintenance ]] || die "V075 requires stopped-writer maintenance"
    fi
    if [[ "$pending_count" == 0 ]]; then
      atomic_jq "$manifest" '.upgrade.databaseMigration={status:"not-required",applied:[]} | .phase="database-migrate" | .status="ready"'
      exit 0
    fi
    [[ "$confirm_migrations" == true ]] || die "explicit migration confirmation is required"
    jq -e '
      .upgrade.databaseBackup.status == "verified" and
      (.upgrade.databaseBackup.backupId | type == "string" and length > 0) and
      (.upgrade.databaseBackup.rdsInstanceId == (.resources.rds_instance_id // .resources.rds.instance_id)) and
      (.upgrade.databaseBackup.planFingerprint == .upgrade.planFingerprint) and
      (.upgrade.planFingerprint | type == "string" and length > 0) and
      (.upgrade.databaseBackup.verifiedEpoch | type == "number") and
      (.upgrade.databaseBackup.verifiedEpoch <= now) and
      ((now - .upgrade.databaseBackup.verifiedEpoch) <= 86400) and
      ((try (.upgrade.databaseBackup.completedAt | fromdateiso8601) catch 0) as $completed |
        $completed <= now and (now - $completed) <= 604800)
    ' "$manifest" >/dev/null || die "recent live-verified database backup evidence for this RDS instance is required"
    if [[ $(jq -r '.upgrade.executionMode // "rolling"' "$manifest") == maintenance ]]; then
      verify_maintenance_nodes
    else
      [[ $(jq '[.upgrade.pendingMigrations[].riskOperations[]? | select(. == "DROP" or . == "TRUNCATE" or . == "RENAME")] | length' "$manifest") == 0 ]] || die "destructive migration detected; a maintenance workflow is required instead of rolling activation"
      [[ "$confirm_rolling_compatible" == true ]] || die "explicit active-version compatibility confirmation is required"
    fi
    [[ "$commit" =~ ^[0-9a-f]{40}$ ]] || die "target commit must be an exact SHA"
    atomic_jq "$manifest" '.upgrade.migrationApproved=true | .upgrade.databaseMutationStarted=true | (if .upgrade.executionMode == "maintenance" then .upgrade.databaseCompatibility.status="maintenance" | .upgrade.databaseCompatibility.rollingAllowed=false else .upgrade.databaseCompatibility={status:"rolling-compatible",rollingAllowed:true,destructive:false} end) | .upgrade.databaseMigration={status:"running",applied:[]}'


    maintenance_prelude=
    if [[ $(jq -r '.upgrade.executionMode // "rolling"' "$manifest") == maintenance ]]; then maintenance_prelude=$(maintenance_check_script); fi
    migration_remote="$remote_db_prelude
$maintenance_prelude
release=/opt/autowonder/releases/$short_commit
test -d \"\$release/migration\"
mysql -h \"\$host\" -P \"\$port\" -u \"\$SPRING_DATASOURCE_USERNAME\" \"\$database\" <<'SQL'
CREATE TABLE IF NOT EXISTS autowonder_schema_history (
  migration_version BIGINT NOT NULL PRIMARY KEY,
  filename VARCHAR(255) NOT NULL,
  checksum CHAR(64) NOT NULL,
  source_commit CHAR(40) NOT NULL,
  installed_on TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  execution_ms BIGINT NULL,
  success TINYINT(1) NOT NULL,
  error_message VARCHAR(512) NULL
);
SQL
coproc MIGRATION_LOCK { mysql -h \"\$host\" -P \"\$port\" -u \"\$SPRING_DATASOURCE_USERNAME\" --batch --skip-column-names --unbuffered --skip-reconnect \"\$database\"; }
lock_in=\${MIGRATION_LOCK[1]}; lock_out=\${MIGRATION_LOCK[0]}; lock_pid=\$MIGRATION_LOCK_PID
printf '%s\n' \"SELECT GET_LOCK('autowonder-community-migration', 30);\" >&\"\$lock_in\"
IFS= read -r -t 35 -u \"\$lock_out\" lock_acquired
test \"\$lock_acquired\" = 1
release_lock() {
  printf '%s\n' \"SELECT RELEASE_LOCK('autowonder-community-migration');\" >&\"\$lock_in\" 2>/dev/null || true
  IFS= read -r -t 5 -u \"\$lock_out\" lock_released 2>/dev/null || true
  printf '%s\n' quit >&\"\$lock_in\" 2>/dev/null || true
  wait \"\$lock_pid\" 2>/dev/null || true
}
trap release_lock EXIT
translation_checksums='V036__user_account_deactivation.sql 9f4fa73e3c35589c5dda29475b082c2c7f15bcd6ff2729d993fcecc769bc3b52 7098ffc8544d1a98bacbce91cb47a2385ceab7bbfb9839e015075963efd3bd3e
V038__external_workitem_collaboration.sql 683274b479897d3fae9d74c44635ec09fd130a658aef1874943d39086fc88087 001c4328d34ec024843fb1b5a19e98edfe587a986ac6cfc1e2bb4c5819721073
V040__sdlc_step_release_soft_deleted_order.sql f25a701919bfa65cd41eeba328975780e3c3359c43d8f65e5fc7a7ff8d2f3482 cf9874bf86c04769c647a6c55b99d349921e3ac52b4bbbf574853514774b0c8a
V044__workitem_scheduled_start_and_tags.sql d008ed17f6e51750ab11460735a2018ca5ab30e2d31a8cdfb511ff65ca7d674a 055fe93e636e2c3642f875d56e5b4cef25cbb686f0f4b4eb360150982db1a7c0
V045__workitem_scheduled_start_triggered_at.sql 2e06860275cbc0a5135098828d5d32a7962878d3287cd673fca53200a9cdcec3 33566b6cddbedebf9b6cb15fb446cefe6fc8c9e99a02a9ddd3e58edaf7a6436a
V047__skill_soft_delete_release_unique_name.sql 3f3effe204d2ace4e0011b26996a463461916c82b678386152d1fd8878f3499b 30b471b1b08207ee570ea9a4fad5b9a3c7c9bcf02d5fb18174018ff0374b4581
V048__workspace_access_request.sql 3bc98254b0d5ede136ad1c793fa4d2b1aacee80d84179daf8afca91d7dc5b8de c736f236970982d39f9d3f630f058bf75dd16f6ba34ba00845f866a4bd26e18c
V049__conversation_elicitation.sql d4bd379a7851e3f285ccec48d549479d33f70436a64e3326325d8a50d82e6672 789685d093ee2f941cc862aaed592294d6ccf99d5ba10c128fa99a4b8834f634
V050__user_is_admin.sql de109c6aaf48dc9eb2eb442f61c248be18cfecc2d78562bdcb2ce8545a5ce4b5 a369c86ac5d9de92fe6705e7bd89b977f739a6ce545856b00c65e5031e08aa4a
V051__org_recycle_bin.sql 96818d11f492f3c4c23cd4bb0baf03fb65d1cf04b6a1d06288122ba96f5e534a bda3c0933ed1a9ed610dbd2ae3429840cdf43eea1f410213f6dc1de14737e0bd
V052__aone_comment_cursor_sync.sql e78033c3f137f224f2240e045601bd62da06918d0a0e82255cf6d383ad459dcd 37dcd9c811731d9fd9abe0b6d14cb8d184d6d037d5f94bd551c7017062542077
V053__aone_comment_poll_watermark.sql c3beaa82d2cd35b45cf620dbf9314b97fcf2b7f5202cff759c829c78bee04537 2a83d9f15151183689c76d8a63fa19a85e0882e90143b430c81b770a3a69799e
V054__workitem_watcher.sql 2322dffe420aea4d1b2b656bff0b99439738a1103cf76a41305a046dfe929640 16fd073c0813e444e6ead1d4dec3c48fc65b7e6f5439e5f6eb55d0447e56b366
V055__agent_kind_platform.sql 5be621f2311206969b26cd67d52a2f46410d30fd39630cf1007c4f6a46f30807 26e89eb172d635821cf49b6739d300e1e8345c9b30b5a14f07958b563b5e9fa8
V056__executor_launch_config.sql ee677a1d20f73fbc3731f5419c04d56ad91605d73217bdc0277f95a8ab3c8b47 78dd2aa5fedbbb6216f3e6007a665f258d76b34b9ad240164ed0ccd5d4a1b0f2
V057__project_backup.sql b9537fdf935fcc149e9d956c564bdceeaab9b5e15cf40fa5f01e18d50a5f7fce 3489af03fc97e1651e834aaf8cb2e168a06127d6375eb3ffff85226ecad74282
V058__squad_debug_log.sql 9fd01ed50c0e95c9fdfd4133430330da64aef49c732de63450c483f448a168b0 aaf41cc469fee550fe2266548c59fea2658aba1f5d0a10adeb954dd9ea245bb3
V060__feishu_agent_conversation.sql 192c8756dcb3240c1da3060664cbf3d386c387204949ef17f53ac0b7f01ab2cf 8243a273a0acdef79d2bb57909c12cd66e8c4c9558c22bacde988e60f1d1a3c3
V061__executor_last_started_at.sql a8c0aa04564b3b366e4d32e9b09527fa25e6c7a1b0aaa001ffeb2ff599df264a f92f29d0ebad7b6cf18ebe250e1876435586816806d358f8e0370bef3f57fcaf
V062__platform_chief_conversation.sql 425c59f564de194ef575423ae04ad578a218b6dec70d1b072c9f557077a76fd9 5662d5f205e26d0c18c9d62b7c47169d6d8dee33376abe834a08f185d6bf1802
V064__executor_update_task.sql f5a4baaff1ce329e90f88fc6f9686c436f3f739e876af61cc731d66f138718f4 80940e96dcfeedc58bf8d6eb48cc7d25480b2522c8af6f5489a91492fcb917d8
V066__user_setting.sql 3bd4a59d3a60d14177b8e296e3f6d242eb99df6376133bc660440a08b6d1225c 2aaf449b38822b8b3dc5124f83e889ea18ece514d1f5e68a762ea61b12e62d34
V067__platform_admin_init.sql e7469d3707ff4d0957f00eb2a9f8cc9ac0c9691f2cca3bb8853431d1bca4c42c c8b515cd0d2214006531ec3667f167713de3eee80e635228edcf2f635b83b9d7
V068__skill_category.sql a6ae396926921ae052c98362a1b8c3aa1dc073d5a8794a7d909ad11d4d812bad ae85e315026fde7d16ecda2c9eff6042b8df46bb0f11f8a1bbed8a768d6a008b
V069__workspace_environment_variables.sql 8129d0ba80a49bd7e237649a53d9bfb397a2413545cdac7e89ea0f42621266d7 a74f2e95a20e527b76b9fd44910e69160c3c6e54dc878ef711473d2805696798
V071__external_artifact_share.sql 59e0ac5db9ad89047df0f9b78361e3e52374cde0d8d31a1e7038fc72b758680a 60cea753ef9a706e3853d286ef02bae8b8f75f09a8de23c7677eaebc48e3f1d8
V072__workitem_delivery_restart.sql dc4d096ad387b34898a3c2999776ed60b3af916632883cfdbe3c2a39d81894f6 0147cd52d9df74c4468f904b81b35aef3d154518a8f414832174c9176dbbda6c
V075__unify_status_kanban.sql 7674a9c3ba469f8c6c224315bc7e5945809fcb931d07869bcad6b1896487f7b6 7fddbb2ef41d841a297be928e3503574068a01ce2ed489039f4172241c60554b
V076__workitem_recycle_bin_deleted_at.sql 45f706f8a4079805c4da55647849e3ff2f01d04e86253b20d95db3d6c88e718a f0f643ec7ee98e5a97de9999e0ff26124509f592557c0f95f787b3c59a1343af
V079__workitem_comment_participation_index.sql 7fe7a1f3916976e774102e923f50b908fcb78dd6a0b9b24ddf5faefd25778bce 2bbb27c7885f85d886bf6a0a1e86201e8073abcfa601049664249d42e0f472e1
V081__org_member_forbidden_domains.sql deea0c9d36dd34ab5ab2f7e955973ae8d5317a6621f3903d8acf95fb5b84ee48 210f731ffa00f4d9fc3e37632f2f5454c9ac708fb1d9d9d0d38b7fa57d2c8274
V082__workspace_roles.sql 19bca28a8721cfbc623fe124b5d49768b0db11a468b3461f6ac61c33aa0316d4 c2415f307ab398d68d927ce5d0fb310f9316c3ba1c77e0e739f38e752612b572
V083__executor_last_connect_hostname.sql a74d93450e6e91bbe74ebdde1df066b08c6bcf6ab4b1a0c5786c3e807022109f 9cd37285e220d1c9690c885fe20775d8b4ae7a0a311e4cb2e3ba748a365081e4
V085__enterprise_sso_federation.sql 4ab4aa3ea19a790ba314928662dcdd42a30389f151556e6a2689a07529fca180 49cbd9f9b34ad7c06f6c67a774b5154e3b1121664b38a1c3c1b6569168a3ca78
V086__squad_copy_operation.sql 28c9822c8348fc6e67d037f441bc2a24694e3fc0cd607c7807ac5ffabad91dd5 65561d3aaddf7bf3bd66356b6705987c60c0c3386f46df1cd344138d4b0782a0
V087__clarification_attachment.sql ce40f468e8d1b3d5c8c61e171eada9378220b2ab5ccab14ebe4b371bddba03d2 9ab26a0fd6662cd8098cfd82cb9abfa69a183456991ca16a8c31a9e958315e8e
V088__user_logical_delete.sql b1b5743f9197c5837f0321059ce4c4b8e00da123c1bd4fbb7fe18c53bcfb0156 93dd4ad89f91b453b8bcf421bf9c94900471333cc20572b308fc762ed5154032
V089__external_workitem_identity.sql db75d252e8bc32f0593f4ffd014ac9c31517e0ef49df58409337ce52cc515f44 fa1bf0316359de0d9268c072f8588d9921e7879913f47070e54b8a67e9dc7ec4
V090__agent_conversation_usage.sql bc05d0b1561374f13906a5c098a539ff414f36a3eac6ba686282cff84088fbd1 88b49a2755d89d1e9cacabab5e62477ae4eda8c84d6b98a278b0a09d9f8afe6c
V091__dispatch_control_event.sql 2fd4455a41777cc62ecdac8570ad2cab1b8905e5cec1cb51c8240b7b91e89b5e e7f3dce94b6037fb75d7fbf4929eb7e6072df5bf99c33117a3d65c8dfefd91a9
V094__shared_group_channels.sql 24221b6cd243e99292f51a3448e0bf74bb470a162175f1def7bec0e4ad10dc86 c5863bc4c2653d8bf98521c02b2dff88a9b23aec261debbb9c8ed9ff0a7671d0
V096__task_data_record.sql 8d7c11dbed79ab7fc08ca3ceb61a166b12d3b317cc52095224b42be87b144dc7 82a8b8b0138663ee57bc6b06a71e20aca870989e336ef74938c3d252c02fc9ff
V100__remove_group_confirmation.sql 9bb7973078f7d3cb60121a37fad13744462551e92d2cfd578154a53c56d8bbef 92058e973e091b2c1ad2bfb2cc48941854b7ef54fcbdd0bf4dc13a084f663da0
V101__agent_version_submit_note.sql b02eeab9b2f606b4797ad96f8c121e1e427ad05268769436def06ff3199c3056 3b91f5c0bee4dcad40a55bbe216e5cd3c340661895916c81b36470d5ea91d619
V102__frontend_project_probe.sql e44c56d8e205d99b5426e72b1029a60d39033cff87958c32181d121434d29bfe d40c488eb22368986c2925f720afe984832a3930a1ef1cdd7f23e5a0ee9f0ba1
V103__workitem_duplicate_intent.sql 646ec6214b2c8fd2a40c44ac36788bd2af60f63fe8ecb3e310d11c187f295e2a 1ee928080708cb3cc78f877c2abe2314fa405795709b2c3d03ff0da9ae2c9e4d
V104__prd_design_version.sql 1cf4ad5564549c288d533be38aaeaf931032cc21dd22216462048d463e7ae9c2 7634c4d0dcdc78a523f2c1a351f160d6bfe23ba57f6fc998ef396d6811cdeda6
V105__workitem_duplicate_single_pass.sql d446c02812196a17ff9bc2d3c9d24bdd50ae702c1f5de20644a63d81dc196aa4 2f3302de4c8ef6c397e82c94ba42cd3b2eebbf73e559b61dae048dc644a59a9e
V106__workspace_onboarding.sql fadffd0b6ff40dcf6b55422595d6d2b8930a9b24fd87f8e6d79372f03bf12a2d a72c1102b0ad9eb0577ba4c44d3202be9530cb4e9fdbf9688283b2a0a845bed5
V107__prd_manual_target.sql 9e070a1e976a8807a1cfdcc15399d1dc4187591d52bb3913acfb65eb48a40b00 29aa773e910dd40c17fad39e9608429e1bbcbee6341b79f6567b49dc6865977c
V108__workspace_guide_progress.sql fbc140097431fccbc4dc1cae34339627f9d9847de42875fe45ea7fef9f3ec067 23465e3740551b18f27268db9d634a446629ff86d27017189349eed4d41fc932
V112__sso_login_extensions.sql f46711159e93afca143670b32a0c330793b214bb8743548520f7029428523766 d0a7743d1520282373c4c10769369d8842c1022d3f6506258f712b4977a96bf7
V113__registration_review_workspace_creation.sql 9e2e9db4e10184d13443843b0f4fbffa633ac237b3801383a50392a8f9f6c7a8 5330bc3f0c3b827f71bc89d495fbbbf317b4ed059c794dd2bb3e9c9f0a47ae99
V115__system_label_keys.sql 821a39541ae02a536dd1d9a1211832c9e55627efe64d890884856a65af6d6de5 716499a0f1bd65928a2064e0a9f0e64d2b6d049cd8f7644ffbb381450b8ad1e7
V116__conversation_event_display_isolation.sql d3221d6342f11a8283fb8237f67b516e8410ea33b4224a72ef494a294ce0e0f2 2cfe6de763bd417ef408e6b23e1ee070b17ad009de0774cdb825c826e285f22f
V117__email_verification.sql f9548d74fddd32f92d204740b4c59d12e11ea68ff6a2cb9445d7c2550d1841c6 0a7166580b2f958c5331c163e59bf51b474df92dc8a579bcf89e8c3063b87ce4
V120__sso_username_mapping.sql a19018dd3fd43877d768887b70f3be05a29b0ee2e2403abcd682bb44e4560851 025aba03db5421c94179df5ed91aa3756dc946ae4b01a0bd6d7d1948dd702539
V122__prd_preview_and_review.sql 2d935ead0f082fdd2080037a9ef7b86d7b8da09a67ad8fc075a05b174fdff380 f3df6a6a942fe9c4ccacc1a8314eeef5821866fad47a3bc359d8cea7ced1b54b
V124__sdlc_stage_timing.sql 249bbbedce99ac396818733410e276b8f2003c576ea38ded5ec8c141dd2840a6 6ea06a2e618f9455146c27b9d6f8a6cdf37ae016c35104e98405c68bd4fbbecb
V126__prd_design_review_slug.sql 7c59d2bcf364aee0519f21b6f0c4f8b9daf2e167c78d2c7c4d9344b0f6748037 9bf3e976de421d360cee36bd938e27e93481902f5a7225e1cf04e48dba95b536
V127__repo_design_base.sql 4455794382435cae0b17bf29791d3e600bb2f3257901af35c0f5f44c4a8d00e2 52222dc66b2b14882343ae186a009f5a611093b79480328bbfdeb1c965bcfda0
V130__agent_tags.sql 942f3aafcc3fda5bfeb9954d2fb69b3e474834290a5cf5a8345fe4664b397de5 cc1c78a21b65a0dae66eb3a62731d2248f0f27d9ade551584e2f470bec02d42b'"

    while IFS= read -r migration; do
      version=$(jq -er '.version | select(type == "number" and . > 0 and floor == .)' <<<"$migration") || die "invalid migration version"
      file=$(jq -er '.file | select(test("^docs/migration/V0*[1-9][0-9]*__[a-z0-9]+(?:_[a-z0-9]+)*\\.sql$"))' <<<"$migration") || die "invalid migration file"
      expected_sha=$(jq -er '.sha256 | select(test("^[0-9a-f]{64}$"))' <<<"$migration") || die "invalid migration checksum"
      filename=${file##*/}
      migration_remote+="
file=\"\$release/migration/$filename\"
test -f \"\$file\"
actual_sha=\$(sha256sum \"\$file\" | awk '{print \$1}')
test \"\$actual_sha\" = '$expected_sha'
existing=\$(mysql -h \"\$host\" -P \"\$port\" -u \"\$SPRING_DATASOURCE_USERNAME\" -Nse \"SELECT CONCAT(checksum, ' ', success) FROM autowonder_schema_history WHERE migration_version=$version\" \"\$database\")
if test -n \"\$existing\"; then
  recorded_checksum=\${existing%% *}; recorded_success=\${existing##* }
  if test \"\$recorded_checksum\" != '$expected_sha' && test \"\$recorded_success\" = 1 && grep -Fqx \"\$filename \$recorded_checksum $expected_sha\" <<<\"\$translation_checksums\"; then
    mysql -h \"\$host\" -P \"\$port\" -u \"\$SPRING_DATASOURCE_USERNAME\" \"\$database\" -e \"UPDATE autowonder_schema_history SET checksum='$expected_sha' WHERE migration_version=$version AND checksum='\$recorded_checksum' AND success=1\"
    recorded_checksum='$expected_sha'
  fi
  test \"\$recorded_checksum\" = '$expected_sha' || { echo 'migration checksum mismatch' >&2; exit 1; }
  test \"\$recorded_success\" = 1 || { echo 'previous failed migration record requires reviewed repair' >&2; exit 1; }
else
  if [[ '$filename' == *__platform_admin_init.sql ]]; then
    admin_count=\$(mysql -h \"\$host\" -P \"\$port\" -u \"\$SPRING_DATASOURCE_USERNAME\" -Nse 'SELECT COUNT(*) FROM user WHERE is_deleted = 0 AND is_admin = 1' \"\$database\")
    [[ \"\$admin_count\" =~ ^[0-9]+$ ]] && test \"\$admin_count\" -gt 0 || { echo 'migration requires an existing system administrator; explicit recovery is required' >&2; exit 1; }
  fi
  kill -0 \"\$lock_pid\"
    mysql -h \"\$host\" -P \"\$port\" -u \"\$SPRING_DATASOURCE_USERNAME\" \"\$database\" -e \"INSERT INTO autowonder_schema_history(migration_version,filename,checksum,source_commit,success,error_message) VALUES($version,'$filename','$expected_sha','$commit',0,'migration started; completion unverified')\"
  started=\$(date +%s)
  if mysql -h \"\$host\" -P \"\$port\" -u \"\$SPRING_DATASOURCE_USERNAME\" \"\$database\" < \"\$file\"; then
    kill -0 \"\$lock_pid\"
    elapsed=\$(( (\$(date +%s) - started) * 1000 ))
    mysql -h \"\$host\" -P \"\$port\" -u \"\$SPRING_DATASOURCE_USERNAME\" \"\$database\" -e \"UPDATE autowonder_schema_history SET success=1,error_message=NULL,execution_ms=\$elapsed WHERE migration_version=$version AND checksum='$expected_sha'\"
  else
    elapsed=\$(( (\$(date +%s) - started) * 1000 ))
    mysql -h \"\$host\" -P \"\$port\" -u \"\$SPRING_DATASOURCE_USERNAME\" \"\$database\" -e \"INSERT INTO autowonder_schema_history(migration_version,filename,checksum,source_commit,execution_ms,success,error_message) VALUES($version,'$filename','$expected_sha','$commit',\$elapsed,0,'migration command failed') ON DUPLICATE KEY UPDATE success=0,error_message='migration command failed'\" || true
    exit 1
  fi
fi"
    done < <(jq -c '.[]' <<<"$pending")
    migration_remote+="
printf 'MIGRATIONS_APPLIED=%s\\n' '$pending_count'"

    # V075 uses the same staged runner as the native PowerShell entrypoint.
    if [[ "$has_v075" == true ]]; then
      migration_remote=$(python3 - "$UPGRADE_SKILL_DIR/scripts/remote/upgrade_remote.py" "$manifest" "$reviewed_v075_report" <<'PY_V075'
import base64, gzip, json, sys
from pathlib import Path
data = json.loads(Path(sys.argv[2]).read_text())['upgrade']
request = dict(operation='database-migrate', plan=data['planFingerprint'], target=data['toCommit'],
               **{'from': data['fromCommit']}, migrations=data['pendingMigrations'], maintenance=True,
               reviewedV075Report=sys.argv[3])
encoded = base64.b64encode(json.dumps(request).encode()).decode()
payload = Path(sys.argv[1]).read_text().replace('@@REQUEST@@', encoded)
packed = base64.b64encode(gzip.compress(payload.encode())).decode()
print('set -o pipefail; printf %s ' + packed + ' | base64 -d | gzip -d | python3')
PY_V075
)
    fi

    if migration_result=$(run_cloud "${instances[0]}" "$migration_remote"); then
      report_sha=$(jq -r '.output' <<<"$migration_result" | sed -n 's/^V075_REVIEW_REQUIRED=//p')
      if [[ "$has_v075" == true && "$report_sha" =~ ^[0-9a-f]{64}$ ]]; then
        report_path="/opt/autowonder/migration-reports/$report_sha.json"
        atomic_jq "$manifest" --arg sha "$report_sha" --arg path "$report_path" --arg instance "${instances[0]}" --arg invocation "$(jq -r '.invocationId' <<<"$migration_result")" \
          '.upgrade.databaseMigration={status:"awaiting-review",planFingerprint:.upgrade.planFingerprint,reportSha256:$sha,reportPath:$path,instanceId:$instance,invocationId:$invocation,applied:[]} | .phase="database-migrate" | .status="awaiting-review"'
        log "V075 live report requires review on ${instances[0]}: $report_path (SHA256 $report_sha); D and activation remain blocked"
        exit 0
      fi
      if [[ "$has_v075" == true ]]; then
        [[ $(jq -r '.output' <<<"$migration_result" | sed -n 's/^MIGRATIONS_APPLIED=//p') == "$pending_count" ]] || die "migration completion evidence is missing"
      fi
      atomic_jq "$manifest" --arg invocation "$(jq -r '.invocationId' <<<"$migration_result")" --argjson applied "$pending" \
        '.upgrade.databaseMigration={status:"passed",invocationId:$invocation,applied:$applied} | .phase="database-migrate" | .status="ready"'
    else
      atomic_jq "$manifest" '.upgrade.databaseMigration.status="failed" | .phase="database-migrate" | .status="failed"'
      die "database migration failed; target application was not activated"
    fi
    ;;
  rolling-upgrade)
    [[ $(jq -r '.mode // empty' "$manifest") == upgrade ]] || die "rolling upgrade requires upgrade mode"
    [[ $(jq -r '(.upgrade.blockedReasons // []) | length' "$manifest") == 0 ]] || die "upgrade plan has blocking findings"
    require_current_upgrade_staging "$manifest"
    jq -e '
      .runtimeConfig.prepared == true and
      .runtimeConfig.recommendedRuntimeVersion == .upgrade.targetRecommendedRuntimeVersion and
      .runtimeConfig.planFingerprint == .upgrade.planFingerprint and
      .runtimeConfig.envSha256 == .deployment.lastRun.envSha256
    ' "$manifest" >/dev/null || die "target runtime environment checkpoint is incomplete or stale"
    migration_status=$(jq -r '.upgrade.databaseMigration.status // empty' "$manifest")
    [[ "$migration_status" == passed || "$migration_status" == not-required ]] || die "database migration checkpoint is incomplete"
    if [[ "$migration_status" == passed ]]; then
      if [[ $(jq -r '.upgrade.executionMode // "rolling"' "$manifest") == maintenance ]]; then
        verify_maintenance_nodes allow-passed
      else
        [[ $(jq -r '.upgrade.databaseCompatibility.rollingAllowed // false' "$manifest") == true ]] || die "database compatibility does not allow rolling activation"
      fi
    fi
    expected_jar=$(jq -er '.artifacts.jar.sha256 | select(test("^[0-9a-f]{64}$"))' "$manifest") || die "target JAR checksum is missing"
    expected_env=$(jq -er '.runtimeConfig.envSha256 | select(test("^[0-9a-f]{64}$"))' "$manifest") || die "protected environment checkpoint is missing"
    previous_rollout=$(jq -c '.rollingUpgrade // {}' "$manifest")
    invocation_json='[]'
    node_json=$(jq -c '
      .upgrade as $u | (.resources.ecs_instance_ids // .resources.ecsInstanceIds | [.[]]) as $targets |
      if .rollingUpgrade.planFingerprint == $u.planFingerprint and .rollingUpgrade.targetCommit == $u.toCommit
      then [.rollingUpgrade.nodes[]? | select(.status == "passed" and (.instanceId as $id | $targets | index($id)))]
      else [] end
    ' "$manifest")
    for instance in "${instances[@]}"; do
      maintenance_prelude=
      if [[ $(jq -r '.upgrade.executionMode // "rolling"' "$manifest") == maintenance ]]; then
        if jq -e --arg node "$instance" --arg plan "$(jq -r '.upgrade.planFingerprint' "$manifest")" --arg target "$commit" '.planFingerprint == $plan and .targetCommit == $target and ([.nodes[]? | select(.instanceId == $node and .status == "passed")] | length) == 1' <<<"$previous_rollout" >/dev/null; then
          maintenance_prelude="$(maintenance_passed_script)
exit 0"
        else
          maintenance_prelude=$(maintenance_check_script)
        fi
      fi
      result=$(run_cloud "$instance" "set -euo pipefail
$maintenance_prelude
target=/opt/autowonder/releases/$short_commit
test \"\$(sha256sum /etc/autowonder/autowonder.env | cut -d ' ' -f 1)\" = '$expected_env' || { echo 'installed environment checkpoint mismatch' >&2; exit 1; }
test -f \"\$target/auto-wonder.jar\" || { echo 'expected target release is not staged' >&2; exit 1; }
actual_jar=\$(sha256sum \"\$target/auto-wonder.jar\" | awk '{print \$1}')
test \"\$actual_jar\" = '$expected_jar'
previous=\$(readlink -f /opt/autowonder/current 2>/dev/null || true)
if ln -sfn /opt/autowonder/releases/$short_commit /opt/autowonder/current.new \
  && mv -Tf /opt/autowonder/current.new /opt/autowonder/current \
  && systemctl daemon-reload \
  && systemctl enable autowonder.service \
  && systemctl restart autowonder.service; then
  for attempt in \$(seq 1 60); do
    body=\$(curl --fail --silent --connect-timeout 2 --max-time 5 http://127.0.0.1:7001/checkpreload.htm 2>/dev/null || true)
    if test \"\$(readlink -f /opt/autowonder/current)\" = \"\$target\" \
      && systemctl is-active --quiet autowonder.service \
      && ss -ltnH \"sport = :7001\" | grep -q . \
      && test \"\$body\" = success \
      && curl --fail --silent --connect-timeout 2 --max-time 5 http://127.0.0.1:7001/api/platform/branding/public >/dev/null; then
      test \"\$(sha256sum /etc/autowonder/autowonder.env | cut -d ' ' -f 1)\" = '$expected_env' || { echo 'installed environment checkpoint mismatch' >&2; exit 1; }
      printf 'ROLLING_STATUS=passed\\nPREVIOUS_RELEASE=%s\\nACTIVE_RELEASE=%s\\n' \"\$previous\" \"\$target\"
      exit 0
    fi
    sleep 2
  done
fi
printf 'ROLLING_STATUS=failed\\nPREVIOUS_RELEASE=%s\\nACTIVE_RELEASE=%s\\nRESOLUTION_REQUIRED=human-confirmation\\n' \"\$previous\" \"\$(readlink -f /opt/autowonder/current 2>/dev/null || true)\"
exit 0")
      invocation=$(jq -r '.invocationId' <<<"$result")
      output=$(jq -r '.output' <<<"$result")
      rollout_status=$(sed -n 's/^ROLLING_STATUS=//p' <<<"$output" | tail -1)
      previous=$(sed -n 's/^PREVIOUS_RELEASE=//p' <<<"$output" | tail -1)
      resolution_required=$(sed -n 's/^RESOLUTION_REQUIRED=//p' <<<"$output" | tail -1)
      [[ "$rollout_status" == passed || "$rollout_status" == failed ]] || die "rolling upgrade result is invalid"
      invocation_json=$(jq --arg id "$invocation" '. + [$id]' <<<"$invocation_json")
      node_json=$(jq --arg id "$invocation" --arg instance "$instance" --arg previous "$previous" --arg status "$rollout_status" --arg resolution "$resolution_required" \
        'map(select(.instanceId != $instance)) + [{instanceId:$instance,invocationId:$id,previousRelease:$previous,status:$status,resolutionRequired:(if $resolution == "" then null else $resolution end)}]' <<<"$node_json")
      atomic_jq "$manifest" --argjson ids "$invocation_json" --argjson nodes "$node_json" --arg status "$rollout_status" \
        '.rollingUpgrade={status:$status,planFingerprint:.upgrade.planFingerprint,invocationIds:$ids,nodes:$nodes,nodeOrder:"sequential",targetCommit:.repositoryCommit} | .phase="application" | .status=(if $status == "passed" then "running" else "failed" end)'
      [[ "$rollout_status" == passed ]] || die "node activation failed; stopped without remediation; read-only diagnosis and explicit human confirmation are required"
    done
    atomic_jq "$manifest" --argjson ids "$invocation_json" --argjson nodes "$node_json" \
      '.rollingUpgrade={status:"passed",planFingerprint:.upgrade.planFingerprint,invocationIds:$ids,nodes:$nodes,nodeOrder:"sequential",targetCommit:.repositoryCommit} |
       (if .deployment.activeReleaseBaseline.releaseId == .upgrade.fromCommit and .upgrade.previousReleaseBaseline == null
        then .upgrade.previousReleaseBaseline=.deployment.activeReleaseBaseline else . end) |
       .deployment.activeReleaseBaseline={releaseId:.repositoryCommit,releaseVersion:.releaseVersion,source:.source,artifacts:.artifacts} |
       (if .localContext.candidateEnvFile != null then
          (if .localContext.previousActiveEnvFile == null then .localContext.previousActiveEnvFile=.localContext.activeEnvFile else . end) |
          .localContext.activeEnvFile=.localContext.candidateEnvFile else . end) |
       .deployment.activeCommit=.repositoryCommit | .deployment.acceptedCommit=.repositoryCommit |
       (if (.upgrade.sourceRepositoryUrl // "") != "" then .repositoryUrl=.upgrade.sourceRepositoryUrl else . end) |
       .deployment.acceptedAt=(now|todateiso8601) | .upgradeInventory.status="stale" |
       .acceptance={health:"passed",ecsLocalHealth:"passed"} | .phase="acceptance" | .status="accepted"'
    ;;
  rolling-start)
    base_url=$(jq -er '.applicationBaseUrl // empty' "$manifest") || die "applicationBaseUrl missing"
    alb_id=$(jq -er '.resources.alb_id // empty' "$manifest") || die "ALB ID is required for DNS-independent rolling checks"
    listeners_file=$(mktemp); TEMP_FILES+=("$listeners_file"); chmod 600 "$listeners_file"
    aliyun_cli alb ListListeners --region "$region" --MaxResults 100 >"$listeners_file" || die "ALB listener inventory failed"
    listener_id=$(jq -er --arg alb "$alb_id" '[.Listeners[] | select(.LoadBalancerId == $alb and .ListenerProtocol == "HTTP") | .ListenerId] | if length == 1 then .[0] else empty end' "$listeners_file") || die "exactly one HTTP listener is required"
    activation_instances=()
    while IFS= read -r instance; do activation_instances+=("$instance"); done < <(jq -r '(.scaling.pendingInstanceIds // [])[]' "$manifest")
    if ((${#activation_instances[@]} == 0)); then activation_instances=("${instances[@]}"); fi
    for instance in "${activation_instances[@]}"; do
      jq -e --arg id "$instance" '(.resources.ecs_instance_ids // .resources.ecsInstanceIds) | [.[]] | index($id) != null' "$manifest" >/dev/null \
        || die "pending scale-out node is absent from current ECS inventory"
    done
    invocation_json='[]'
    for instance in "${activation_instances[@]}"; do
      result=$(run_cloud "$instance" 'set -euo pipefail
systemctl enable --now autowonder.service
for attempt in $(seq 1 60); do
  body=$(curl --fail --silent --connect-timeout 2 --max-time 5 http://127.0.0.1:7001/checkpreload.htm 2>/dev/null || true)
  if systemctl is-active --quiet autowonder.service \
    && ss -ltnH "sport = :7001" | grep -q . \
    && [ "$body" = success ] \
    && curl --fail --silent --connect-timeout 2 --max-time 5 http://127.0.0.1:7001/api/platform/branding/public >/dev/null; then
    exit 0
  fi
  sleep 2
done
exit 1')
      invocation_json=$(jq --arg id "$(jq -r '.invocationId' <<<"$result")" '. + [$id]' <<<"$invocation_json")
      alb_healthy=false
      for attempt in $(seq 1 18); do
        health_file=$(mktemp); TEMP_FILES+=("$health_file"); chmod 600 "$health_file"
        if aliyun_cli alb GetListenerHealthStatus --region "$region" --ListenerId "$listener_id" >"$health_file" \
          && jq -e '.ListenerHealthStatus | length > 0 and all(.[]; all(.ServerGroupInfos[]?; ((.NonNormalServers // []) | length) == 0))' "$health_file" >/dev/null; then
          alb_healthy=true; break
        fi
        sleep 10
      done
      [[ "$alb_healthy" == true ]] || die "ALB listener health did not converge after node activation"
    done
    activated_json=$(printf '%s\n' "${activation_instances[@]}" | jq -Rsc 'split("\n") | map(select(length > 0))')
    atomic_jq "$manifest" --argjson ids "$invocation_json" --argjson activated "$activated_json" \
      '.rollingStart={status:"passed",invocationIds:$ids,nodeOrder:"sequential"}
       | .scaling.configuredInstanceIds=(((.scaling.configuredInstanceIds // []) + $activated) | unique)
       | .scaling.pendingInstanceIds=[]
       | .scaling.lastReconciledAt=(now|todateiso8601)
       | .scaling.lastEnvironmentSha256=(.runtimeConfig.envSha256 // .deployment.lastRun.envSha256 // null)
       | .deployment.activeCommit=.repositoryCommit | .phase="application" | .status="ready"'
    ;;
  business-init)
    require_command openssl
    jq -e '.applicationBaseUrl | type == "string" and length > 0' "$manifest" >/dev/null || die "applicationBaseUrl missing"
    handoff_file=${handoff_file:-"$(dirname "$manifest")/.autowonder-admin-handoff.json"}
    if [[ $(jq -r '.business.adminCreated // false' "$manifest") != true ]]; then
      private_key=$(mktemp); public_key=$(mktemp); TEMP_FILES+=("$private_key" "$public_key"); chmod 600 "$private_key" "$public_key"
      openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out "$private_key" >/dev/null 2>&1
      openssl pkey -in "$private_key" -pubout -out "$public_key" >/dev/null 2>&1
      public_key_b64=$(base64 <"$public_key" | tr -d '\r\n')
      deployment_b64=$(printf '%s' "$(json_string "$manifest" '.deploymentId')" | base64 | tr -d '\r\n')
      admin_script=$(cat "$SCRIPT_DIR/admin-init.sh")
      result=$(run_cloud "${instances[0]}" "set -euo pipefail
public_key_b64='$public_key_b64'
deployment_b64='$deployment_b64'
credential_file=/etc/autowonder/admin-bootstrap.json
$admin_script")
      output=$(jq -r '.output' <<<"$result")
      [[ "$output" == *BUSINESS_STATUS=passed* ]] || die "business initialization failed"
      ciphertext=$(sed -n 's/^HANDOFF_CIPHERTEXT=//p' <<<"$output" | tail -1)
      [[ "$ciphertext" =~ ^[A-Za-z0-9+/]+={0,2}$ ]] || die "encrypted administrator handoff is invalid"
      handoff_tmp=$(mktemp "${handoff_file}.tmp.XXXXXX"); TEMP_FILES+=("$handoff_tmp"); chmod 600 "$handoff_tmp"
      printf '%s' "$ciphertext" | decode_b64 | openssl pkeyutl -decrypt -inkey "$private_key" -pkeyopt rsa_padding_mode:oaep -pkeyopt rsa_oaep_md:sha256 >"$handoff_tmp"
      jq -e '.username == "admin" and (.password | type == "string" and length >= 20)' "$handoff_tmp" >/dev/null || die "decrypted administrator handoff is invalid"
      mv -f -- "$handoff_tmp" "$handoff_file"; chmod 600 "$handoff_file"
      unset ciphertext deployment_b64 admin_script output public_key_b64 result
      atomic_jq "$manifest" '.business.adminCreated=true'
    else
      require_file "$handoff_file"; require_mode_600 "$handoff_file"
    fi
    atomic_jq "$manifest" '.phase="business-init" | .status="initialized" | .business.status="passed"'
    ;;
  acceptance)
    if [[ "$operation_scope" == upgrade ]]; then
      require_upgrade_acceptance_state "$manifest"
      atomic_jq "$manifest" '
        .acceptance={health:"passed",ecsLocalHealth:"passed"} |
        .phase="acceptance" | .status="accepted" |
        .deployment.acceptedCommit=.repositoryCommit |
        .deployment.acceptedAt=(.deployment.acceptedAt // (now|todateiso8601))'
      exit 0
    fi
    jq -e '.applicationBaseUrl | type == "string" and length > 0' "$manifest" >/dev/null || die "applicationBaseUrl missing"
    if [[ "$operation_scope" == deployment ]]; then
      public_ips=()
      while IFS= read -r public_ip; do public_ips+=("$public_ip"); done < <(jq -er '(.resources.alb_public_ipv4_addresses // .resources.albPublicIpv4Addresses) | unique[]' "$manifest")
      ((${#public_ips[@]} == 2)) || die "deployment acceptance requires exactly two distinct ALB public IPv4 addresses"
      for public_ip in "${public_ips[@]}"; do
        [[ "$public_ip" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]] || die "invalid ALB public IPv4 address"
        IFS=. read -r octet_a octet_b octet_c octet_d <<<"$public_ip"
        ((10#$octet_a <= 255 && 10#$octet_b <= 255 && 10#$octet_c <= 255 && 10#$octet_d <= 255)) || die "invalid ALB public IPv4 address"
        [[ $(curl --fail --silent --connect-timeout 5 --max-time 10 "http://$public_ip/checkpreload.htm") == success ]] || \
          die "ALB public IPv4 health check failed"
      done
      atomic_jq "$manifest" '
        .acceptance=((.acceptance // {}) + {health:"passed",albPublicIpv4Health:"passed"}) |
        .phase="acceptance" | .status="accepted" |
        .deployment.acceptedCommit=.repositoryCommit |
        .deployment.acceptedAt=(now|todateiso8601)'
      exit 0
    fi
    basic=$(run_cloud "${instances[0]}" 'set -euo pipefail
test "$(curl --fail --silent --connect-timeout 5 --max-time 10 http://127.0.0.1:7001/checkpreload.htm)" = success
curl --fail --silent --connect-timeout 5 --max-time 10 http://127.0.0.1:7001/api/platform/branding/public >/dev/null
capabilities=$(mktemp); trap '\''rm -f -- "$capabilities"'\'' EXIT
curl --fail --silent http://127.0.0.1:7001/api/integrations/capabilities >"$capabilities"
jq -e '\''[.aoneEnabled, .data.aoneEnabled] | any(. == false)'\'' "$capabilities" >/dev/null
printf '\''BASIC_ACCEPTANCE=passed\n'\''')
    [[ $(jq -r '.output' <<<"$basic") == *BASIC_ACCEPTANCE=passed* ]] || die "node-local basic acceptance failed"
    protocol=$(jq -r '.ingressScenario' "$manifest")
    tls=false
    if [[ "$protocol" == domain-with-certificate ]]; then
      alb_id=$(jq -er '.resources.alb_id // empty' "$manifest") || die "ALB ID missing for TLS acceptance"
      listeners_file=$(mktemp); TEMP_FILES+=("$listeners_file"); chmod 600 "$listeners_file"
      aliyun_cli alb ListListeners --region "$region" --MaxResults 100 >"$listeners_file" || die "ALB listener inventory failed"
      expected_certificate=$(jq -er '.tls.certificateId // empty' "$manifest") || die "certificate ID missing for TLS acceptance"
      https_listener=$(jq -er --arg alb "$alb_id" '[.Listeners[] | select(.LoadBalancerId == $alb and .ListenerProtocol == "HTTPS") | .ListenerId] | if length == 1 then .[0] else empty end' "$listeners_file") || die "exactly one HTTPS listener is required"
      listener_file=$(mktemp); TEMP_FILES+=("$listener_file"); chmod 600 "$listener_file"
      aliyun_cli alb GetListenerAttribute --region "$region" --ListenerId "$https_listener" >"$listener_file" || die "HTTPS listener lookup failed"
      jq -e --arg certificate "$expected_certificate" '.ListenerPort == 443 and (([.Certificates[]?.CertificateId] | index($certificate)) != null)' "$listener_file" >/dev/null || die "HTTPS listener certificate binding is invalid"
      tls=true
    fi
    runtime_status=$(jq -r '.acceptance.runtimeWebSocket // "pending"' "$manifest")
    if [[ -n ${AUTOWONDER_RUNTIME_PROBE:-} ]]; then require_file "$AUTOWONDER_RUNTIME_PROBE"; "$AUTOWONDER_RUNTIME_PROBE" "$manifest"; runtime_status=passed; fi
    evidence='{}'
    if [[ -n "$acceptance_evidence" ]]; then
      require_file "$acceptance_evidence"; require_mode_600 "$acceptance_evidence"; json_validate "$acceptance_evidence"; reject_secret_keys "$acceptance_evidence"
      jq -e '
        type == "object" and
        ([keys[] | select(. != "databasePersistence" and . != "redisPersistence" and . != "ossApplicationPath" and . != "encryptedCredentialRestart" and . != "slsThreeStores" and . != "rollingRestart" and . != "ecsReboot" and . != "runtimeWebSocket" and . != "tags" and . != "secretLogScan")] | length == 0) and
        all(.[]; . == "passed" or . == "failed" or . == "degraded" or . == "pending")
      ' "$acceptance_evidence" >/dev/null || die "acceptance evidence contains unsupported checks or statuses"
      evidence=$(jq -c . "$acceptance_evidence")
    fi
    atomic_jq "$manifest" --arg runtime "$runtime_status" --argjson tls "$tls" --argjson evidence "$evidence" '
      ({health:"pending",capabilities:"pending",databasePersistence:"pending",redisPersistence:"pending",ossApplicationPath:"pending",encryptedCredentialRestart:"pending",slsThreeStores:"pending",rollingRestart:"pending",ecsReboot:"pending",runtimeWebSocket:"pending",tags:"pending",secretLogScan:"pending",tlsAccepted:false} + (.acceptance // {}) + $evidence + {health:"passed",capabilities:"passed",runtimeWebSocket:($evidence.runtimeWebSocket // $runtime),tlsAccepted:$tls}) as $checks |
      .acceptance=$checks |
      .phase="acceptance" |
      .status=(
        [.acceptance | to_entries[] | select(.key != "tlsAccepted") | .value] as $statuses |
        if any($statuses[]; . == "failed" or . == "degraded") then "failed"
        elif all($statuses[]; . == "passed") then "accepted"
        else "partial" end
      ) |
      if .status == "accepted" then
        .deployment.acceptedCommit=.repositoryCommit | .deployment.acceptedAt=(now|todateiso8601)
      else . end'
    ;;
  handoff)
    handoff_file=${handoff_file:-"$(dirname "$manifest")/.autowonder-admin-handoff.json"}
    if [[ "$confirm_received" == true ]]; then
      if [[ -f "$handoff_file" ]]; then
        require_mode_600 "$handoff_file"
        rm -f -- "$handoff_file"
        atomic_jq "$manifest" '.business.handoffConfirmed=true | .business.handoffFileRemoved=true'
      else
        jq -e '.business.handoffConfirmed == true and .business.handoffFileRemoved == true' "$manifest" >/dev/null || die "handoff file is missing before receipt confirmation"
      fi
      log "administrator credential receipt confirmed; temporary handoff file removed"
    else
      require_file "$handoff_file"; require_mode_600 "$handoff_file"
      [[ $(jq -r '.business.handoffDisplayed // false' "$manifest") != true ]] || die "administrator credentials were already displayed"
      printf 'Username: %s\nPassword: %s\nRotate this password immediately, then confirm receipt to remove the handoff file.\n' \
        "$(jq -r '.username' "$handoff_file")" "$(jq -r '.password' "$handoff_file")"
      atomic_jq "$manifest" '.business.handoffDisplayed=true'
    fi
    ;;
  *) die "unsupported initialization subcommand";;
esac
