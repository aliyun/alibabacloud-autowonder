package com.aliyun.autowonder.squad;

import org.junit.jupiter.api.Test;

import java.nio.charset.StandardCharsets;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * The idempotent replay and failure-compensation semantics of copy requests all live in the SQL:
 * the insert occupies the unique-key slot, and success/failure may advance from IN_PROGRESS only once.
 * If a guard condition drifts, duplicate requests would overwrite completed results or swallow compensation
 * information, and service-layer tests would not notice.
 */
class SquadCopyOperationDaoContractTest {

    @Test
    void insertOccupiesTheIdempotencySlotWithGeneratedId() throws Exception {
        String insert = statement("insert", "insert");

        for (String column : new String[]{"source_workspace_id", "source_squad_id", "user_id", "request_id",
                "target_workspace_id", "request_fingerprint", "source_snapshot_ref", "status"}) {
            assertTrue(insert.contains(column), "insert must write " + column + ", actual: " + insert);
        }
        assertTrue(insert.contains("useGeneratedKeys=\"true\""), "result backfill relies on the auto-increment primary key, actual: " + insert);
        assertTrue(insert.contains("keyProperty=\"id\""), "result backfill relies on the auto-increment primary key, actual: " + insert);
    }

    @Test
    void findByUniqueKeyUsesAllFourRequestColumns() throws Exception {
        String find = statement("find", "select");

        assertTrue(find.contains("source_workspace_id = #{sourceWorkspaceId}"), "actual: " + find);
        assertTrue(find.contains("user_id = #{userId}"), "actual: " + find);
        assertTrue(find.contains("request_id = #{requestId}"), "actual: " + find);
        assertTrue(find.contains("target_workspace_id = #{targetWorkspaceId}"), "actual: " + find);
        assertTrue(find.contains("LIMIT 1"), "a single-row replay query must not bring back whole-table results, actual: " + find);
    }

    @Test
    void listByRequestCoversTheWholeRequestInStableTargetOrder() throws Exception {
        String list = statement("listByRequest", "select");

        assertTrue(list.contains("source_workspace_id = #{sourceWorkspaceId}"), "actual: " + list);
        assertTrue(list.contains("user_id = #{userId}"), "actual: " + list);
        assertTrue(list.contains("request_id = #{requestId}"), "actual: " + list);
        assertFalse(list.contains("target_workspace_id ="),
                "replay must see results for all target workspaces under the whole request, not filter by a single target, actual: " + list);
        assertTrue(list.contains("ORDER BY target_workspace_id ASC"),
                "replay result order must be stable and repeatable regardless of the target order within the request, actual: " + list);
    }

    @Test
    void markSuccessOnlyAdvancesInProgressRowsAndClearsFailureTraces() throws Exception {
        String update = statement("markSuccess", "update");

        assertTrue(update.contains("status = 'SUCCESS'"), "actual: " + update);
        assertTrue(update.contains("target_squad_id = #{targetSquadId}"), "actual: " + update);
        assertTrue(update.contains("error_code = NULL"), "a success must not leave the previous failure error code behind, actual: " + update);
        assertTrue(update.contains("error_message = NULL"), "actual: " + update);
        assertTrue(update.contains("resource_cleanup_json = NULL"),
                "a success must not leave compensation records behind, actual: " + update);
        assertTrue(update.contains("gmt_modified = NOW(3)"), "actual: " + update);
        assertTrue(update.contains("WHERE id = #{id} AND status = 'IN_PROGRESS'"),
                "the guard must restrict to the in-progress status so completed results are never overwritten by duplicate requests, actual: " + update);
    }

    @Test
    void markFailedOnlyAdvancesInProgressRowsAndKeepsCleanupPayload() throws Exception {
        String update = statement("markFailed", "update");

        assertTrue(update.contains("status = 'FAILED'"), "actual: " + update);
        assertTrue(update.contains("error_code = #{errorCode}"), "actual: " + update);
        assertTrue(update.contains("error_message = #{errorMessage}"), "actual: " + update);
        assertTrue(update.contains("resource_cleanup_json = #{resourceCleanupJson}"),
                "the compensation status of a failed record must be persisted, actual: " + update);
        assertTrue(update.contains("gmt_modified = NOW(3)"), "actual: " + update);
        assertTrue(update.contains("WHERE id = #{id} AND status = 'IN_PROGRESS'"),
                "the guard must restrict to the in-progress status so completed results are never overwritten by duplicate requests, actual: " + update);
    }

    private static String statement(String id, String tag) throws Exception {
        String xml = new String(
                SquadCopyOperationDaoContractTest.class.getResourceAsStream("/mapping/SquadCopyOperationDao.xml")
                        .readAllBytes(),
                StandardCharsets.UTF_8);
        int start = xml.indexOf("id=\"" + id + "\"");
        assertTrue(start >= 0, "SquadCopyOperationDao.xml is missing " + tag + " id=" + id);
        int end = xml.indexOf("</" + tag + ">", start);
        assertTrue(end > start, "unterminated " + tag + " " + id);
        return xml.substring(start, end);
    }
}
