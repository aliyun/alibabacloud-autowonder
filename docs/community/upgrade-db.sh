#!/bin/sh
# Apply the migration scripts in docs/migration/ that the database has not
# recorded in autowonder_schema_history. The server is stopped first and a
# backup is written to docs/community/backups/ before the first script runs.
#
# build.sh runs this before it starts the new image. Options:
#   --baseline <tag|commit>   the database predates this script and has no
#                             history: record the scripts of that version as
#                             applied, because its schema file contains them
#   --allow-destructive       also apply scripts with DROP, TRUNCATE or RENAME
#   --restore <backup file>   put the database back to a backup
set -eu

die() { echo "upgrade-db.sh: $*" >&2; exit 1; }

baseline_ref=
allow_destructive=
restore=
while [ $# -gt 0 ]; do
  case $1 in
    --baseline) [ $# -ge 2 ] || die '--baseline needs a tag or commit'; baseline_ref=$2; shift 2 ;;
    --allow-destructive) allow_destructive=1; shift ;;
    --restore) [ $# -ge 2 ] || die '--restore needs a backup file'; restore=$2; shift 2 ;;
    *) die "unknown option: $1" ;;
  esac
done
[ -z "$restore" ] || [ -f "$restore" ] || die "backup not found: $restore"

cd "$(dirname "$0")/../.."
. docs/community/compose.sh

# Pinned old->new SHA-256 pairs for the reviewed comment-only migration translation
# (canonical copy: skills/upgrading-autowonder-on-alibaba-cloud/scripts/
# migration_translation_checksums.json; contract-tested). Only these exact pairs
# may reconcile an already-applied ledger row; anything else still fails closed.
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
V130__agent_tags.sql 942f3aafcc3fda5bfeb9954d2fb69b3e474834290a5cf5a8345fe4664b397de5 cc1c78a21b65a0dae66eb3a62731d2248f0f27d9ade551584e2f470bec02d42b'
start_server='docker compose -f docs/community/docker-compose.yml up -d --wait'
if [ "${AUTOWONDER_DEPLOYMENT:-}" = local-s3 ]; then
  start_server='docs/community/local-s3.sh up -d --wait'
fi
tmp_dir=$(mktemp -d)
trap 'rm -rf "$tmp_dir"' EXIT
plan="$tmp_dir/plan"
# The autowonder user is autowonder@% and cannot connect through the socket.
db() {
  compose exec -T mysql sh -c 'MYSQL_PWD="$MYSQL_PASSWORD" exec mysql --default-character-set=utf8mb4 --protocol=tcp -h127.0.0.1 --batch --skip-column-names -uautowonder autowonder'
}
sha() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | cut -d ' ' -f1
  else openssl dgst -sha256 "$1" | awk '{print $NF}'; fi
}
ensure_history() {
  db <<'SQL'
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
}
# --no-recreate keeps the container an older checkout created, so a running
# server keeps its database. Such a container still has the socket healthcheck,
# which passes while the socket-only server of a first start imports the schema,
# so wait for TCP as well.
start_mysql() {
  compose up -d --no-recreate --wait --wait-timeout 180 mysql >/dev/null
  tries=0
  until printf 'SELECT 1\n' | db >/dev/null 2>&1; do
    tries=$((tries + 1))
    [ "$tries" -lt 60 ] || die 'MySQL is running but does not accept connections.'
    sleep 2
  done
}
# Tables that a schema file defines and the database lacks, one per line.
schema_tables() {
  sed -nE 's/^CREATE TABLE( IF NOT EXISTS)? `?([A-Za-z0-9_]+)`? .*/\2/p' "$1" |
    tr '[:upper:]' '[:lower:]' | LC_ALL=C sort -u >"$tmp_dir/schema-tables"
}
db_tables() {
  db >"$tmp_dir/actual-tables" <<'SQL'
SELECT table_name FROM information_schema.tables
WHERE table_schema = DATABASE() AND table_type = 'BASE TABLE';
SQL
  tr '[:upper:]' '[:lower:]' <"$tmp_dir/actual-tables" | LC_ALL=C sort -u >"$tmp_dir/db-tables"
}
# Tables that a schema file defines and the database lacks, one per line.
missing_tables() {
  schema_tables "$1"
  db_tables
  comm -23 "$tmp_dir/schema-tables" "$tmp_dir/db-tables"
}
report_missing_tables() {
  missing=$(paste -sd, -)
  [ -z "$missing" ] || die "the database lacks tables that $1 defines: $missing. $2"
}
# Same rule as scripts/migration_policy.py of the deployment Skill: comments
# and DROP INDEX/KEY do not count. plan-upgrade.sh of the same Skill is
# stricter and counts both as destructive.
destructive() {
  sed -E -e 's/--.*$//' -e 's/#.*$//' -e 's/[Dd][Rr][Oo][Pp][[:space:]]+(INDEX|KEY)[[:space:]]*[`[:alnum:]_]+//g' "$1" |
    grep -Eiq '(^|[^A-Za-z0-9_])(DROP|TRUNCATE|RENAME)([^A-Za-z0-9_]|$)'
}

