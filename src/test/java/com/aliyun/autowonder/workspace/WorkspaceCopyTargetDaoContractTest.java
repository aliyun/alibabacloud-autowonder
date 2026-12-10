package com.aliyun.autowonder.workspace;

import org.junit.jupiter.api.Test;

import java.nio.charset.StandardCharsets;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Copy-target candidate visibility is decided entirely by copyTargetFilter:
 * the list and the count must share one fragment — condition drift would produce empty pages;
 * membership filtering reads only workspace_role, independent of the migration-preserved org_member.access_level.
 */
class WorkspaceCopyTargetDaoContractTest {

    @Test
    void filterExcludesSourceDeletedAndDisabledWorkspaces() throws Exception {
        String filter = fragment("copyTargetFilter");

        assertTrue(filter.contains("o.is_deleted = 0"), "Deleted workspaces must not enter the candidates, actual: " + filter);
        assertTrue(filter.contains("o.status = 0"), "Disabled workspaces must not enter the candidates, actual: " + filter);
        assertTrue(filter.contains("o.id != #{sourceWorkspaceId}"), "The source workspace must not be its own copy target, actual: " + filter);
    }

    @Test
    void keywordMatchesNameOnly() throws Exception {
        String filter = fragment("copyTargetFilter");

        assertTrue(filter.contains("o.name LIKE CONCAT('%', #{keyword}, '%')"), "actual: " + filter);
        assertFalse(filter.contains("description"),
                "Match by name only: workspaces hit via description do not enter the candidates, actual: " + filter);
    }

    @Test
    void memberEligibilityReadsTheRoleTable() throws Exception {
        String filter = fragment("copyTargetFilter");

        assertTrue(filter.contains("test=\"!systemAdmin\""),
                "No membership filter for platform admins, actual: " + filter);
        assertTrue(filter.contains("FROM org_member m"), "actual: " + filter);
        assertTrue(filter.contains("JOIN workspace_role r ON r.id = m.role_id AND r.tenant_id = m.tenant_id"),
                "The role must belong to the target workspace, actual: " + filter);
        assertTrue(filter.contains("m.tenant_id = o.id"), "Membership must point at the candidate workspace, actual: " + filter);
        assertTrue(filter.contains("m.user_id = #{userId}"), "actual: " + filter);
        assertTrue(filter.contains("m.status = 0"), "Inactive members must not become copy targets, actual: " + filter);
        assertTrue(filter.contains("m.is_deleted = 0"), "actual: " + filter);
        assertTrue(filter.contains("r.is_deleted = 0"), "actual: " + filter);
        assertTrue(filter.contains("r.access_level IN ('READ_WRITE', 'ADMIN')"),
                "Read-only members cannot write copy results, actual: " + filter);
    }

    @Test
    void listAndCountShareTheSameFilter() throws Exception {
        assertTrue(statement("listCopyTargets", "select").contains("<include refid=\"copyTargetFilter\"/>"),
                "the list must reuse the shared filter");
        assertTrue(statement("countCopyTargets", "select").contains("<include refid=\"copyTargetFilter\"/>"),
                "the count must reuse the shared filter, otherwise paging produces empty pages");
    }

    @Test
    void listOrdersStablyAndPaginates() throws Exception {
        String list = statement("listCopyTargets", "select");

        assertTrue(list.contains("FROM `org` o"), "actual: " + list);
        assertTrue(list.contains("ORDER BY o.gmt_create DESC, o.id DESC"),
                "Workspaces created at the same instant need a deterministic order, actual: " + list);
        assertTrue(list.contains("LIMIT #{limit} OFFSET #{offset}"), "actual: " + list);
    }

    @Test
    void countDoesNotPaginate() throws Exception {
        String count = statement("countCopyTargets", "select");

        assertTrue(count.contains("SELECT COUNT(*)"), "actual: " + count);
        assertTrue(count.contains("FROM `org` o"), "actual: " + count);
        assertFalse(count.contains("LIMIT"), "A LIMIT in the count statement would pin the total to the page size, actual: " + count);
    }

    private static String fragment(String id) throws Exception {
        String xml = mapperXml();
        int start = xml.indexOf("<sql id=\"" + id + "\">");
        assertTrue(start >= 0, "WorkspaceDao.xml is missing sql fragment " + id);
        int end = xml.indexOf("</sql>", start);
        assertTrue(end > start, "unterminated sql fragment " + id);
        return xml.substring(start, end);
    }

    private static String statement(String id, String tag) throws Exception {
        String xml = mapperXml();
        int start = xml.indexOf("id=\"" + id + "\"");
        assertTrue(start >= 0, "WorkspaceDao.xml is missing " + tag + " id=" + id);
        int end = xml.indexOf("</" + tag + ">", start);
        assertTrue(end > start, "unterminated " + tag + " " + id);
        return xml.substring(start, end);
    }

    private static String mapperXml() throws Exception {
        return new String(
                WorkspaceCopyTargetDaoContractTest.class.getResourceAsStream("/mapping/WorkspaceDao.xml")
                        .readAllBytes(),
                StandardCharsets.UTF_8);
    }
}
