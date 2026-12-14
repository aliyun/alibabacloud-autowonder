package com.aliyun.autowonder.conversation;

import org.apache.ibatis.io.Resources;
import org.apache.ibatis.session.SqlSessionFactory;
import org.apache.ibatis.session.SqlSessionFactoryBuilder;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mybatis.spring.SqlSessionTemplate;

import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.Statement;
import java.util.Date;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * H2-based persistence regression tests for platform assistant conversations. Every assertion revolves
 * around one non-negotiable boundary: the SQL itself must pin down tenant / channel / owner_user_id,
 * and any unauthorized read or write must come up empty at the DAO layer, instead of hoping the upper
 * layers remember to check the Owner again every time.
 */
class PlatformConversationDaoTest {

    static final long TENANT = 1L;
    static final long AGENT = 40013L;
    static final long OWNER = 7001L;
    static final long INTRUDER = 7002L;
    static final String JDBC_URL =
            "jdbc:h2:mem:platform_conversation_test;MODE=MySQL;DB_CLOSE_DELAY=-1";

    static AgentConversationTurnDao turnDao;
    static AgentConversationDao conversationDao;
    static ConversationShareDao shareDao;
    static ConversationTurnArtifactDao turnArtifactDao;

    @BeforeAll
    static void initDb() throws Exception {
        try (InputStream in = Resources.getResourceAsStream(
                "mybatis-platform-conversation-test-config.xml")) {
            SqlSessionFactory factory = new SqlSessionFactoryBuilder().build(in);
            SqlSessionTemplate template = new SqlSessionTemplate(factory);
            turnDao = template.getMapper(AgentConversationTurnDao.class);
            conversationDao = template.getMapper(AgentConversationDao.class);
            shareDao = template.getMapper(ConversationShareDao.class);
            turnArtifactDao = template.getMapper(ConversationTurnArtifactDao.class);
        }
        execScript("platform-conversation-schema-h2.sql");
    }

    @BeforeEach
    void cleanTables() throws Exception {
        try (Connection c = DriverManager.getConnection(JDBC_URL, "sa", "");
             Statement st = c.createStatement()) {
            st.execute("DELETE FROM agent_conversation_turn");
            st.execute("DELETE FROM agent_conversation");
            st.execute("DELETE FROM conversation_share");
            st.execute("DELETE FROM conversation_turn_artifact");
        }
    }

    @Test
    void activeMetadataFindsProcessingBehindFiftyOnePersistedQueuedTurns() throws Exception {
        var processing = new AgentConversationTurnDO(); processing.setTenantId(TENANT);
        processing.setConversationId(77L); processing.setDirection("IN"); processing.setStatus("PROCESSING");
        processing.setContent("a long active prompt"); turnDao.insert(processing);
        for (int i = 0; i < 51; i++) {
            var queued = new AgentConversationTurnDO(); queued.setTenantId(TENANT);
            queued.setConversationId(77L); queued.setDirection("IN"); queued.setStatus("QUEUED");
            queued.setContent("queued-" + i); turnDao.insert(queued);
        }
        try (Connection c = DriverManager.getConnection(JDBC_URL, "sa", ""); Statement st = c.createStatement();
                var latest = st.executeQuery("SELECT id, status FROM agent_conversation_turn "
                        + "WHERE tenant_id = 1 AND conversation_id = 77 ORDER BY id DESC LIMIT 50")) {
            int count = 0;
            while (latest.next()) {
                assertEquals("QUEUED", latest.getString("status"));
                assertTrue(latest.getLong("id") > processing.getId()); count++;
            }
            assertEquals(50, count);
        }
        var active = turnDao.findActiveHistoryTurn(TENANT, 77L);
        assertEquals(processing.getId(), active.getId());
        assertEquals("PROCESSING", active.getStatus());
        assertNull(active.getContent());
        assertNull(turnDao.findActiveHistoryTurn(2L, 77L));
        assertNull(turnDao.findActiveHistoryTurn(TENANT, 78L));
    }

    @Test
    void turnSenderSurvivesDalRoundTripAndLegacyRemainsNull() {
        for (Long actor : new Long[] {7001L, 7002L, null}) {
            AgentConversationTurnDO turn = new AgentConversationTurnDO();
            turn.setTenantId(TENANT);
            turn.setConversationId(77L);
            turn.setDirection("IN");
            turn.setStatus("QUEUED");
            turn.setExternalMsgId("actor-" + actor);
            turn.setSubmittedUserId(actor);
            assertEquals(1, turnDao.insert(turn));
            assertEquals(actor, turnDao.findByExternalMsgId(TENANT, turn.getExternalMsgId()).getSubmittedUserId());
            assertEquals(actor, turnDao.findByConversationTurn(TENANT, 77L, turn.getId()).getSubmittedUserId());
        }
        assertEquals(3, turnDao.listTurnsByConversation(TENANT, 77L).size());
    }

