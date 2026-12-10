package com.aliyun.autowonder.prd;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.stereotype.Component;

import javax.sql.DataSource;
import java.sql.Connection;
import java.sql.DatabaseMetaData;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.Locale;

/**
 * Startup self-heal for the V076 PRD design schema.
 *
 * <p>V076 (docs/migration/V104__prd_design_version.sql) is applied by operators, so a database
 * upgraded by hand can still lack the PRD tables when this code is deployed. Mirrors
 * {@code WorkitemRecycleBinSchemaBootstrap} and {@code FrontendProjectSchemaBootstrap}: MySQL only,
 * CREATE TABLE IF NOT EXISTS tolerates concurrently booting nodes, any failure only logs a warning
 * so boot never depends on this repair, and the next restart retries.
 */
@Component
public class PrdDesignSchemaBootstrap implements ApplicationRunner {

    private static final Logger log = LoggerFactory.getLogger(PrdDesignSchemaBootstrap.class);

    private static final int PROBE_TIMEOUT_SECONDS = 5;
    private static final int DDL_TIMEOUT_SECONDS = 300;

    static final String CREATE_DESIGN_TABLE = """
            CREATE TABLE IF NOT EXISTS `prd_design` (
              `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
              `workspace_id` BIGINT UNSIGNED NOT NULL COMMENT 'Owning workspace (row isolation)',
              `workitem_id` BIGINT UNSIGNED NOT NULL COMMENT 'Work item carrying the requirement',
              `target_repo_id` BIGINT UNSIGNED DEFAULT NULL COMMENT 'Repository of the target frontend app; nullable during concept design',
              `target_profile_id` BIGINT UNSIGNED DEFAULT NULL COMMENT 'Target frontend app profile snapshot',
              `target_app_root` VARCHAR(512) DEFAULT NULL COMMENT 'Target app root directory',
              `target_commit_sha` VARCHAR(64) DEFAULT NULL COMMENT 'Probed commit of the target app',
              `target_config_json` MEDIUMTEXT DEFAULT NULL COMMENT 'Snapshot of the user-configured target project',
              `confirmed_version_id` BIGINT UNSIGNED DEFAULT NULL COMMENT 'Confirmed version; NULL means not yet confirmed',
              `delivery_mode` VARCHAR(24) NOT NULL DEFAULT 'LEGACY' COMMENT 'LEGACY/PRD_DRIVEN',
              `latest_version_no` INT NOT NULL DEFAULT 0 COMMENT 'Highest allocated version number',
              `content_language` VARCHAR(16) DEFAULT NULL COMMENT 'Generated content language',
              `version` INT NOT NULL DEFAULT 0 COMMENT 'Optimistic concurrency version',
              `creator_id` BIGINT UNSIGNED DEFAULT NULL,
              `modifier_id` BIGINT UNSIGNED DEFAULT NULL,
              `gmt_create` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
              `gmt_modified` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
              PRIMARY KEY (`id`),
              UNIQUE KEY `uk_prd_design_workitem` (`workspace_id`, `workitem_id`),
              KEY `idx_prd_design_repo` (`workspace_id`, `target_repo_id`)
            ) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Work item PRD design aggregate root'
            """;

