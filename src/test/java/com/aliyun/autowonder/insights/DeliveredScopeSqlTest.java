package com.aliyun.autowonder.insights;

import org.apache.ibatis.builder.xml.XMLMapperBuilder;
import org.apache.ibatis.mapping.MappedStatement;
import org.apache.ibatis.session.Configuration;
import org.junit.jupiter.api.Test;

import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Timestamp;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Constrains the scope of the completion-time subquery: the outer workitem alias may only appear in the subquery WHERE.
 * MySQL 8 rejects JOIN ... ON referencing outer-query columns (Unknown column 'w.template_id' in 'on clause'),
 * while H2 MySQL mode wrongly lets it through, so an engine-independent structural regression case is needed.
 */
class DeliveredScopeSqlTest {

    private static final List<String> MAPPERS =
            List.of("WorkitemDao", "DeliveryOverviewDao", "DashboardDao", "RequirementDeliveryDao");

    @Test
    void deliveredSubqueriesKeepOuterTemplateConditionInWhereInsteadOfJoinOn() throws Exception {
        Configuration configuration = new Configuration();
        configuration.setDatabaseId("autowonder-source-aware");
        for (String mapper : MAPPERS) {
            try (var stream = Files.newInputStream(Path.of("src/main/resources/mapping/" + mapper + ".xml"))) {
                new XMLMapperBuilder(stream, configuration, mapper, configuration.getSqlFragments()).parse();
            }
        }

        assertSubqueryScope(configuration,
                DeliveryOverviewDao.class.getName() + ".countDeliveredWorkitems");
        assertSubqueryScope(configuration,
                RequirementDeliveryDao.class.getName() + ".listDeliveredRequirements");
    }

    private static void assertSubqueryScope(Configuration configuration, String statementId) {
        MappedStatement statement = configuration.getMappedStatement(statementId);
        Map<String, Object> params = new HashMap<>();
        params.put("tenantId", 9L);
        params.put("start", Timestamp.valueOf("2026-01-05 00:00:00"));
        params.put("end", Timestamp.valueOf("2026-01-09 00:00:00"));
        String sql = statement.getBoundSql(params).getSql().replaceAll("\\s+", " ");

        int join = sql.indexOf("JOIN status_node done_node ON ");
        assertTrue(join >= 0, statementId + " must join the status node via done_node: " + sql);
        int where = sql.indexOf(" WHERE e.tenant_id = w.tenant_id", join);
        assertTrue(where > join, statementId + " subquery must filter under the outer tenant condition: " + sql);

        String joinCondition = sql.substring(join, where);
        assertFalse(joinCondition.contains("w."),
                statementId + " JOIN ... ON references an outer alias; MySQL would report Unknown column: " + joinCondition);
        assertTrue(joinCondition.contains("done_node.tenant_id = e.tenant_id"), joinCondition);
        assertTrue(joinCondition.contains("done_node.code = e.to_val"), joinCondition);
        assertTrue(joinCondition.contains("done_node.category = 'DONE'"), joinCondition);

        int subqueryEnd = sql.indexOf(") AS delivered_at", where);
        assertTrue(subqueryEnd > where, statementId + " must project the subquery as delivered_at: " + sql);
        assertTrue(sql.substring(where, subqueryEnd).contains("done_node.template_id = w.template_id"),
                statementId + " must keep the template join in the subquery WHERE: " + sql);
    }
}
