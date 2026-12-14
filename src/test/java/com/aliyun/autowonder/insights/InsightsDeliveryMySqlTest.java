package com.aliyun.autowonder.insights;

import com.aliyun.autowonder.insights.dto.RequirementDeliveryVO;
import com.aliyun.autowonder.user.UserSettingService;
import org.apache.ibatis.builder.xml.XMLMapperBuilder;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.session.Configuration;
import org.apache.ibatis.session.SqlSessionFactory;
import org.apache.ibatis.session.SqlSessionFactoryBuilder;
import org.apache.ibatis.transaction.jdbc.JdbcTransactionFactory;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.testcontainers.containers.MySQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDate;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.mockito.Mockito.mock;

/**
 * Delivery statistics regression on real MySQL 8: runs the data paths of the two statistics endpoints with the real
 * Mapper XML and validates the scope. Note that the repository's standard container image mysql:8.4.4 accepts the old
 * "JOIN ... ON referencing outer-query columns" style, so it cannot reproduce the customer-side MySQL Unknown column error;
 * the scope regression is therefore backstopped by the structural case in DeliveredScopeSqlTest.
 */
@Testcontainers(disabledWithoutDocker = true)
class InsightsDeliveryMySqlTest {

    @Container
    static final MySQLContainer<?> MYSQL = new MySQLContainer<>("mysql:8.4.4")
            .withDatabaseName("insights_delivery").withUsername("test").withPassword("test");

    private DriverManagerDataSource dataSource;
    private JdbcTemplate jdbc;

    @BeforeEach
    void setUp() {
        dataSource = new DriverManagerDataSource(MYSQL.getJdbcUrl(), MYSQL.getUsername(), MYSQL.getPassword());
        jdbc = new JdbcTemplate(dataSource);
        createSchema();
        seedRows();
    }

    @Test
    void deliveryOverviewAndRequirementDeliveryQueriesRunOnRealMysql() throws Exception {
        try (var session = factory().openSession()) {
            var overview = new DeliveryOverviewService(session.getMapper(DeliveryOverviewDao.class))
                    .overview(9L, LocalDate.of(2026, 1, 5), LocalDate.of(2026, 1, 8));
            assertEquals(7L, overview.getCreated().getCount());
            // 301/302/304 completed within the range; 303 template mismatch, 305 reopened, 306 canceled, 307 exclusive upper bound, 308 other tenant, 309 deleted are all excluded
            assertEquals(3L, overview.getDelivered().getCount());
            assertEquals(1L, overview.getDelivered().getPrevious().getCount());
            assertEquals(200.0, overview.getDelivered().getChangePercent().doubleValue());

            var delivery = new RequirementDeliveryService(session.getMapper(RequirementDeliveryDao.class),
                    mock(UserSettingService.class))
                    .get(9L, null, LocalDate.of(2026, 1, 5), LocalDate.of(2026, 1, 8));
            // REQ scope: TASK 304 excluded, template-mismatch 303 excluded
            assertEquals(2L, delivery.getSummary().getDeliveredCount());
            assertEquals(1L, delivery.getSummary().getPrevious().getDeliveredCount());
            var samples = delivery.getSamples();
            assertEquals(List.of(301L, 302L),
                    samples.stream().map(RequirementDeliveryVO.Sample::getWorkitemId).toList());
            // 301: 01-05 08:00 first formal dispatch → 01-06 10:00 completion = 26h; 302 has no dispatch, its duration is a missing sample
            assertEquals(93_600L, samples.get(0).getDurationSeconds().longValue());
            assertNull(samples.get(0).getMetTarget());
            assertEquals("MISSING_DELIVERY_START", samples.get(1).getMissingReason());
            assertNull(samples.get(1).getDurationSeconds());
        }
    }

    private SqlSessionFactory factory() throws Exception {
        var configuration = new Configuration(new Environment("mysql", new JdbcTransactionFactory(), dataSource));
        configuration.setDatabaseId("autowonder-source-aware");
        for (String name : List.of("WorkitemDao", "DeliveryOverviewDao", "DashboardDao", "RequirementDeliveryDao")) {
            try (var stream = Files.newInputStream(Path.of("src/main/resources/mapping/" + name + ".xml"))) {
                new XMLMapperBuilder(stream, configuration, name, configuration.getSqlFragments()).parse();
            }
        }
        return new SqlSessionFactoryBuilder().build(configuration);
    }