    private static void execScript(String resource) throws Exception {
        String sql;
        try (InputStream in = Resources.getResourceAsStream(resource)) {
            sql = new String(in.readAllBytes(), StandardCharsets.UTF_8);
        }
        try (Connection c = DriverManager.getConnection(JDBC_URL, "sa", "");
             Statement st = c.createStatement()) {
            for (String stmt : sql.split(";")) {
                if (!stmt.isBlank()) {
                    st.execute(stmt);
                }
            }
        }
    }

    private AgentConversationDO platform(String opaqueId, long ownerUserId, long lastTurnMillisAgo) {
        AgentConversationDO row = new AgentConversationDO();
        row.setTenantId(TENANT);
        row.setOwnerUserId(ownerUserId);
        row.setAgentId(AGENT);
        row.setChannel(PlatformConversationChannel.CHANNEL);
        row.setChannelConversationId(opaqueId);
        row.setTitle("Conversation " + opaqueId);
        row.setTitleSource("AUTO");
        row.setStatus("ACTIVE");
        row.setLastTurnAt(new Date(System.currentTimeMillis() - lastTurnMillisAgo));
        return row;
    }

    private long insertPlatform(String opaqueId, long ownerUserId, long lastTurnMillisAgo) {
        AgentConversationDO row = platform(opaqueId, ownerUserId, lastTurnMillisAgo);
        assertEquals(1, conversationDao.insert(row));
        assertNotNull(row.getId());
        return row.getId();
    }

    /** insert must persist owner_user_id, otherwise the Owner boundary is lost from the very first row. */
    @Test
    void insertPersistsImmutableOwnerAndTitle() {
        long id = insertPlatform("conv-owner", OWNER, 0);

        AgentConversationDO loaded = conversationDao.findById(TENANT, id);
        assertEquals(OWNER, loaded.getOwnerUserId());
        assertEquals(PlatformConversationChannel.CHANNEL, loaded.getChannel());
        assertEquals("Conversation conv-owner", loaded.getTitle());
        assertEquals("AUTO", loaded.getTitleSource());
        assertNull(loaded.getArchivedAt());
        assertNull(loaded.getDeletedAt());
    }

    /** The history list is the highest-frequency read path; other people's conversations, other channels and deleted ones must never appear. */
    @Test
    void listPlatformByOwnerOnlySeesTheCallersOwnLiveConversations() {
        long mine = insertPlatform("conv-mine", OWNER, 0);
        insertPlatform("conv-theirs", INTRUDER, 0);
        long deleted = insertPlatform("conv-deleted", OWNER, 0);
        assertEquals(1, conversationDao.markPlatformDeleted(TENANT, deleted, OWNER, new Date()));

        AgentConversationDO legacy = new AgentConversationDO();
        legacy.setTenantId(TENANT);
        legacy.setAgentId(AGENT);
        legacy.setChannel("WORKITEM_CLARIFICATION");
        legacy.setChannelConversationId("conv-legacy");
        legacy.setStatus("ACTIVE");
        assertEquals(1, conversationDao.insert(legacy));

        List<AgentConversationDO> rows =
                conversationDao.listPlatformByOwner(TENANT, OWNER, null, null, 20, 0);

        assertEquals(1, rows.size());
        assertEquals(mine, rows.get(0).getId());
    }

    /** Cross-tenant / cross-Owner guesses must all come up empty; this is the only fallback once a share link is forwarded. */
    @Test
    void listPlatformByOwnerIsScopedToTenantAndOwner() {
        insertPlatform("conv-mine", OWNER, 0);

        assertTrue(conversationDao.listPlatformByOwner(TENANT + 1, OWNER, null, null, 20, 0).isEmpty());
        assertTrue(conversationDao.listPlatformByOwner(TENANT, INTRUDER, null, null, 20, 0).isEmpty());
    }

    @Test
    void listPlatformByOwnerSplitsArchivedFromActive() {
        long active = insertPlatform("conv-active", OWNER, 0);
        long archived = insertPlatform("conv-archived", OWNER, 0);
        conversationDao.updatePlatformMetadata(TENANT, archived, OWNER, null, null, new Date());

        assertEquals(List.of(active), ids(conversationDao.listPlatformByOwner(TENANT, OWNER, false, null, 20, 0)));
        assertEquals(List.of(archived), ids(conversationDao.listPlatformByOwner(TENANT, OWNER, true, null, 20, 0)));
        assertEquals(List.of(archived, active),
                ids(conversationDao.listPlatformByOwner(TENANT, OWNER, null, null, 20, 0)));
    }

