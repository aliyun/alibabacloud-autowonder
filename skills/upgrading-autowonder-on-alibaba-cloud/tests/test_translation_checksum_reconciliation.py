"""Comment-only migration translation: pinned checksum reconciliation, fail-closed otherwise.

The repository-wide English translation changed migration file comments (and COMMENT
metadata literals) without changing executable statements. Already-deployed ledgers record
the pre-translation SHA-256; the planner and runners accept only the pinned old->new pairs
in migration_translation_checksums.json and reconcile applied rows (success=1) in place.
"""
import hashlib
import json
from pathlib import Path
import unittest

import test_windows_upgrade_execution as execution

SCRIPTS = Path(__file__).resolve().parents[1] / 'scripts'
REPO = Path(__file__).resolve().parents[3]
CANONICAL = json.loads((SCRIPTS / 'migration_translation_checksums.json').read_text())


class TranslationChecksumReconciliationTests(unittest.TestCase):
    setUp = execution.WindowsUpgradeExecutionTests.setUp
    tearDown = execution.WindowsUpgradeExecutionTests.tearDown
    run_payload = execution.WindowsUpgradeExecutionTests.run_payload
    mock_mysql = execution.WindowsUpgradeExecutionTests.mock_mysql

    def prepare(self, version=127, name='V127__repo_design_base.sql', ledger_success=1, ledger_sha=None):
        self.mock_mysql()
        path = self.bin / 'mysql'
        source = path.read_text()
        # Teach the fake ledger to apply checksum-only reconciliation updates.
        source = source.replace(
            "elif sql.startswith('UPDATE autowonder_schema_history'):",
            "elif sql.startswith('UPDATE autowonder_schema_history'):\n"
            "        if 'SET checksum=' in sql:\n"
            "            entry=ledger[re.search(r'migration_version=(\\d+)',sql).group(1)]\n"
            "            new=re.search(r\"SET checksum='([0-9a-f]{64})'\",sql).group(1)\n"
            "            old=re.search(r\"AND checksum='([0-9a-f]{64})'\",sql).group(1)\n"
            "            assert entry['sha']==old and entry['success']==1\n"
            "            entry['sha']=new;save()\n"
            "            sys.exit(0)")
        path.write_text(source)
        pair = CANONICAL[name]
        release = self.app / 'releases' / self.target[:12] / 'migration'
        release.mkdir(parents=True)
        content = (REPO / 'docs/migration' / name).read_bytes()
        (release / name).write_bytes(content)
        self.assertEqual(hashlib.sha256(content).hexdigest(), pair['new'],
                         'staged migration must match the pinned translated checksum')
        (self.config / 'autowonder.env').write_text(
            'SPRING_DATASOURCE_URL=jdbc:mysql://db:3306/test\n'
            'SPRING_DATASOURCE_USERNAME=user\nSPRING_DATASOURCE_PASSWORD=secret\n')
        ledger = {str(version): {'sha': ledger_sha or pair['old'], 'success': ledger_success}}
        (self.root / 'ledger.json').write_text(json.dumps(ledger))
        request = {'migrations': [{'version': version, 'file': 'docs/migration/' + name,
                                   'sha256': pair['new']}]}
        return request, pair

    def test_applied_legacy_checksum_is_reconciled_without_reexecution(self):
        request, pair = self.prepare()
        result = self.run_payload('database-migrate.sh', request)
        self.assertEqual(0, result.returncode, result.stderr)
        ledger = json.loads((self.root / 'ledger.json').read_text())
        self.assertEqual(pair['new'], ledger['127']['sha'])
        self.assertEqual(1, ledger['127']['success'])
        self.assertFalse((self.root / 'executed.log').exists(),
                         'an applied migration must never re-execute after reconciliation')
        again = self.run_payload('database-migrate.sh', request)
        self.assertEqual(0, again.returncode, again.stderr)
        self.assertFalse((self.root / 'executed.log').exists())

    def test_failed_legacy_record_still_requires_reviewed_repair(self):
        request, _ = self.prepare(ledger_success=0)
        result = self.run_payload('database-migrate.sh', request)
        self.assertNotEqual(0, result.returncode)
        self.assertIn('requires review', result.stderr)
        ledger = json.loads((self.root / 'ledger.json').read_text())
        self.assertEqual(CANONICAL['V127__repo_design_base.sql']['old'], ledger['127']['sha'])

    def test_unknown_recorded_checksum_still_fails_closed(self):
        request, _ = self.prepare(ledger_sha='d' * 64)
        result = self.run_payload('database-migrate.sh', request)
        self.assertNotEqual(0, result.returncode)
        self.assertIn('requires review', result.stderr)
        self.assertFalse((self.root / 'executed.log').exists())

    def test_unpinned_new_checksum_still_fails_closed(self):
        request, pair = self.prepare()
        request['migrations'][0]['sha256'] = 'e' * 64  # not the pinned translated checksum
        result = self.run_payload('database-migrate.sh', request)
        self.assertNotEqual(0, result.returncode)
        ledger = json.loads((self.root / 'ledger.json').read_text())
        self.assertEqual(pair['old'], ledger['127']['sha'])