    private void createSchema() {
        for (String table : List.of("workitem_event", "dispatch", "status_node", "workitem")) {
            jdbc.execute("DROP TABLE IF EXISTS " + table);
        }
        jdbc.execute("CREATE TABLE workitem (id BIGINT PRIMARY KEY, tenant_id BIGINT NOT NULL, title VARCHAR(200), "
                + "template_id BIGINT, status_node_id BIGINT, work_type VARCHAR(16), gmt_create DATETIME(3), "
                + "is_deleted TINYINT DEFAULT 0) ENGINE=InnoDB");
        jdbc.execute("CREATE TABLE status_node (id BIGINT PRIMARY KEY, tenant_id BIGINT, template_id BIGINT, "
                + "code VARCHAR(64), name VARCHAR(100), category VARCHAR(20)) ENGINE=InnoDB");
        jdbc.execute("CREATE TABLE workitem_event (id BIGINT PRIMARY KEY, tenant_id BIGINT, workitem_id BIGINT, "
                + "event_type VARCHAR(32), to_val VARCHAR(64), gmt_create DATETIME(3)) ENGINE=InnoDB");
        jdbc.execute("CREATE TABLE dispatch (id BIGINT PRIMARY KEY, tenant_id BIGINT, workitem_id BIGINT, "
                + "source_type VARCHAR(32), gmt_create DATETIME(3), is_deleted TINYINT DEFAULT 0) ENGINE=InnoDB");
    }

    private void seedRows() {
        jdbc.execute("INSERT INTO status_node VALUES "
                + "(1,9,500,'INIT','New','INIT'),(2,9,500,'IN_PROGRESS','In Progress','IN_PROGRESS'),"
                + "(3,9,500,'DONE','Done','DONE'),(4,9,500,'CANCELED','Canceled','CANCELED'),"
                + "(5,99,500,'DONE','Done','DONE')");
        jdbc.execute("INSERT INTO workitem VALUES "
                + "(301,9,'First completion',500,3,'REQ','2026-01-06 09:00:00',0),"
                + "(302,9,'Repeated completion',500,3,'REQ','2026-01-06 09:00:00',0),"
                + "(303,9,'Template mismatch',501,3,'REQ','2026-01-06 09:00:00',0),"
                + "(304,9,'Task completion',500,3,'TASK','2026-01-06 09:00:00',0),"
                + "(305,9,'Reopened not completed',500,2,'REQ','2026-01-06 09:00:00',0),"
                + "(306,9,'Canceled',500,4,'REQ','2026-01-06 09:00:00',0),"
                + "(307,9,'Exclusive upper bound',500,3,'REQ','2026-01-06 09:00:00',0),"
                + "(308,99,'Other tenant',500,5,'REQ','2026-01-06 09:00:00',0),"
                + "(309,9,'Deleted',500,3,'REQ','2026-01-06 09:00:00',1),"
                + "(310,9,'Completed in previous period',500,3,'REQ','2026-01-03 09:00:00',0)");
        jdbc.execute("INSERT INTO workitem_event VALUES "
                + "(1,9,301,'STATUS_CHANGE','DONE','2026-01-06 10:00:00'),"
                + "(2,9,302,'STATUS_CHANGE','DONE','2026-01-04 10:00:00'),"
                + "(3,9,302,'STATUS_CHANGE','DONE','2026-01-06 11:00:00'),"
                + "(4,9,303,'STATUS_CHANGE','DONE','2026-01-06 12:00:00'),"
                + "(5,9,304,'STATUS_CHANGE','DONE','2026-01-06 13:00:00'),"
                + "(6,9,305,'STATUS_CHANGE','DONE','2026-01-05 10:00:00'),"
                + "(7,9,305,'STATUS_CHANGE','IN_PROGRESS','2026-01-06 10:00:00'),"
                + "(8,9,306,'STATUS_CHANGE','DONE','2026-01-06 14:00:00'),"
                + "(9,9,307,'STATUS_CHANGE','DONE','2026-01-09 00:00:00'),"
                + "(10,99,308,'STATUS_CHANGE','DONE','2026-01-06 15:00:00'),"
                + "(11,9,309,'STATUS_CHANGE','DONE','2026-01-06 16:00:00'),"
                + "(12,9,310,'STATUS_CHANGE','DONE','2026-01-03 10:00:00')");
        jdbc.execute("INSERT INTO dispatch VALUES "
                + "(1,9,301,'SCHEDULED_TASK_RUN','2026-01-01 09:00:00',0),"
                + "(2,9,301,'WORKITEM','2026-01-05 08:00:00',0),"
                + "(3,9,301,'WORKITEM','2026-01-05 09:00:00',1)");
    }
}