    /** Search fuzzy-matches only title and opaque id, and must not use search to bypass the Owner filter. */
    @Test
    void listPlatformByOwnerFiltersByKeywordWithinTheOwner() {
        long alpha = insertPlatform("conv-alpha", OWNER, 0);
        long beta = insertPlatform("conv-beta", OWNER, 0);
        conversationDao.updatePlatformMetadata(TENANT, beta, OWNER, "Monthly release plan", "USER", null);
        insertPlatform("conv-alpha-intruder", INTRUDER, 0);

        // An intruder conversation with the same name must be blocked by the Owner filter, leaving only your own row.
        assertEquals(List.of(alpha),
                ids(conversationDao.listPlatformByOwner(TENANT, OWNER, null, "conv-alpha", 20, 0)));
        assertEquals(List.of(beta),
                ids(conversationDao.listPlatformByOwner(TENANT, OWNER, null, "release plan", 20, 0)));
        assertTrue(conversationDao.listPlatformByOwner(TENANT, OWNER, null, "intruder", 20, 0).isEmpty());
        // An empty string means no filter; trimming blank strings is the service layer's job, not asserted at the DAO.
        assertEquals(2, conversationDao.listPlatformByOwner(TENANT, OWNER, null, "", 20, 0).size());
    }

    /** Sidebar order must put the most recent turn first; paging must neither duplicate nor skip. */
    @Test
    void listPlatformByOwnerOrdersByLastTurnAndPages() {
        long stale = insertPlatform("conv-stale", OWNER, 60_000);
        long fresh = insertPlatform("conv-fresh", OWNER, 0);

        assertEquals(List.of(fresh, stale),
                ids(conversationDao.listPlatformByOwner(TENANT, OWNER, null, null, 20, 0)));
        assertEquals(List.of(fresh),
                ids(conversationDao.listPlatformByOwner(TENANT, OWNER, null, null, 1, 0)));
        assertEquals(List.of(stale),
                ids(conversationDao.listPlatformByOwner(TENANT, OWNER, null, null, 1, 1)));
    }

    /** Renaming records title_source as USER; afterwards auto titles must never overwrite the user's manual change. */
    @Test
    void updatePlatformMetadataRenamesAndMarksUserSource() {
        long id = insertPlatform("conv-rename", OWNER, 0);

        assertEquals(1, conversationDao.updatePlatformMetadata(TENANT, id, OWNER, "My title", "USER", null));

        AgentConversationDO renamed = conversationDao.findById(TENANT, id);
        assertEquals("My title", renamed.getTitle());
        assertEquals("USER", renamed.getTitleSource());
        assertNull(renamed.getArchivedAt());
    }

    /** Archive and unarchive share one statement: passing a timestamp archives, passing null restores. */
    @Test
    void updatePlatformMetadataArchivesAndRestores() {
        long id = insertPlatform("conv-archive", OWNER, 0);
        Date archivedAt = new Date();

        assertEquals(1, conversationDao.updatePlatformMetadata(TENANT, id, OWNER, null, null, archivedAt));
        assertNotNull(conversationDao.findById(TENANT, id).getArchivedAt());

        assertEquals(1, conversationDao.updatePlatformMetadata(TENANT, id, OWNER, null, null, null));
        assertNull(conversationDao.findById(TENANT, id).getArchivedAt());
    }

    /** A non-Owner write must affect 0 rows, even with the conversation ID in hand. */
    @Test
    void updatePlatformMetadataRefusesNonOwner() {
        long id = insertPlatform("conv-guard", OWNER, 0);

        assertEquals(0, conversationDao.updatePlatformMetadata(TENANT, id, INTRUDER, "hijack", "USER", null));
        assertEquals(0, conversationDao.updatePlatformMetadata(TENANT + 1, id, OWNER, "hijack", "USER", null));
        assertEquals("Conversation conv-guard", conversationDao.findById(TENANT, id).getTitle());
    }