class PlannerTranslationGuardTests(unittest.TestCase):
    def test_pinned_translation_pair_is_accepted(self):
        pair = CANONICAL['V127__repo_design_base.sql']
        import importlib.util
        spec = importlib.util.spec_from_file_location('upgrade_plan', SCRIPTS / 'upgrade_plan.py')
        plan = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(plan)
        path = 'docs/migration/V127__repo_design_base.sql'
        target = {path: (REPO / 'docs/migration/V127__repo_design_base.sql').read_bytes()}
        findings = plan.analyze({}, {path: pair['old']}, target, {})
        self.assertNotIn('published migration changed: ' + path, findings['blockedReasons'])

    def test_unpinned_change_is_still_blocked(self):
        import importlib.util
        spec = importlib.util.spec_from_file_location('upgrade_plan', SCRIPTS / 'upgrade_plan.py')
        plan = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(plan)
        path = 'docs/migration/V127__repo_design_base.sql'
        target = {path: b'-- tampered\nSELECT 2;\n'}
        findings = plan.analyze({}, {path: 'f' * 64}, target, {})
        self.assertIn('published migration changed: ' + path, findings['blockedReasons'])


class EmbeddedMapContractTests(unittest.TestCase):
    """Every embedded copy must equal the canonical pinned map exactly."""

    def test_remote_runner_map_matches_canonical(self):
        source = (SCRIPTS / 'remote/upgrade_remote.py').read_text()
        start = source.index('TRANSLATION_CHECKSUMS = {')
        end = source.index('\n}', start) + 2
        embedded = eval(source[start + len('TRANSLATION_CHECKSUMS = '):end])  # noqa: S307 - fixed literal
        self.assertEqual({name: {'old': old, 'new': new} for name, (old, new) in embedded.items()},
                         CANONICAL)

    def test_operations_tables_match_canonical(self):
        expected = {f'{name} {pair["old"]} {pair["new"]}' for name, pair in CANONICAL.items()}
        for skill in ('upgrading-autowonder-on-alibaba-cloud', 'deploying-autowonder-on-alibaba-cloud'):
            path = REPO / 'skills' / skill / 'scripts/internal/operations.sh'
            source = path.read_text()
            start = source.index("translation_checksums='") + len("translation_checksums='")
            end = source.index("'", start)
            rows = set(source[start:end].splitlines())
            self.assertEqual(expected, rows, skill)

    def test_local_upgrade_db_table_matches_canonical(self):
        expected = {f'{name} {pair["old"]} {pair["new"]}' for name, pair in CANONICAL.items()}
        source = (REPO / 'docs/community/upgrade-db.sh').read_text()
        start = source.index("translation_checksums='") + len("translation_checksums='")
        end = source.index("'", start)
        self.assertEqual(expected, set(source[start:end].splitlines()))

    def test_canonical_pairs_match_repository_files(self):
        for name, pair in CANONICAL.items():
            content = (REPO / 'docs/migration' / name).read_bytes()
            self.assertEqual(pair['new'], hashlib.sha256(content).hexdigest(), name)


if __name__ == '__main__':
    unittest.main()