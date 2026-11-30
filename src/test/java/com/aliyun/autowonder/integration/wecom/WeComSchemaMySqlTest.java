package com.aliyun.autowonder.integration.wecom;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.FileSystemResource;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.init.ScriptUtils;
import org.testcontainers.containers.MySQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import static org.junit.jupiter.api.Assertions.*;

@Testcontainers(disabledWithoutDocker = true)
class WeComSchemaMySqlTest {
    @Container
    static final MySQLContainer<?> MYSQL = new MySQLContainer<>("mysql:8.4.4")
            .withDatabaseName("wecom_channels").withUsername("test").withPassword("test");
    DriverManagerDataSource dataSource;
    JdbcTemplate jdbc;
    WeComBindingDao dao;
    @BeforeEach void setup() throws Exception {
        dataSource = new DriverManagerDataSource(MYSQL.getJdbcUrl(), MYSQL.getUsername(), MYSQL.getPassword());
        jdbc = new JdbcTemplate(dataSource); dao = new WeComBindingDao(jdbc);
        jdbc.execute("DROP TABLE IF EXISTS wecom_robot_binding");
        jdbc.execute("DROP TABLE IF EXISTS notify_pref");
        jdbc.execute("DROP TABLE IF EXISTS platform_im_selection");
        jdbc.execute("CREATE TABLE notify_pref (id BIGINT PRIMARY KEY, dingtalk TINYINT NOT NULL, feishu TINYINT NOT NULL)");
        jdbc.execute("CREATE TABLE platform_im_selection (id INT PRIMARY KEY,provider VARCHAR(32))");
        jdbc.update("INSERT INTO notify_pref VALUES (1,1,0)");
        jdbc.update("INSERT INTO platform_im_selection VALUES (1,'DINGTALK')");
        migrate();
    }
    void migrate() throws Exception {
        try (var connection = dataSource.getConnection()) {
            ScriptUtils.executeSqlScript(connection, new FileSystemResource("docs/migration/V131__wecom_smart_robot.sql"));
        }
    }
    @Test void upgradesOldSchemaWithoutChangingSelectionAndCanBeReapplied() throws Exception {
        assertEquals(0,jdbc.queryForObject("SELECT wecom FROM notify_pref WHERE id=1",Integer.class));
        jdbc.update("UPDATE notify_pref SET wecom=1 WHERE id=1"); migrate();
        assertEquals(1,jdbc.queryForObject("SELECT wecom FROM notify_pref WHERE id=1",Integer.class));
        assertEquals(1,jdbc.queryForObject("SELECT dingtalk FROM notify_pref WHERE id=1",Integer.class));
        assertEquals("DINGTALK",jdbc.queryForObject("SELECT provider FROM platform_im_selection WHERE id=1",String.class));
    }
    WeComBinding row(long tenant, String group) {
        var b = new WeComBinding(); b.setTenantId(tenant); b.setPlatformConfigId(4L); b.setGroupId(group);
        b.setAgentId(3L); b.setStatus("ENABLED"); b.setCreatorId(10L); b.setModifierId(10L); return b;
    }
    @Test void enforcesGlobalGroupUniquenessTenantIsolationAndOptimisticEdits() {
        var first = row(1L,"Group-1"); dao.insert(first);
        assertThrows(DataIntegrityViolationException.class,()->dao.insert(row(2L,"Group-1")));
        dao.insert(row(2L,"group-1")); // Opaque external identifiers are case-sensitive.
        assertNull(dao.find(2L,first.getId(),false));
        first.setRouteVersion(1L); first.setStatus("DISABLED");
        assertEquals(1,dao.update(first)); assertEquals(0,dao.update(first));
        var saved=dao.find(1L,first.getId(),false);
        assertEquals(1,saved.getVersion()); assertEquals(1L,saved.getRouteVersion());
        assertEquals("DISABLED",saved.getStatus());
    }
}