    /** Legacy channels have no Owner; the platform-side write statements must be completely ineffective on them. */
    @Test
    void updatePlatformMetadataDoesNotTouchLegacyChannels() {
        AgentConversationDO legacy = new AgentConversationDO();
        legacy.setTenantId(TENANT);
        legacy.setAgentId(AGENT);
        legacy.setChannel("WORKITEM_CLARIFICATION");
        legacy.setChannelConversationId("conv-legacy");
        legacy.setStatus("ACTIVE");
        assertEquals(1, conversationDao.insert(legacy));

        assertEquals(0, conversationDao.updatePlatformMetadata(TENANT, legacy.getId(), OWNER, "hijack", "USER", null));
        assertEquals(0, conversationDao.markPlatformDeleted(TENANT, legacy.getId(), OWNER, new Date()));
        assertNull(conversationDao.findById(TENANT, legacy.getId()).getDeletedAt());
    }

    @Test
    void markPlatformDeletedIsOwnerScopedAndIdempotent() {
        long id = insertPlatform("conv-delete", OWNER, 0);

        assertEquals(0, conversationDao.markPlatformDeleted(TENANT, id, INTRUDER, new Date()));
        assertEquals(1, conversationDao.markPlatformDeleted(TENANT, id, OWNER, new Date()));
        // The second delete must affect 0 rows; repeated clicks must not push deleted_at later.
        assertEquals(0, conversationDao.markPlatformDeleted(TENANT, id, OWNER, new Date()));
        assertNotNull(conversationDao.findById(TENANT, id).getDeletedAt());
        assertTrue(conversationDao.listPlatformByOwner(TENANT, OWNER, null, null, 20, 0).isEmpty());
    }

    /** Sharing with the same person again must not hit uk_conversation_grantee; it must revive that row in place. */
    @Test
    void upsertReadShareKeepsOneRowPerGrantee() {
        long conversation = insertPlatform("conv-share", OWNER, 0);

        assertEquals(1, shareDao.upsertReadShare(TENANT, conversation, INTRUDER, OWNER));
        shareDao.upsertReadShare(TENANT, conversation, INTRUDER, OWNER);

        List<ConversationShareDO> shares = shareDao.listActive(TENANT, conversation);
        assertEquals(1, shares.size());
        assertEquals("READ", shares.get(0).getPermission());
        assertEquals(OWNER, shares.get(0).getCreatedBy());
    }

    /** Revoke then share again is a common operation; it must reuse the same row and clear revoked_at. */
    @Test
    void revokeThenReshareReusesTheSameRow() {
        long conversation = insertPlatform("conv-reshare", OWNER, 0);
        shareDao.upsertReadShare(TENANT, conversation, INTRUDER, OWNER);

        assertEquals(1, shareDao.revoke(TENANT, conversation, INTRUDER, OWNER, new Date()));
        assertNull(shareDao.findActive(TENANT, conversation, INTRUDER));
        assertTrue(shareDao.listActive(TENANT, conversation).isEmpty());

        // Hitting an already-revoked row makes ON DUPLICATE KEY UPDATE return 2 (MySQL semantics: an update counts as 2 rows),
        // so assert the observable invariant instead of the affected-row count: after revival there is still one row and revoked_at is cleared.
        shareDao.upsertReadShare(TENANT, conversation, INTRUDER, OWNER);

        List<ConversationShareDO> reshares = shareDao.listActive(TENANT, conversation);
        assertEquals(1, reshares.size());
        assertNull(reshares.get(0).getRevokedAt());
        assertNotNull(shareDao.findActive(TENANT, conversation, INTRUDER));
    }

    /** Only the Owner (created_by) may revoke; a grantee cannot unshare themselves or revoke for someone else. */
    @Test
    void revokeIsOnlyPossibleForTheShareCreator() {
        long conversation = insertPlatform("conv-revoke", OWNER, 0);
        shareDao.upsertReadShare(TENANT, conversation, INTRUDER, OWNER);

        assertEquals(0, shareDao.revoke(TENANT, conversation, INTRUDER, INTRUDER, new Date()));
        assertEquals(0, shareDao.revoke(TENANT + 1, conversation, INTRUDER, OWNER, new Date()));
        assertNotNull(shareDao.findActive(TENANT, conversation, INTRUDER));
        assertEquals(1, shareDao.revoke(TENANT, conversation, INTRUDER, OWNER, new Date()));
        // Revoking an already-revoked share again must affect 0 rows; repeated clicks must not refresh revoked_at.
        assertEquals(0, shareDao.revoke(TENANT, conversation, INTRUDER, OWNER, new Date()));
    }

    @Test
    void findActiveShareIsScopedToConversationAndGrantee() {
        long conversation = insertPlatform("conv-scope", OWNER, 0);
        long other = insertPlatform("conv-other", OWNER, 0);
        shareDao.upsertReadShare(TENANT, conversation, INTRUDER, OWNER);

        assertNotNull(shareDao.findActive(TENANT, conversation, INTRUDER));
        assertNull(shareDao.findActive(TENANT, other, INTRUDER));
        assertNull(shareDao.findActive(TENANT, conversation, OWNER));
        assertNull(shareDao.findActive(TENANT + 1, conversation, INTRUDER));
    }

