"""Linux payload submitted by the native Windows upgrade adapter.

Only the base64 request is substituted by the control host. Never emit the request,
credentials, signed URLs, SQL content, or raw subprocess errors.
"""
import base64
import hashlib
import json
import os
from pathlib import Path
import pwd
import grp
import re
import select
import shutil
import subprocess
import sys
import tarfile
import tempfile
import time
from urllib.parse import urlsplit

REQUEST = json.loads(base64.b64decode("@@REQUEST@@"))
APP = Path("/opt/autowonder").resolve()
ENV = Path("/etc/autowonder/autowonder.env")
UNIT = Path("/etc/systemd/system/autowonder.service")
BACKUP = APP / "upgrade-rollback-backup.tar.gz"
os.umask(0o077)


# Pinned old->new SHA-256 pairs for the reviewed comment-only migration translation.
# Each pair differs only in SQL comments / COMMENT metadata / display-only audit text;
# executable statements are unchanged. Used solely to reconcile an already-applied
# ledger row (success=1) from the pre-translation checksum to the translated one.
TRANSLATION_CHECKSUMS = {
    "V036__user_account_deactivation.sql": ("9f4fa73e3c35589c5dda29475b082c2c7f15bcd6ff2729d993fcecc769bc3b52", "7098ffc8544d1a98bacbce91cb47a2385ceab7bbfb9839e015075963efd3bd3e"),
    "V038__external_workitem_collaboration.sql": ("683274b479897d3fae9d74c44635ec09fd130a658aef1874943d39086fc88087", "001c4328d34ec024843fb1b5a19e98edfe587a986ac6cfc1e2bb4c5819721073"),
    "V040__sdlc_step_release_soft_deleted_order.sql": ("f25a701919bfa65cd41eeba328975780e3c3359c43d8f65e5fc7a7ff8d2f3482", "cf9874bf86c04769c647a6c55b99d349921e3ac52b4bbbf574853514774b0c8a"),
    "V044__workitem_scheduled_start_and_tags.sql": ("d008ed17f6e51750ab11460735a2018ca5ab30e2d31a8cdfb511ff65ca7d674a", "055fe93e636e2c3642f875d56e5b4cef25cbb686f0f4b4eb360150982db1a7c0"),
    "V045__workitem_scheduled_start_triggered_at.sql": ("2e06860275cbc0a5135098828d5d32a7962878d3287cd673fca53200a9cdcec3", "33566b6cddbedebf9b6cb15fb446cefe6fc8c9e99a02a9ddd3e58edaf7a6436a"),
    "V047__skill_soft_delete_release_unique_name.sql": ("3f3effe204d2ace4e0011b26996a463461916c82b678386152d1fd8878f3499b", "30b471b1b08207ee570ea9a4fad5b9a3c7c9bcf02d5fb18174018ff0374b4581"),
    "V048__workspace_access_request.sql": ("3bc98254b0d5ede136ad1c793fa4d2b1aacee80d84179daf8afca91d7dc5b8de", "c736f236970982d39f9d3f630f058bf75dd16f6ba34ba00845f866a4bd26e18c"),
    "V049__conversation_elicitation.sql": ("d4bd379a7851e3f285ccec48d549479d33f70436a64e3326325d8a50d82e6672", "789685d093ee2f941cc862aaed592294d6ccf99d5ba10c128fa99a4b8834f634"),
    "V050__user_is_admin.sql": ("de109c6aaf48dc9eb2eb442f61c248be18cfecc2d78562bdcb2ce8545a5ce4b5", "a369c86ac5d9de92fe6705e7bd89b977f739a6ce545856b00c65e5031e08aa4a"),
    "V051__org_recycle_bin.sql": ("96818d11f492f3c4c23cd4bb0baf03fb65d1cf04b6a1d06288122ba96f5e534a", "bda3c0933ed1a9ed610dbd2ae3429840cdf43eea1f410213f6dc1de14737e0bd"),
    "V052__aone_comment_cursor_sync.sql": ("e78033c3f137f224f2240e045601bd62da06918d0a0e82255cf6d383ad459dcd", "37dcd9c811731d9fd9abe0b6d14cb8d184d6d037d5f94bd551c7017062542077"),
    "V053__aone_comment_poll_watermark.sql": ("c3beaa82d2cd35b45cf620dbf9314b97fcf2b7f5202cff759c829c78bee04537", "2a83d9f15151183689c76d8a63fa19a85e0882e90143b430c81b770a3a69799e"),
    "V054__workitem_watcher.sql": ("2322dffe420aea4d1b2b656bff0b99439738a1103cf76a41305a046dfe929640", "16fd073c0813e444e6ead1d4dec3c48fc65b7e6f5439e5f6eb55d0447e56b366"),
    "V055__agent_kind_platform.sql": ("5be621f2311206969b26cd67d52a2f46410d30fd39630cf1007c4f6a46f30807", "26e89eb172d635821cf49b6739d300e1e8345c9b30b5a14f07958b563b5e9fa8"),
    "V056__executor_launch_config.sql": ("ee677a1d20f73fbc3731f5419c04d56ad91605d73217bdc0277f95a8ab3c8b47", "78dd2aa5fedbbb6216f3e6007a665f258d76b34b9ad240164ed0ccd5d4a1b0f2"),
    "V057__project_backup.sql": ("b9537fdf935fcc149e9d956c564bdceeaab9b5e15cf40fa5f01e18d50a5f7fce", "3489af03fc97e1651e834aaf8cb2e168a06127d6375eb3ffff85226ecad74282"),
    "V058__squad_debug_log.sql": ("9fd01ed50c0e95c9fdfd4133430330da64aef49c732de63450c483f448a168b0", "aaf41cc469fee550fe2266548c59fea2658aba1f5d0a10adeb954dd9ea245bb3"),
    "V060__feishu_agent_conversation.sql": ("192c8756dcb3240c1da3060664cbf3d386c387204949ef17f53ac0b7f01ab2cf", "8243a273a0acdef79d2bb57909c12cd66e8c4c9558c22bacde988e60f1d1a3c3"),
    "V061__executor_last_started_at.sql": ("a8c0aa04564b3b366e4d32e9b09527fa25e6c7a1b0aaa001ffeb2ff599df264a", "f92f29d0ebad7b6cf18ebe250e1876435586816806d358f8e0370bef3f57fcaf"),
    "V062__platform_chief_conversation.sql": ("425c59f564de194ef575423ae04ad578a218b6dec70d1b072c9f557077a76fd9", "5662d5f205e26d0c18c9d62b7c47169d6d8dee33376abe834a08f185d6bf1802"),
    "V064__executor_update_task.sql": ("f5a4baaff1ce329e90f88fc6f9686c436f3f739e876af61cc731d66f138718f4", "80940e96dcfeedc58bf8d6eb48cc7d25480b2522c8af6f5489a91492fcb917d8"),
    "V066__user_setting.sql": ("3bd4a59d3a60d14177b8e296e3f6d242eb99df6376133bc660440a08b6d1225c", "2aaf449b38822b8b3dc5124f83e889ea18ece514d1f5e68a762ea61b12e62d34"),
    "V067__platform_admin_init.sql": ("e7469d3707ff4d0957f00eb2a9f8cc9ac0c9691f2cca3bb8853431d1bca4c42c", "c8b515cd0d2214006531ec3667f167713de3eee80e635228edcf2f635b83b9d7"),
    "V068__skill_category.sql": ("a6ae396926921ae052c98362a1b8c3aa1dc073d5a8794a7d909ad11d4d812bad", "ae85e315026fde7d16ecda2c9eff6042b8df46bb0f11f8a1bbed8a768d6a008b"),
    "V069__workspace_environment_variables.sql": ("8129d0ba80a49bd7e237649a53d9bfb397a2413545cdac7e89ea0f42621266d7", "a74f2e95a20e527b76b9fd44910e69160c3c6e54dc878ef711473d2805696798"),
    "V071__external_artifact_share.sql": ("59e0ac5db9ad89047df0f9b78361e3e52374cde0d8d31a1e7038fc72b758680a", "60cea753ef9a706e3853d286ef02bae8b8f75f09a8de23c7677eaebc48e3f1d8"),
    "V072__workitem_delivery_restart.sql": ("dc4d096ad387b34898a3c2999776ed60b3af916632883cfdbe3c2a39d81894f6", "0147cd52d9df74c4468f904b81b35aef3d154518a8f414832174c9176dbbda6c"),
    "V075__unify_status_kanban.sql": ("7674a9c3ba469f8c6c224315bc7e5945809fcb931d07869bcad6b1896487f7b6", "7fddbb2ef41d841a297be928e3503574068a01ce2ed489039f4172241c60554b"),
    "V076__workitem_recycle_bin_deleted_at.sql": ("45f706f8a4079805c4da55647849e3ff2f01d04e86253b20d95db3d6c88e718a", "f0f643ec7ee98e5a97de9999e0ff26124509f592557c0f95f787b3c59a1343af"),
    "V079__workitem_comment_participation_index.sql": ("7fe7a1f3916976e774102e923f50b908fcb78dd6a0b9b24ddf5faefd25778bce", "2bbb27c7885f85d886bf6a0a1e86201e8073abcfa601049664249d42e0f472e1"),
    "V081__org_member_forbidden_domains.sql": ("deea0c9d36dd34ab5ab2f7e955973ae8d5317a6621f3903d8acf95fb5b84ee48", "210f731ffa00f4d9fc3e37632f2f5454c9ac708fb1d9d9d0d38b7fa57d2c8274"),
    "V082__workspace_roles.sql": ("19bca28a8721cfbc623fe124b5d49768b0db11a468b3461f6ac61c33aa0316d4", "c2415f307ab398d68d927ce5d0fb310f9316c3ba1c77e0e739f38e752612b572"),
    "V083__executor_last_connect_hostname.sql": ("a74d93450e6e91bbe74ebdde1df066b08c6bcf6ab4b1a0c5786c3e807022109f", "9cd37285e220d1c9690c885fe20775d8b4ae7a0a311e4cb2e3ba748a365081e4"),
    "V085__enterprise_sso_federation.sql": ("4ab4aa3ea19a790ba314928662dcdd42a30389f151556e6a2689a07529fca180", "49cbd9f9b34ad7c06f6c67a774b5154e3b1121664b38a1c3c1b6569168a3ca78"),
    "V086__squad_copy_operation.sql": ("28c9822c8348fc6e67d037f441bc2a24694e3fc0cd607c7807ac5ffabad91dd5", "65561d3aaddf7bf3bd66356b6705987c60c0c3386f46df1cd344138d4b0782a0"),
    "V087__clarification_attachment.sql": ("ce40f468e8d1b3d5c8c61e171eada9378220b2ab5ccab14ebe4b371bddba03d2", "9ab26a0fd6662cd8098cfd82cb9abfa69a183456991ca16a8c31a9e958315e8e"),
    "V088__user_logical_delete.sql": ("b1b5743f9197c5837f0321059ce4c4b8e00da123c1bd4fbb7fe18c53bcfb0156", "93dd4ad89f91b453b8bcf421bf9c94900471333cc20572b308fc762ed5154032"),
    "V089__external_workitem_identity.sql": ("db75d252e8bc32f0593f4ffd014ac9c31517e0ef49df58409337ce52cc515f44", "fa1bf0316359de0d9268c072f8588d9921e7879913f47070e54b8a67e9dc7ec4"),
    "V090__agent_conversation_usage.sql": ("bc05d0b1561374f13906a5c098a539ff414f36a3eac6ba686282cff84088fbd1", "88b49a2755d89d1e9cacabab5e62477ae4eda8c84d6b98a278b0a09d9f8afe6c"),
    "V091__dispatch_control_event.sql": ("2fd4455a41777cc62ecdac8570ad2cab1b8905e5cec1cb51c8240b7b91e89b5e", "e7f3dce94b6037fb75d7fbf4929eb7e6072df5bf99c33117a3d65c8dfefd91a9"),
    "V094__shared_group_channels.sql": ("24221b6cd243e99292f51a3448e0bf74bb470a162175f1def7bec0e4ad10dc86", "c5863bc4c2653d8bf98521c02b2dff88a9b23aec261debbb9c8ed9ff0a7671d0"),
    "V096__task_data_record.sql": ("8d7c11dbed79ab7fc08ca3ceb61a166b12d3b317cc52095224b42be87b144dc7", "82a8b8b0138663ee57bc6b06a71e20aca870989e336ef74938c3d252c02fc9ff"),
    "V100__remove_group_confirmation.sql": ("9bb7973078f7d3cb60121a37fad13744462551e92d2cfd578154a53c56d8bbef", "92058e973e091b2c1ad2bfb2cc48941854b7ef54fcbdd0bf4dc13a084f663da0"),
    "V101__agent_version_submit_note.sql": ("b02eeab9b2f606b4797ad96f8c121e1e427ad05268769436def06ff3199c3056", "3b91f5c0bee4dcad40a55bbe216e5cd3c340661895916c81b36470d5ea91d619"),
    "V102__frontend_project_probe.sql": ("e44c56d8e205d99b5426e72b1029a60d39033cff87958c32181d121434d29bfe", "d40c488eb22368986c2925f720afe984832a3930a1ef1cdd7f23e5a0ee9f0ba1"),
    "V103__workitem_duplicate_intent.sql": ("646ec6214b2c8fd2a40c44ac36788bd2af60f63fe8ecb3e310d11c187f295e2a", "1ee928080708cb3cc78f877c2abe2314fa405795709b2c3d03ff0da9ae2c9e4d"),
    "V104__prd_design_version.sql": ("1cf4ad5564549c288d533be38aaeaf931032cc21dd22216462048d463e7ae9c2", "7634c4d0dcdc78a523f2c1a351f160d6bfe23ba57f6fc998ef396d6811cdeda6"),
    "V105__workitem_duplicate_single_pass.sql": ("d446c02812196a17ff9bc2d3c9d24bdd50ae702c1f5de20644a63d81dc196aa4", "2f3302de4c8ef6c397e82c94ba42cd3b2eebbf73e559b61dae048dc644a59a9e"),
    "V106__workspace_onboarding.sql": ("fadffd0b6ff40dcf6b55422595d6d2b8930a9b24fd87f8e6d79372f03bf12a2d", "a72c1102b0ad9eb0577ba4c44d3202be9530cb4e9fdbf9688283b2a0a845bed5"),
    "V107__prd_manual_target.sql": ("9e070a1e976a8807a1cfdcc15399d1dc4187591d52bb3913acfb65eb48a40b00", "29aa773e910dd40c17fad39e9608429e1bbcbee6341b79f6567b49dc6865977c"),
    "V108__workspace_guide_progress.sql": ("fbc140097431fccbc4dc1cae34339627f9d9847de42875fe45ea7fef9f3ec067", "23465e3740551b18f27268db9d634a446629ff86d27017189349eed4d41fc932"),
    "V112__sso_login_extensions.sql": ("f46711159e93afca143670b32a0c330793b214bb8743548520f7029428523766", "d0a7743d1520282373c4c10769369d8842c1022d3f6506258f712b4977a96bf7"),
    "V113__registration_review_workspace_creation.sql": ("9e2e9db4e10184d13443843b0f4fbffa633ac237b3801383a50392a8f9f6c7a8", "5330bc3f0c3b827f71bc89d495fbbbf317b4ed059c794dd2bb3e9c9f0a47ae99"),
    "V115__system_label_keys.sql": ("821a39541ae02a536dd1d9a1211832c9e55627efe64d890884856a65af6d6de5", "716499a0f1bd65928a2064e0a9f0e64d2b6d049cd8f7644ffbb381450b8ad1e7"),
    "V116__conversation_event_display_isolation.sql": ("d3221d6342f11a8283fb8237f67b516e8410ea33b4224a72ef494a294ce0e0f2", "2cfe6de763bd417ef408e6b23e1ee070b17ad009de0774cdb825c826e285f22f"),
    "V117__email_verification.sql": ("f9548d74fddd32f92d204740b4c59d12e11ea68ff6a2cb9445d7c2550d1841c6", "0a7166580b2f958c5331c163e59bf51b474df92dc8a579bcf89e8c3063b87ce4"),
    "V120__sso_username_mapping.sql": ("a19018dd3fd43877d768887b70f3be05a29b0ee2e2403abcd682bb44e4560851", "025aba03db5421c94179df5ed91aa3756dc946ae4b01a0bd6d7d1948dd702539"),
    "V122__prd_preview_and_review.sql": ("2d935ead0f082fdd2080037a9ef7b86d7b8da09a67ad8fc075a05b174fdff380", "f3df6a6a942fe9c4ccacc1a8314eeef5821866fad47a3bc359d8cea7ced1b54b"),
    "V124__sdlc_stage_timing.sql": ("249bbbedce99ac396818733410e276b8f2003c576ea38ded5ec8c141dd2840a6", "6ea06a2e618f9455146c27b9d6f8a6cdf37ae016c35104e98405c68bd4fbbecb"),
    "V126__prd_design_review_slug.sql": ("7c59d2bcf364aee0519f21b6f0c4f8b9daf2e167c78d2c7c4d9344b0f6748037", "9bf3e976de421d360cee36bd938e27e93481902f5a7225e1cf04e48dba95b536"),
    "V127__repo_design_base.sql": ("4455794382435cae0b17bf29791d3e600bb2f3257901af35c0f5f44c4a8d00e2", "52222dc66b2b14882343ae186a009f5a611093b79480328bbfdeb1c965bcfda0"),
    "V130__agent_tags.sql": ("942f3aafcc3fda5bfeb9954d2fb69b3e474834290a5cf5a8345fe4664b397de5", "cc1c78a21b65a0dae66eb3a62731d2248f0f27d9ade551584e2f470bec02d42b"),
}


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def digest(path):
    result = hashlib.sha256()
    with open(str(path), "rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            result.update(block)
    return result.hexdigest()


def command(arguments, **kwargs):
    result = subprocess.run(arguments, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, **kwargs)
    require(result.returncode == 0, "Remote upgrade command failed")
    return result.stdout


def extract(archive, destination, prefix=None):
    with tarfile.open(str(archive), "r:gz") as package:
        members = package.getmembers()
        # POSIX seals the directory contents; Windows seals migration/ itself.
        if prefix and not any(Path(member.name).parts[:1] == (prefix,) for member in members):
            destination = destination / prefix
            prefix = None
        for member in members:
            name = Path(member.name)
            require(not name.is_absolute() and ".." not in name.parts, "Unsafe archive member")
            if prefix:
                require(name.parts and name.parts[0] == prefix, "Unexpected migration archive member")
            require(member.isfile() or member.isdir(), "Archive links are not allowed")
            target = destination / name
            if member.isdir():
                target.mkdir(parents=True, exist_ok=True)
            else:
                target.parent.mkdir(parents=True, exist_ok=True)
                with package.extractfile(member) as source, target.open("wb") as output:
                    shutil.copyfileobj(source, output)
                target.chmod(member.mode & 0o777)


def backup_metadata(destination):
    """Read both historic formats and validate before reuse or replacement."""
    metadata_file = destination / "metadata.json"
    if metadata_file.is_file():
        metadata = json.loads(metadata_file.read_text())
    else:
        checksums = {}
        for line in (destination / "CHECKSUMS").read_text().splitlines():
            match = re.fullmatch(r"([0-9a-f]{64}) [ *](.+)", line)
            require(match is not None, "Invalid backup checksum inventory")
            name = Path(match[2]).as_posix()
            require(name not in checksums, "Duplicate backup checksum entry")
            checksums[name] = match[1]
        metadata = {"plan": (destination / "plan-fingerprint").read_text().strip(),
                    "release": (destination / "release-name").read_text().strip(),
                    "checksums": checksums}
        require({"plan-fingerprint", "release-name"} <= set(checksums), "Incomplete backup identity checksums")
    require(re.fullmatch(r"[0-9a-f]{64}", metadata["plan"]) is not None, "Invalid backup plan")
    require(re.fullmatch(r"[0-9a-f]{12}", metadata["release"]) is not None, "Invalid backup release")
    checksums = metadata["checksums"]
    require({"autowonder.env", "autowonder.service", "release/auto-wonder.jar"} <= set(checksums), "Incomplete backup snapshot")
    for name, sha in checksums.items():
        path = Path(name)
        require(not path.is_absolute() and ".." not in path.parts, "Unsafe backup checksum path")
        require(re.fullmatch(r"[0-9a-f]{64}", sha) is not None and digest(destination / path) == sha,
                "Backup content checksum mismatch")
    actual = {path.relative_to(destination).as_posix() for path in destination.rglob("*") if path.is_file()}
    require(actual - {"metadata.json", "CHECKSUMS"} <= set(checksums), "Incomplete backup checksum inventory")
    return metadata


def verify_backup(destination, expected_sha=None):
    if expected_sha:
        require(digest(BACKUP) == expected_sha, "Backup archive checksum mismatch")
    extract(BACKUP, destination)
    metadata = backup_metadata(destination)
    require(metadata["plan"] == REQUEST["plan"] and metadata.get("target", REQUEST["target"]) == REQUEST["target"], "Backup belongs to a different plan")
    require(metadata["release"] == REQUEST["from"][:12], "Backup source release mismatch")
    return metadata


def backup():
    with tempfile.TemporaryDirectory(prefix=".upgrade-backup-", dir=str(APP)) as temporary:
        work = Path(temporary)
        if BACKUP.exists():
            # Repeating backup after stage must not overwrite the original environment.
            extract(BACKUP, work / "existing")
            existing = backup_metadata(work / "existing")
            if existing["plan"] == REQUEST["plan"]:
                verify_backup(work / "verified")
                print("BACKUP_SHA256=" + digest(BACKUP))
                return
        active = (APP / "current").resolve()
        require(active.parent == APP / "releases" and active.name == REQUEST["from"][:12], "Active release differs from approved source")
        snapshot = work / "snapshot"
        snapshot.mkdir()
        require(not any(path.is_symlink() for path in active.rglob("*")), "Active release contains unsupported links")
        shutil.copytree(str(active), str(snapshot / "release"))
        shutil.copyfile(str(ENV), str(snapshot / "autowonder.env"))
        shutil.copyfile(str(UNIT), str(snapshot / "autowonder.service"))
        (snapshot / "plan-fingerprint").write_text(REQUEST["plan"] + "\n")
        (snapshot / "release-name").write_text(active.name + "\n")
        metadata = {"schemaVersion": 1, "plan": REQUEST["plan"], "target": REQUEST["target"], "release": active.name,
                    "checksums": {str(path.relative_to(snapshot)): digest(path) for path in snapshot.rglob("*") if path.is_file()}}
        (snapshot / "metadata.json").write_text(json.dumps(metadata, sort_keys=True))
        # POSIX readers use these markers and sha256sum; retain JSON for old
        # Windows readers. Both representations describe the same snapshot.
        (snapshot / "CHECKSUMS").write_text("".join(
            digest(path) + "  ./" + path.relative_to(snapshot).as_posix() + "\n"
            for path in sorted(snapshot.rglob("*")) if path.is_file() and path.name != "CHECKSUMS"))
        archive = work / "backup.tar.gz"
        with tarfile.open(str(archive), "w:gz") as package:
            for path in sorted(snapshot.iterdir()):
                package.add(str(path), arcname=("./" + path.name if path.name in ("plan-fingerprint", "release-name", "CHECKSUMS") else path.name))
        verified = work / "verify"
        extract(archive, verified)
        for name, sha in metadata["checksums"].items():
            require(digest(verified / name) == sha, "Replacement backup verification failed")
        archive.chmod(0o600)
        os.replace(str(archive), str(BACKUP))
        print("BACKUP_SHA256=" + digest(BACKUP))


def install_file(source, target, mode, group):
    temporary = target.with_name(target.name + ".upgrade-tmp")
    try:
        shutil.copyfile(str(source), str(temporary))
        os.chown(str(temporary), pwd.getpwnam("root").pw_uid, grp.getgrnam(group).gr_gid)
        temporary.chmod(mode)
        os.replace(str(temporary), str(target))
    finally:
        if temporary.exists():
            temporary.unlink()


def stage():
    with tempfile.TemporaryDirectory(prefix=".upgrade-stage-", dir=str(APP)) as temporary:
        work = Path(temporary)
        verify_backup(work / "backup", REQUEST.get("backupSha"))
        release = work / "release"
        release.mkdir()
        expected = {"auto-wonder.jar", "autowonder-schema.sql", "autowonder-community-templates.sql", "autowonder-migrations.tar.gz", "autowonder.service", "autowonder.env"}
        require({item["name"] for item in REQUEST["objects"]} == expected and len(REQUEST["objects"]) == len(expected), "Incomplete release object set")
        for item in REQUEST["objects"]:
            path = release / item["name"]
            require(re.fullmatch(r"[0-9a-f]{64}", item["sha256"]) is not None, "Invalid artifact checksum")
            command(["curl", "--fail", "--silent", "--connect-timeout", "10", "--max-time", "900", item["url"], "-o", str(path)])
            require(digest(path) == item["sha256"], "Downloaded artifact checksum mismatch")
        candidate = release / "autowonder.env"
        verify_environment(candidate)
        extract(release / "autowonder-migrations.tar.gz", release, "migration")
        require((release / "migration").is_dir(), "Migration archive is incomplete")
        candidate.chmod(0o600)
        protected_candidate = work / "autowonder.env"
        os.replace(str(candidate), str(protected_candidate))
        (release / "release-identity.json").write_text(json.dumps({"commit": REQUEST["target"], "plan": REQUEST["plan"]}))
        for path in release.rglob("*"):
            path.chmod(0o555 if path.is_dir() else 0o444)
        release.chmod(0o755)
        target = APP / "releases" / REQUEST["target"][:12]
        if target.exists():
            for item in REQUEST["objects"]:
                if item["name"] == "autowonder.service" and not (target / item["name"]).exists():
                    continue  # POSIX staging installs the unit outside the release.
                if item["name"] != "autowonder.env":
                    require(digest(target / item["name"]) == item["sha256"], "Existing immutable release differs from target")
            if not (target / "autowonder.service").exists():
                install_file(release / "autowonder.service", target / "autowonder.service", 0o444, "root")
        else:
            os.replace(str(release), str(target))
        # Only install configuration after every transfer and checksum has passed.
        install_file(protected_candidate, ENV, 0o640, "autowonder")
        verify_environment(ENV)
        install_file(target / "autowonder.service", UNIT, 0o644, "root")
        print("STAGED_COMMIT=" + REQUEST["target"])


def read_environment(path):
    values = {}
    for raw in path.read_text(encoding="utf-8-sig").splitlines():
        if not raw.strip() or raw.lstrip().startswith("#"):
            continue
        require(re.fullmatch(r"[A-Z][A-Z0-9_]*=.*", raw) is not None, "Invalid environment file syntax")
        key, value = raw.split("=", 1)
        require(key not in values, "Duplicate environment key")
        if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
            value = value[1:-1]
        values[key] = value
    return values


def verify_environment(path):
    require(digest(path) == REQUEST["envSha"], "Installed environment checkpoint mismatch")
    values = read_environment(path)
    require(values.get("AUTOWONDER_RUNTIME_RECOMMENDED_VERSION") == REQUEST["runtime"], "Environment runtime checkpoint mismatch")


def maintenance_verify():
    marker = APP / 'maintenance-plan'
    require(marker.is_file() and marker.read_text().strip() == REQUEST['plan'], 'Maintenance plan marker mismatch')
    require(command(['systemctl', 'show', '-p', 'ActiveState', '--value', 'autowonder.service']).strip() == b'inactive', 'Maintenance requires an inactive service')
    require(command(['systemctl', 'show', '-p', 'MainPID', '--value', 'autowonder.service']).strip() == b'0', 'Maintenance service still has a process')
    require(not command(['ss', '-ltnH', 'sport = :7001']).strip(), 'Maintenance listener remains active')
    print('MAINTENANCE_STATUS=stopped')


def maintenance_stop():
    command(['systemctl', 'stop', 'autowonder.service'])
    (APP / 'maintenance-plan').write_text(REQUEST['plan'] + '\n')
    maintenance_verify()


def migrate():
    if REQUEST.get('maintenance'):
        maintenance_verify()
    migrations = sorted(REQUEST["migrations"], key=lambda item: item["version"])
    staged_v075 = any(item["file"] == "docs/migration/V075__unify_status_kanban.sql" for item in migrations)
    require(not staged_v075 or REQUEST.get('maintenance'), "V075 requires stopped-writer maintenance")
    release = APP / "releases" / REQUEST["target"][:12] / "migration"
    seen = set()
    for migration in migrations:
        version, filename = migration["version"], migration["file"]
        require(isinstance(version, int) and version > 0 and version not in seen, "Invalid or duplicate migration version")
        require(re.fullmatch(r"docs/migration/V0*[1-9][0-9]*__[a-z0-9]+(?:_[a-z0-9]+)*\.sql", filename) is not None, "Invalid migration filename")
        require(int(Path(filename).name.split("__", 1)[0][1:]) == version, "Migration filename version mismatch")
        require(digest(release / Path(filename).name) == migration["sha256"], "Migration checksum mismatch")
        seen.add(version)
    values = read_environment(ENV)
    url = values["SPRING_DATASOURCE_URL"]
    require(url.startswith("jdbc:mysql://"), "Unsupported database connection")
    connection = urlsplit(url[5:])
    database = connection.path.lstrip("/")
    require(re.fullmatch(r"[A-Za-z0-9_]+", database) is not None, "Invalid database name")
    environment = dict(os.environ, MYSQL_PWD=values["SPRING_DATASOURCE_PASSWORD"])
    mysql = ["mysql", "-h", connection.hostname, "-P", str(connection.port or 3306), "-u", values["SPRING_DATASOURCE_USERNAME"], "--batch", "--skip-column-names", database]

    def sql(statement):
        return command(mysql + ["-e", statement], env=environment).decode().strip()

    lock = subprocess.Popen(mysql + ["--unbuffered", "--skip-reconnect"], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, env=environment, universal_newlines=True, bufsize=1)
    try:
        lock.stdin.write("SELECT GET_LOCK('autowonder-community-migration', 30);\n")
        lock.stdin.flush()
        readable, _, _ = select.select([lock.stdout], [], [], 35)
        require(readable and lock.stdout.readline().strip() == "1", "Migration lock unavailable")
        sql("CREATE TABLE IF NOT EXISTS autowonder_schema_history (migration_version BIGINT NOT NULL PRIMARY KEY,filename VARCHAR(255) NOT NULL,checksum CHAR(64) NOT NULL,source_commit CHAR(40) NOT NULL,installed_on TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),execution_ms BIGINT NULL,success TINYINT(1) NOT NULL,error_message VARCHAR(512) NULL)")
        if staged_v075:
            maintenance_verify()  # Recheck after acquiring the database lock.
        for migration in migrations:
            require(lock.poll() is None, "Migration lock connection was lost")
            version, sha, filename = migration["version"], migration["sha256"], Path(migration["file"]).name
            existing = sql("SELECT CONCAT(checksum, ' ', success) FROM autowonder_schema_history WHERE migration_version=%d" % version)
            pair = TRANSLATION_CHECKSUMS.get(filename)
            if pair and existing == pair[0] + " 1" and sha == pair[1]:
                # Comment-only translation: rewrite the applied ledger row to the reviewed new checksum.
                sql("UPDATE autowonder_schema_history SET checksum='%s' WHERE migration_version=%d AND checksum='%s' AND success=1" % (sha, version, pair[0]))
                existing = sha + " 1"
            is_v075 = filename == "V075__unify_status_kanban.sql"
            if existing == sha + " 1":
                continue
            if is_v075:
                state = sql("SELECT error_message FROM autowonder_schema_history WHERE migration_version=75") if existing else ""
                require(not existing or (existing == sha + " 0" and re.fullmatch(r"v075-review:[0-9a-f]{64}", state)),
                        "Previous failed V075 phase or ledger checksum mismatch requires reviewed recovery")
                content = (release / filename).read_bytes()
                c_marker = b"-- C. dry-run"
                d_marker = "-- D. 实际迁移".encode()
                require(content.count(c_marker) == 1 and content.count(d_marker) == 1,
                        "V075 section boundaries do not match the reviewed migration")
                c_start, d_start = content.index(c_marker), content.index(d_marker)
                require(c_start < d_start, "V075 section order is invalid")
                approval = REQUEST.get('reviewedV075Report', '')
                require(not approval or re.fullmatch(r"[0-9a-f]{64}", approval), "Invalid reviewed V075 report digest")
                require(not approval or state == "v075-review:" + approval, "V075 approval is absent or stale")
                if not existing:
                    sql("INSERT INTO autowonder_schema_history(migration_version,filename,checksum,source_commit,success,error_message) VALUES(75,'%s','%s','%s',0,'v075-preparing; completion unverified')" % (filename, sha, REQUEST["target"]))
                    command(mysql, input=content[:c_start], env=environment)
                output = command([arg for arg in mysql if arg != "--skip-column-names"],
                                 input=content[c_start:d_start], env=environment).decode()
                report = {"plan": REQUEST["plan"], "target": REQUEST["target"], "source": REQUEST["from"],
                          "migrationSha256": sha, "database": {"host": connection.hostname, "port": connection.port or 3306, "name": database},
                          "output": output}
                encoded = json.dumps(report, sort_keys=True, ensure_ascii=False).encode()
                report_sha = hashlib.sha256(encoded).hexdigest()
                reports = APP / "migration-reports"
                report_path = reports / (report_sha + ".json")
                if not approval:
                    reports.mkdir(mode=0o700, exist_ok=True)
                    if not report_path.exists():
                        with report_path.open('xb') as saved:
                            saved.write(encoded)
                            saved.flush()
                            os.fsync(saved.fileno())
                    require(digest(report_path) == report_sha, "Retained V075 report checksum mismatch")
                    require(lock.poll() is None, "Migration lock connection was lost")
                    sql("UPDATE autowonder_schema_history SET error_message='v075-review:%s' WHERE migration_version=75 AND checksum='%s' AND success=0" % (report_sha, sha))
                    print("V075_REVIEW_REQUIRED=" + report_sha)
                    print("V075_REPORT_PATH=" + str(report_path))
                    return
                require(report_sha == approval and report_path.is_file() and digest(report_path) == approval,
                        "V075 live report or identity changed; review a new report before applying")
                maintenance_verify()
                require(lock.poll() is None, "Migration lock connection was lost")
                sql("UPDATE autowonder_schema_history SET error_message='v075-applying' WHERE migration_version=75 AND checksum='%s' AND success=0" % sha)
                started = time.time()
                command(mysql, input=content[d_start:], env=environment)
                require(lock.poll() is None, "Migration lock connection was lost")
                sql("UPDATE autowonder_schema_history SET success=1,error_message=NULL,execution_ms=%d WHERE migration_version=75 AND checksum='%s'" % (int((time.time() - started) * 1000), sha))
                continue
            require(not existing, "Previous failed migration or ledger checksum mismatch requires review")
            if filename.endswith("__platform_admin_init.sql"):
                admin_count = sql("SELECT COUNT(*) FROM `user` WHERE is_deleted = 0 AND is_admin = 1")
                require(admin_count.isdigit() and int(admin_count) > 0,
                        "Migration requires an existing system administrator; explicit recovery is required")
            # Mark running before executing SQL; interruption remains a failed record.
            sql("INSERT INTO autowonder_schema_history(migration_version,filename,checksum,source_commit,success,error_message) VALUES(%d,'%s','%s','%s',0,'migration started; completion unverified')" % (version, filename, sha, REQUEST["target"]))
            started = time.time()
            with (release / filename).open("rb") as source:
                command(mysql, stdin=source, env=environment)
            require(lock.poll() is None, "Migration lock connection was lost")
            sql("UPDATE autowonder_schema_history SET success=1,error_message=NULL,execution_ms=%d WHERE migration_version=%d AND checksum='%s'" % (int((time.time() - started) * 1000), version, sha))
        print("MIGRATIONS_APPLIED=" + str(len(migrations)))
    finally:
        if lock.poll() is None:
            try:
                lock.stdin.write("SELECT RELEASE_LOCK('autowonder-community-migration');\nquit\n")
                lock.stdin.flush()
                lock.communicate(timeout=5)
            except (OSError, subprocess.TimeoutExpired):
                lock.kill()
                lock.communicate()


def health():
    for _ in range(90):
        active = subprocess.run(["systemctl", "is-active", "--quiet", "autowonder.service"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode == 0
        try:
            listener = command(["ss", "-ltnH", "sport = :7001"])
            preload = command(["curl", "--fail", "--silent", "--connect-timeout", "2", "--max-time", "5", "http://127.0.0.1:7001/checkpreload.htm"])
            command(["curl", "--fail", "--silent", "--max-time", "5", "http://127.0.0.1:7001/api/platform/branding/public"])
            if active and listener.strip() and preload.strip() == b"success":
                return
        except RuntimeError:
            pass
        time.sleep(2)
    raise RuntimeError("ECS-local acceptance failed")


def activate(target):
    temporary = APP / "current.new"
    if temporary.is_symlink():
        temporary.unlink()
    temporary.symlink_to(target)
    os.replace(str(temporary), str(APP / "current"))
    command(["systemctl", "daemon-reload"])
    command(["systemctl", "restart", "autowonder.service"])
    health()


def rollout():
    if REQUEST.get('maintenance'):
        if REQUEST.get('resumePassed'):
            require((APP / 'maintenance-plan').read_text().strip() == REQUEST['plan'], 'Maintenance plan marker mismatch')
        else:
            maintenance_verify()
    with tempfile.TemporaryDirectory(prefix=".upgrade-backup-check-", dir=str(APP)) as temporary:
        verify_backup(Path(temporary), REQUEST["backupSha"])
    target = APP / "releases" / REQUEST["target"][:12]
    require(digest(target / "auto-wonder.jar") == REQUEST["jarSha"], "Target JAR checksum mismatch")
    verify_environment(ENV)
    require(digest(UNIT) == REQUEST["unitSha"], "Staged systemd unit changed before activation")
    if REQUEST.get('resumePassed'):
        require((APP / 'current').resolve() == target, 'Previously passed node no longer runs the target')
        health()
        print("ROLLOUT_COMMIT=" + REQUEST["target"])
        return
    activate(target)
    verify_environment(ENV)
    print("ROLLOUT_COMMIT=" + REQUEST["target"])


def rollback():
    with tempfile.TemporaryDirectory(prefix=".upgrade-restore-", dir=str(APP)) as temporary:
        work = Path(temporary)
        metadata = verify_backup(work, REQUEST["backupSha"])
        target = APP / "releases" / metadata["release"]
        if target.exists():
            for name, sha in metadata["checksums"].items():
                if name.startswith("release/"):
                    require(digest(target / name[len("release/"):]) == sha, "Existing rollback release has changed")
        else:
            os.replace(str(work / "release"), str(target))
        install_file(work / "autowonder.env", ENV, 0o640, "autowonder")
        install_file(work / "autowonder.service", UNIT, 0o644, "root")
        activate(target)
        print("ROLLBACK_RELEASE=" + metadata["release"])


def inventory():
    active = (APP / "current").resolve()
    require(active.parent == APP / "releases" and active.name == REQUEST["from"][:12], "Active release inventory mismatch")
    require((active / "auto-wonder.jar").is_file(), "Active release JAR is missing")
    require((active / "autowonder-migrations.tar.gz").is_file(), "Active release migration archive is missing")
    print("ACTIVE_COMMIT=" + REQUEST["from"])
    print("JAR_SHA256=" + digest(active / "auto-wonder.jar"))
    print("MIGRATIONS_SHA256=" + digest(active / "autowonder-migrations.tar.gz"))


try:
    require(re.fullmatch(r"[0-9a-f]{12}|[0-9a-f]{40}", REQUEST["from"]) is not None, "Invalid source release identity")
    if REQUEST["operation"] != "upgrade-inventory":
        require(re.fullmatch(r"[0-9a-f]{40}", REQUEST["target"]) is not None, "Invalid target commit")
        require(re.fullmatch(r"[0-9a-f]{64}", REQUEST["plan"]) is not None, "Invalid plan fingerprint")
    {"upgrade-inventory": inventory, "upgrade-backup": backup, "stage-upgrade": stage,
     "maintenance-stop": maintenance_stop, "maintenance-verify": maintenance_verify,
     "database-migrate": migrate, "rolling-upgrade": rollout, "rollback-upgrade": rollback}[REQUEST["operation"]]()
except RuntimeError as error:
    print(str(error), file=sys.stderr)
    sys.exit(1)
except Exception:
    print("Remote upgrade failed; inspect the sanitized operation checkpoint", file=sys.stderr)
    sys.exit(1)