    static final String CREATE_VERSION_TABLE = """
            CREATE TABLE IF NOT EXISTS `prd_design_version` (
              `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
              `workspace_id` BIGINT UNSIGNED NOT NULL COMMENT 'Owning workspace (row isolation)',
              `design_id` BIGINT UNSIGNED NOT NULL COMMENT 'Owning design',
              `version_no` INT NOT NULL COMMENT 'Version number, increasing from 1',
              `status` VARCHAR(24) NOT NULL COMMENT 'DRAFT/PENDING_REVIEW/CONFIRMED',
              `source_version_id` BIGINT UNSIGNED DEFAULT NULL COMMENT 'Version this one was derived from',
              `design_json` LONGTEXT NOT NULL COMMENT 'Versioned structured design data (single source of truth)',
              `design_sha256` CHAR(64) NOT NULL COMMENT 'sha256 of design_json',
              `html_oss_ref` VARCHAR(512) DEFAULT NULL COMMENT 'Object storage reference of the rendered HTML PRD',
              `html_sha256` CHAR(64) DEFAULT NULL COMMENT 'sha256 of the HTML content',
              `html_size` BIGINT DEFAULT NULL COMMENT 'HTML size in bytes',
              `renderer_version` VARCHAR(64) DEFAULT NULL COMMENT 'HTML renderer version',
              `summary` VARCHAR(1024) DEFAULT NULL COMMENT 'Content summary',
              `change_summary` VARCHAR(2048) DEFAULT NULL COMMENT 'Change summary relative to the source version',
              `requirement_count` INT DEFAULT NULL,
              `open_question_count` INT DEFAULT NULL,
              `blocking_question_count` INT DEFAULT NULL,
              `ai_session_id` BIGINT UNSIGNED DEFAULT NULL COMMENT 'Generation task that produced this version',
              `confirmed_by` BIGINT UNSIGNED DEFAULT NULL,
              `confirmed_at` DATETIME(3) DEFAULT NULL,
              `confirmed_sha256` CHAR(64) DEFAULT NULL COMMENT 'Content digest bound at confirmation',
              `is_deleted` TINYINT NOT NULL DEFAULT 0,
              `deleted_at` DATETIME(3) DEFAULT NULL,
              `version` INT NOT NULL DEFAULT 0 COMMENT 'Optimistic concurrency version',
              `creator_id` BIGINT UNSIGNED DEFAULT NULL,
              `modifier_id` BIGINT UNSIGNED DEFAULT NULL,
              `gmt_create` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
              `gmt_modified` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
              PRIMARY KEY (`id`),
              UNIQUE KEY `uk_prd_version` (`workspace_id`, `design_id`, `version_no`),
              KEY `idx_prd_version_design` (`workspace_id`, `design_id`, `status`),
              KEY `idx_prd_version_session` (`workspace_id`, `ai_session_id`)
            ) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='PRD design version'
            """;

    static final String CREATE_ACCEPTANCE_TABLE = """
            CREATE TABLE IF NOT EXISTS `prd_requirement_acceptance` (
              `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
              `workspace_id` BIGINT UNSIGNED NOT NULL COMMENT 'Owning workspace (row isolation)',
              `workitem_id` BIGINT UNSIGNED NOT NULL COMMENT 'Owning work item',
              `dispatch_id` BIGINT UNSIGNED NOT NULL COMMENT 'Delivery that produced this result',
              `design_version_id` BIGINT UNSIGNED NOT NULL COMMENT 'Frozen design version',
              `requirement_key` VARCHAR(64) NOT NULL COMMENT 'Stable requirement key',
              `implementation` VARCHAR(24) NOT NULL COMMENT 'IMPLEMENTED/PARTIAL/NOT_IMPLEMENTED',
              `verdict` VARCHAR(24) NOT NULL COMMENT 'PASSED/FAILED/NOT_VERIFIED/NOT_APPLICABLE',
              `note` VARCHAR(2048) DEFAULT NULL,
              `not_applicable_reason` VARCHAR(1024) DEFAULT NULL,
              `evidence_json` JSON DEFAULT NULL COMMENT 'Evidence references: code/MR/screenshots/tests/preview links',
              `reported_at` DATETIME(3) DEFAULT NULL,
              `version` INT NOT NULL DEFAULT 0,
              `creator_id` BIGINT UNSIGNED DEFAULT NULL,
              `modifier_id` BIGINT UNSIGNED DEFAULT NULL,
              `gmt_create` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
              `gmt_modified` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
              PRIMARY KEY (`id`),
              UNIQUE KEY `uk_prd_acceptance` (`workspace_id`, `dispatch_id`, `requirement_key`),
              KEY `idx_prd_acceptance_workitem` (`workspace_id`, `workitem_id`, `id`),
              KEY `idx_prd_acceptance_version` (`workspace_id`, `design_version_id`)
            ) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='PRD requirement acceptance result'
            """;