    private ConversationTurnArtifactDO reference(long turnId, long artifactId, String direction,
            String mode, int order, String manifest) {
        ConversationTurnArtifactDO row = new ConversationTurnArtifactDO();
        row.setTenantId(TENANT);
        row.setConversationId(1L);
        row.setTurnId(turnId);
        row.setArtifactId(artifactId);
        row.setDirection(direction);
        row.setReferenceMode(mode);
        row.setDisplayOrder(order);
        row.setManifestJson(manifest);
        return row;
    }

    /** Within one Turn, INPUT comes before OUTPUT and same-direction rows sort by display_order, so the frontend can render in the original order. */
    @Test
    void listByTurnKeepsInputBeforeOutputInDisplayOrder() {
        turnArtifactDao.insert(reference(100L, 11L, "OUTPUT", "GENERATED", 0, "{\"n\":\"out-0\"}"));
        turnArtifactDao.insert(reference(100L, 12L, "OUTPUT", "GENERATED", 1, "{\"n\":\"out-1\"}"));
        turnArtifactDao.insert(reference(100L, 13L, "INPUT", "UPLOAD", 1, "{\"n\":\"in-1\"}"));
        turnArtifactDao.insert(reference(100L, 14L, "INPUT", "SELECTED", 0, "{\"n\":\"in-0\"}"));
        turnArtifactDao.insert(reference(101L, 15L, "INPUT", "MENTION", 0, "{\"n\":\"other-turn\"}"));

        List<ConversationTurnArtifactDO> rows = turnArtifactDao.listByTurn(TENANT, 100L);

        assertEquals(List.of(14L, 13L, 11L, 12L), rows.stream()
                .map(ConversationTurnArtifactDO::getArtifactId).toList());
        assertEquals("{\"n\":\"in-0\"}", rows.get(0).getManifestJson());
        assertEquals("SELECTED", rows.get(0).getReferenceMode());
        assertTrue(turnArtifactDao.listByTurn(TENANT + 1, 100L).isEmpty());
    }

    /**
     * uk_turn_artifact_direction is the fallback for redelivery and retries: one Turn + one file + one
     * direction may have only one row, but INPUT and OUTPUT are independent and must not displace each other.
     */
    @Test
    void turnArtifactUniqueKeyBlocksDuplicateDirectionOnly() {
        turnArtifactDao.insert(reference(100L, 11L, "INPUT", "UPLOAD", 0, "{\"v\":1}"));

        assertThrows(Exception.class,
                () -> turnArtifactDao.insert(reference(100L, 11L, "INPUT", "UPLOAD", 0, "{\"v\":2}")));
        assertEquals(1, turnArtifactDao.insert(reference(100L, 11L, "OUTPUT", "GENERATED", 0, "{\"v\":3}")));

        List<ConversationTurnArtifactDO> rows = turnArtifactDao.listByTurn(TENANT, 100L);
        assertEquals(2, rows.size());
        // A rejected duplicate insert must not rewrite the already-frozen manifest.
        assertEquals("{\"v\":1}", rows.get(0).getManifestJson());
    }

    @Test
    void listByConversationPagesNewestTurnFirst() {
        turnArtifactDao.insert(reference(100L, 11L, "INPUT", "UPLOAD", 0, "{}"));
        turnArtifactDao.insert(reference(200L, 12L, "INPUT", "UPLOAD", 0, "{}"));
        turnArtifactDao.insert(reference(200L, 13L, "OUTPUT", "GENERATED", 0, "{}"));

        assertEquals(List.of(12L, 13L, 11L), turnArtifactDao.listByConversation(TENANT, 1L, 20, 0)
                .stream().map(ConversationTurnArtifactDO::getArtifactId).toList());
        assertEquals(List.of(12L, 13L), turnArtifactDao.listByConversation(TENANT, 1L, 2, 0)
                .stream().map(ConversationTurnArtifactDO::getArtifactId).toList());
        assertEquals(List.of(11L), turnArtifactDao.listByConversation(TENANT, 1L, 2, 2)
                .stream().map(ConversationTurnArtifactDO::getArtifactId).toList());
        assertTrue(turnArtifactDao.listByConversation(TENANT, 2L, 20, 0).isEmpty());
    }

    private List<Long> ids(List<AgentConversationDO> rows) {
        return rows.stream().map(AgentConversationDO::getId).toList();
    }
}