if [ -n "$restore" ]; then
  start_mysql
  compose stop autowonder 2>/dev/null || true
  # Dropping the tables below is safe only when the backup is complete.
  grep -q '^-- Dump completed' "$restore" || die "not a complete mysqldump file: $restore"
  # The dump replaces only the tables it contains, so tables that a failed
  # migration created would otherwise survive next to the restored history.
  db >"$tmp_dir/drop-tables.sql" <<'SQL'
SELECT CONCAT('DROP TABLE IF EXISTS `', table_name, '`;')
FROM information_schema.tables
WHERE table_schema = DATABASE() AND table_type = 'BASE TABLE';
SQL
  { echo 'SET foreign_key_checks = 0;'; cat "$tmp_dir/drop-tables.sql"; } | db
  db < "$(cd "$(dirname "$restore")" && pwd)/$(basename "$restore")"
  schema_tables "$restore"
  db_tables
  [ -z "$(comm -3 "$tmp_dir/schema-tables" "$tmp_dir/db-tables")" ] ||
    die "the restored database does not match the tables of $restore"
  echo "Restored $restore. Start the image that matches it with AUTOWONDER_IMAGE_TAG=<tag> $start_server"
  exit 0
fi

start_mysql
has_history=$(db <<'SQL'
SELECT COUNT(*) FROM information_schema.tables
WHERE table_schema = DATABASE() AND table_name = 'autowonder_schema_history';
SQL
)
if [ "$has_history" = 0 ]; then
  [ -n "$baseline_ref" ] || die "this database has no migration history, so it was created before upgrade-db.sh existed. Run again with --baseline <tag or commit> naming the version whose checkout created it, for example --baseline 1.4.1"
  commit=$(git rev-parse --verify --quiet "$baseline_ref^{commit}") || die "not a tag or commit: $baseline_ref"
  git show "$commit:docs/autowonder-schema.sql" >"$tmp_dir/baseline-schema.sql" 2>/dev/null
  [ -s "$tmp_dir/baseline-schema.sql" ] || die "cannot read the schema of $baseline_ref"
  # A baseline that is newer than the version which created the database
  # would record scripts as applied that never ran.
  missing_tables "$tmp_dir/baseline-schema.sql" |
    report_missing_tables "$baseline_ref" "Name the version whose checkout created the database."
  ensure_history
  for path in $(git ls-tree --name-only "$commit" docs/migration/ | grep '/V.*\.sql$'); do
    name=${path##*/}
    version=$(printf '%s' "${name#V}" | sed 's/__.*$//; s/^0*//')
    db <<SQL
INSERT INTO autowonder_schema_history (migration_version, filename, checksum, source_commit, execution_ms, success)
VALUES ($version, '$name', '$(git show "$commit:$path" | sha /dev/stdin)', '', 0, 1);
SQL
  done
  echo "Recorded the migrations of $baseline_ref as applied. Continue only if the database was created from that version."
fi

history=$(db <<'SQL'
SELECT migration_version, checksum, success FROM autowonder_schema_history;
SQL
)
commit=$(git rev-parse HEAD 2>/dev/null || true)
[ ${#commit} = 40 ] || commit=
: >"$plan"
for file in docs/migration/V*.sql; do
  name=${file##*/}
  echo "$name" | grep -Eq '^V[0-9]+__[a-z0-9]+(_[a-z0-9]+)*\.sql$' || die "not a migration file name: $name"
  version=$(printf '%s' "${name#V}" | sed 's/__.*$//; s/^0*//')
  checksum=$(sha "$file")
  row=$(printf '%s\n' "$history" | awk -v v="$version" '$1 == v { print $2, $3 }')
  if [ -n "$row" ]; then
    recorded=${row%% *}
    if [ "$recorded" != "$checksum" ] && [ "${row##* }" = 1 ] &&
        printf '%s\n' "$translation_checksums" | grep -Fqx "$name $recorded $checksum"; then
      # Comment-only translation: rewrite the applied row to the reviewed new checksum.
      db <<SQL
UPDATE autowonder_schema_history SET checksum = '$checksum' WHERE migration_version = $version AND checksum = '$recorded' AND success = 1;
SQL
      row="$checksum 1"
    fi
    [ "${row%% *}" = "$checksum" ] || die "$name differs from the recorded checksum. Published migrations must not change."
    [ "${row##* }" = 1 ] || die "$name failed on an earlier run. Restore a backup with --restore, or drop its row from autowonder_schema_history once the database has been repaired."
    continue
  fi
  flag=
  case $name in V075__unify_status_kanban.sql) die "$name has manual steps in its header and cannot be applied here. Apply it by hand as its header describes, then record it in autowonder_schema_history." ;; esac
  destructive "$file" && flag=d
  echo "$version $name $checksum $flag" >> "$plan"
done
sort -n "$plan" -o "$plan"

count=$(wc -l < "$plan" | tr -d ' ')
if [ "$count" -gt 0 ]; then
  echo "Migrations to apply, in this order:"
  while read -r version name checksum flag; do
    echo "  $version  $name$( [ "$flag" = d ] && echo '  (destructive)')"
  done < "$plan"
  if grep -q ' d$' "$plan" && [ -z "$allow_destructive" ]; then
    die "a migration with DROP, TRUNCATE or RENAME statements needs --allow-destructive."
  fi

  compose stop autowonder 2>/dev/null || true
  mkdir -p docs/community/backups
  backup=docs/community/backups/autowonder-$(date +%Y%m%d-%H%M%S).sql
  if ! compose exec -T mysql sh -c 'MYSQL_PWD="$MYSQL_PASSWORD" exec mysqldump --default-character-set=utf8mb4 --single-transaction --quick --no-tablespaces --set-gtid-purged=OFF --hex-blob -uautowonder autowonder' > "$backup.partial"; then
    rm -f "$backup.partial"
    die "the database backup failed; no migration was applied."
  fi
  mv "$backup.partial" "$backup"
  for old in $(ls -t docs/community/backups/autowonder-*.sql | tail -n +6); do rm -f "$old"; done

  while read -r version name checksum flag; do
    started=$(date +%s)
    if db < "docs/migration/$name"; then
      db <<SQL
INSERT INTO autowonder_schema_history (migration_version, filename, checksum, source_commit, execution_ms, success)
VALUES ($version, '$name', '$checksum', '$commit', $(( ($(date +%s) - started) * 1000 )), 1);
SQL
      echo "applied $name"
    else
      db <<SQL || true
INSERT INTO autowonder_schema_history (migration_version, filename, checksum, source_commit, execution_ms, success, error_message)
VALUES ($version, '$name', '$checksum', '$commit', $(( ($(date +%s) - started) * 1000 )), 0, 'migration command failed')
ON DUPLICATE KEY UPDATE success = 0, error_message = 'migration command failed';
SQL
      die "$name failed and stopped the upgrade. MySQL cannot roll back DDL, so to go back run docs/community/upgrade-db.sh --restore $backup and start the previous image. To retry instead, repair the database and delete the row of $name from autowonder_schema_history."
    fi
  done < "$plan"
else
  echo "No new migration scripts."
fi

db < docs/autowonder-community-templates.sql
echo "System squad templates are in place."
hint="Report this database before upgrading it again."
[ "$count" -eq 0 ] || hint="Restore the backup taken before this run and report the failed upgrade."
missing_tables docs/autowonder-schema.sql | report_missing_tables docs/autowonder-schema.sql "$hint"
[ "$count" -gt 0 ] || exit 0
echo "Migrations applied. Start the server with $start_server."