    static final String CREATE_BINDING_TABLE = """
            CREATE TABLE IF NOT EXISTS `prd_delivery_binding` (
              `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
              `workspace_id` BIGINT UNSIGNED NOT NULL COMMENT 'Owning workspace (row isolation)',
              `workitem_id` BIGINT UNSIGNED NOT NULL COMMENT 'Associated work item',
              `dispatch_id` BIGINT UNSIGNED NOT NULL COMMENT 'Associated delivery',
              `design_id` BIGINT UNSIGNED NOT NULL COMMENT 'Design aggregate root',
              `design_version_id` BIGINT UNSIGNED NOT NULL COMMENT 'Pinned design version',
              `version_no` INT NOT NULL COMMENT 'Pinned version number',
              `design_sha256` CHAR(64) NOT NULL COMMENT 'Pinned content digest',
              `html_sha256` CHAR(64) DEFAULT NULL COMMENT 'Pinned HTML digest',
              `target_repo_id` BIGINT UNSIGNED DEFAULT NULL COMMENT 'Target repository',
              `target_profile_id` BIGINT UNSIGNED DEFAULT NULL COMMENT 'Target app profile',
              `target_app_root` VARCHAR(512) DEFAULT NULL COMMENT 'Target app root directory',
              `target_commit_sha` VARCHAR(64) DEFAULT NULL COMMENT 'Probed commit',
              `version` INT NOT NULL DEFAULT 0,
              `creator_id` BIGINT UNSIGNED DEFAULT NULL,
              `modifier_id` BIGINT UNSIGNED DEFAULT NULL,
              `gmt_create` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
              `gmt_modified` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
              PRIMARY KEY (`id`),
              UNIQUE KEY `uk_prd_binding_dispatch` (`workspace_id`, `dispatch_id`),
              KEY `idx_prd_binding_workitem` (`workspace_id`, `workitem_id`, `id`)
            ) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='PRD delivery freeze binding'
            """;

    private final DataSource dataSource;

    public PrdDesignSchemaBootstrap(DataSource dataSource) {
        this.dataSource = dataSource;
    }

    @Override
    public void run(ApplicationArguments args) {
        try (Connection connection = dataSource.getConnection()) {
            repair(connection);
        } catch (Exception exception) {
            log.warn("prd-design schema self-heal skipped; run "
                    + "docs/migration/V104__prd_design_version.sql and V107__prd_manual_target.sql manually", exception);
        }
    }

    void repair(Connection connection) throws SQLException {
        DatabaseMetaData metadata = connection.getMetaData();
        String product = metadata.getDatabaseProductName();
        if (product == null || !product.toLowerCase(Locale.ROOT).contains("mysql")) {
            log.info("prd-design schema self-heal targets MySQL only, skipped for {}", product);
            return;
        }
        if (!tableExists(connection, "prd_design")) {
            execute(connection, CREATE_DESIGN_TABLE);
            log.info("Created missing table prd_design (V076 self-heal)");
        }
        if (!tableExists(connection, "prd_design_version")) {
            execute(connection, CREATE_VERSION_TABLE);
            log.info("Created missing table prd_design_version (V076 self-heal)");
        }
        try (PreparedStatement statement = connection.prepareStatement(
                "SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() "
                        + "AND TABLE_NAME = 'prd_design' AND COLUMN_NAME = 'target_config_json'")) {
            statement.setQueryTimeout(PROBE_TIMEOUT_SECONDS);
            try (ResultSet result = statement.executeQuery()) {
                result.next();
                if (result.getLong(1) == 0) {
                    execute(connection, "ALTER TABLE prd_design ADD COLUMN target_config_json MEDIUMTEXT DEFAULT NULL");
                }
            }
        }
        if (!tableExists(connection, "prd_requirement_acceptance")) {
            execute(connection, CREATE_ACCEPTANCE_TABLE);
            log.info("Created missing table prd_requirement_acceptance (V076 self-heal)");
        }
        if (!tableExists(connection, "prd_delivery_binding")) {
            execute(connection, CREATE_BINDING_TABLE);
            log.info("Created missing table prd_delivery_binding (V076 self-heal)");
        }
    }

    private boolean tableExists(Connection connection, String tableName) throws SQLException {
        try (PreparedStatement statement = connection.prepareStatement(
                "SELECT COUNT(*) FROM information_schema.TABLES "
                        + "WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?")) {
            statement.setString(1, tableName);
            statement.setQueryTimeout(PROBE_TIMEOUT_SECONDS);
            try (ResultSet resultSet = statement.executeQuery()) {
                resultSet.next();
                return resultSet.getLong(1) > 0;
            }
        }
    }

    private void execute(Connection connection, String ddl) throws SQLException {
        try (Statement statement = connection.createStatement()) {
            statement.setQueryTimeout(DDL_TIMEOUT_SECONDS);
            statement.execute(ddl);
        }
    }
}
