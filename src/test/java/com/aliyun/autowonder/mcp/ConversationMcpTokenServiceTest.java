package com.aliyun.autowonder.mcp;

import com.aliyun.autowonder.access.WorkspaceAccessLevel;
import com.aliyun.autowonder.auth.jwt.JwtProperties;
import com.aliyun.autowonder.auth.jwt.JwtService;
import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.common.error.ErrorCode;
import com.aliyun.autowonder.conversation.AgentConversationDO;
import com.aliyun.autowonder.conversation.AgentConversationDao;
import com.aliyun.autowonder.conversation.PlatformConversationChannel;
import com.aliyun.autowonder.conversation.PlatformIntelligenceChannelSink;
import com.aliyun.autowonder.squad.workflow.SquadWorkflowChannelSink;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.function.Executable;
import org.springframework.core.env.Environment;
import org.springframework.dao.DataAccessResourceFailureException;

import java.io.IOException;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;

import static java.nio.charset.StandardCharsets.UTF_8;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;

/**
 * The conversation MCP token is the only identity outlet of the platform Chief conversation: it
 * must always act as the conversation owner personally, and any tampering, expiry, cross-user
 * replay, or cross-tenant lookup must fail with the same unauthorized error.
 */
class ConversationMcpTokenServiceTest {
    private static final long TENANT_ID = 10002L;
    private static final long OTHER_TENANT_ID = 20001L;
    private static final long CONVERSATION_ID = 22L;
    private static final long AGENT_ID = 40013L;
    private static final long AGENT_VERSION_ID = 88L;
    private static final long NEXT_AGENT_VERSION_ID = 99L;
    private static final long OWNER_ID = 7001L;
    private static final long INTRUDER_ID = 7002L;
    private static final String SECRET = "test-secret-test-secret-test-secret-test-secret";

    private final JwtService jwtService = jwtService(SECRET);
    private AgentConversationDao conversationDao;
    private ConversationMcpTokenService tokens;

    @BeforeEach
    void setUp() {
        conversationDao = mock(AgentConversationDao.class);
        tokens = new ConversationMcpTokenService(jwtService, conversationDao);
    }

    @Test
    void legacyClarificationTokenCannotAuthorizeWithoutALegacyProcessingTurn() {
        AgentConversationDO row = conversation("WORKITEM_CLARIFICATION", null);
        stub(row);
        String token = tokens.issue(row, INTRUDER_ID);
        assertUnauthorized(() -> tokens.authenticate(token));
    }

    @Test
    void issueBindsOwnerTenantConversationAndAgentVersionIntoTheToken() {
        Map<String, Object> claims = claims(tokens.issue(platformConversation(OWNER_ID), OWNER_ID));

        assertEquals("conversation-mcp", claims.get("purpose"));
        assertEquals(OWNER_ID, number(claims, "uid"));
        assertEquals(TENANT_ID, number(claims, "workspace"));
        assertEquals(CONVERSATION_ID, number(claims, "subjectId"));
        assertEquals(AGENT_ID, number(claims, "agentId"));
        assertEquals(AGENT_VERSION_ID, number(claims, "agentVersionId"));
    }

    @Test
    void issuedTokenIsShortLivedSoAStolenTokenCannotLiveForever() {
        Map<String, Object> claims = claims(tokens.issue(platformConversation(OWNER_ID), OWNER_ID));

        assertEquals(24 * 60 * 60, number(claims, "exp") - number(claims, "iat"));
    }

    @Test
    void issueRejectsAnIncompleteConversationIdentity() {
        assertThrows(IllegalArgumentException.class, () -> tokens.issue(null, OWNER_ID));
        assertThrows(IllegalArgumentException.class,
                () -> tokens.issue(platformConversation(OWNER_ID), 0L));
        assertThrows(IllegalArgumentException.class,
                () -> tokens.issue(platformConversation(OWNER_ID), -1L));

        List<Consumer<AgentConversationDO>> breakers = List.of(
                row -> row.setId(null),
                row -> row.setTenantId(null),
                row -> row.setAgentId(null),
                row -> row.setAgentVersionId(null));
        for (Consumer<AgentConversationDO> breaker : breakers) {
            AgentConversationDO row = platformConversation(OWNER_ID);
            breaker.accept(row);
            assertThrows(IllegalArgumentException.class, () -> tokens.issue(row, OWNER_ID));
        }
    }

    @Test
    void issueRefusesToImpersonateTheOwner() {
        AgentConversationDO row = platformConversation(OWNER_ID);

        assertThrows(IllegalArgumentException.class, () -> tokens.issue(row, INTRUDER_ID));
    }

    @Test
    void issueRefusesAPlatformConversationWithoutARecordedOwner() {
        assertThrows(IllegalArgumentException.class,
                () -> tokens.issue(platformConversation(null), OWNER_ID));
    }

    @Test
    void issueKeepsServingLegacyChannelsThatHaveNoOwnerColumn() {
        for (String channel : List.of("DINGTALK", "WORKITEM_CLARIFICATION")) {
            AgentConversationDO row = conversation(channel, null);
            String token = tokens.issue(row, INTRUDER_ID);

            assertTrue(token.startsWith(ConversationMcpTokenService.PREFIX), channel);
            assertEquals(INTRUDER_ID, number(claims(token), "uid"), channel);
        }
    }

    @Test
    void authenticateActsAsTheOwnerInsideTheOwnersOwnWorkspace() {
        AgentConversationDO row = platformConversation(OWNER_ID);
        stub(row);

        McpAccessTokenService.Principal principal =
                tokens.authenticate(tokens.issue(row, OWNER_ID));

        assertEquals(TENANT_ID, principal.workspaceId());
        assertEquals(OWNER_ID, principal.userId());
        assertEquals(CONVERSATION_ID, principal.tokenId());
        // Platform conversation tokens have a read-only ceiling; generic write tools cannot pass.
        assertEquals(WorkspaceAccessLevel.READ_ONLY, principal.accessLevel());
        assertEquals(McpAccessTokenService.CredentialType.CONVERSATION, principal.credentialType());
        assertTrue(principal.isWorkspaceScoped());
    }

    @Test
    void theReadOnlyCeilingCannotSatisfyAGenericWriteTool() {
        AgentConversationDO row = platformConversation(OWNER_ID);
        stub(row);

        WorkspaceAccessLevel ceiling =
                tokens.authenticate(tokens.issue(row, OWNER_ID)).accessLevel();

        // The gate compares levels, not token origin, so a read-only ceiling cannot be elevated to write permission no matter whom it represents.
        assertTrue(ceiling.allows(WorkspaceAccessLevel.READ_ONLY));
        assertFalse(ceiling.allows(WorkspaceAccessLevel.READ_WRITE));
        assertFalse(ceiling.allows(WorkspaceAccessLevel.ADMIN));
    }

    @Test
    void backgroundPlatformInternalTokensAreReadOnlyEvenWithoutAnOwner() {
        AgentConversationDO row = conversation(PlatformIntelligenceChannelSink.CHANNEL, null);
        stub(row);

        McpAccessTokenService.Principal principal = tokens.authenticate(tokens.issue(row, OWNER_ID));

        // The background one-shot check only judges text: the token is capped at read-only and does not become invalid for lacking an owner.
        assertEquals(WorkspaceAccessLevel.READ_ONLY, principal.accessLevel());
        assertEquals(OWNER_ID, principal.userId());
    }

    @Test
    void legacyChannelsKeepTheReadWriteCeilingTheyHadBefore() {
        var turns = mock(com.aliyun.autowonder.conversation.AgentConversationTurnDao.class);
        var legacy = new com.aliyun.autowonder.conversation.AgentConversationTurnDO();
        legacy.setTenantId(TENANT_ID); legacy.setConversationId(CONVERSATION_ID);
        legacy.setDirection("IN"); legacy.setStatus("PROCESSING");
        when(turns.findProcessingInbound(TENANT_ID, CONVERSATION_ID)).thenReturn(legacy);
        tokens = new ConversationMcpTokenService(jwtService, conversationDao, turns, null);
        for (String channel : List.of("DINGTALK", "WORKITEM_CLARIFICATION")) {
            AgentConversationDO row = conversation(channel, null);
            stub(row);

            McpAccessTokenService.Principal principal =
                    tokens.authenticate(tokens.issue(row, INTRUDER_ID));

            // Clarification conversations must be able to upload the confirmed draft and advance the work item status; downgrading them would break existing capability outright.
            assertEquals(WorkspaceAccessLevel.READ_WRITE, principal.accessLevel(), channel);
        }
    }

    @Test
    void workflowConversationIsOwnerBoundWithTheReadOnlyCeiling() {
        AgentConversationDO row = conversation(SquadWorkflowChannelSink.CHANNEL, OWNER_ID);
        stub(row);

        assertThrows(IllegalArgumentException.class, () -> tokens.issue(row, INTRUDER_ID));

        McpAccessTokenService.Principal principal =
                tokens.authenticate(tokens.issue(row, OWNER_ID));
        assertEquals(OWNER_ID, principal.userId());
        // Workflow analysis may only submit the diagram; it must not carry project write permission.
        assertEquals(WorkspaceAccessLevel.READ_ONLY, principal.accessLevel());
    }

    @Test
    void workflowConversationRejectsATokenAfterItsOwnerWasReassigned() {
        AgentConversationDO row = conversation(SquadWorkflowChannelSink.CHANNEL, OWNER_ID);
        stub(row);
        String token = tokens.issue(row, OWNER_ID);

        row.setOwnerUserId(INTRUDER_ID);

        assertUnauthorized(() -> tokens.authenticate(token));
    }

    @Test
    void workflowConversationWithoutARecordedOwnerCannotIssueAToken() {
        AgentConversationDO row = conversation(SquadWorkflowChannelSink.CHANNEL, null);

        assertThrows(IllegalArgumentException.class, () -> tokens.issue(row, OWNER_ID));
    }

    @Test
    void authenticateRejectsTokensWithoutTheConversationPrefix() {
        AgentConversationDO row = platformConversation(OWNER_ID);
        stub(row);
        String token = tokens.issue(row, OWNER_ID);

        assertUnauthorized(() -> tokens.authenticate(null));
        assertUnauthorized(() -> tokens.authenticate(""));
        assertUnauthorized(() -> tokens.authenticate(token.substring(
                ConversationMcpTokenService.PREFIX.length())));
        assertUnauthorized(() -> tokens.authenticate(
                DispatchMcpTokenService.PREFIX + token.substring(
                        ConversationMcpTokenService.PREFIX.length())));
        assertUnauthorized(() -> tokens.authenticate(
                ConversationMcpTokenService.PREFIX + "not-a-jwt"));
    }

    @Test
    void authenticateRejectsATokenWhoseOwnerClaimWasRewritten() {
        AgentConversationDO row = platformConversation(OWNER_ID);
        stub(row);
        // The intruder holds a validly signed token whose uid is their own, and tries to rewrite the uid to the owner.
        String stolen = ConversationMcpTokenService.PREFIX + jwtService.signConversation(
                INTRUDER_ID, TENANT_ID, "conversation-mcp", CONVERSATION_ID,
                AGENT_ID, AGENT_VERSION_ID, 3600L);
        String forged = rewriteClaim(stolen, "uid", OWNER_ID);

        assertUnauthorized(() -> tokens.authenticate(forged));
    }

    @Test
    void authenticateRejectsATokenSignedWithAnotherSecret() {
        AgentConversationDO row = platformConversation(OWNER_ID);
        stub(row);
        ConversationMcpTokenService foreign = new ConversationMcpTokenService(
                jwtService("another-secret-another-secret-another-secret-x"), conversationDao);

        assertUnauthorized(() -> tokens.authenticate(foreign.issue(row, OWNER_ID)));
    }

    @Test
    void authenticateRejectsATokenMintedForAnotherPurpose() {
        AgentConversationDO row = platformConversation(OWNER_ID);
        stub(row);
        String dispatchPurpose = ConversationMcpTokenService.PREFIX + jwtService.signConversation(
                OWNER_ID, TENANT_ID, "dispatch-mcp", CONVERSATION_ID, AGENT_ID, AGENT_VERSION_ID, 60L);

        assertUnauthorized(() -> tokens.authenticate(dispatchPurpose));
    }

    @Test
    void authenticateRejectsTheOlderScopedTokenThatCarriesNoAgentBinding() {
        AgentConversationDO row = platformConversation(OWNER_ID);
        stub(row);
        // The old format can still be signed validly, but it has no agent binding and must not be usable as a downgraded conversation token.
        String legacy = ConversationMcpTokenService.PREFIX + jwtService.signScoped(
                OWNER_ID, TENANT_ID, "conversation-mcp", CONVERSATION_ID, 24 * 60 * 60L);

        assertUnauthorized(() -> tokens.authenticate(legacy));
    }

    @Test
    void authenticateRejectsAMissingOrInactiveConversation() {
        AgentConversationDO row = platformConversation(OWNER_ID);
        String token = tokens.issue(row, OWNER_ID);

        assertUnauthorized(() -> tokens.authenticate(token));

        row.setStatus("CLOSED");
        stub(row);
        assertUnauthorized(() -> tokens.authenticate(token));
    }

    /**
     * Non-turn (conversation) token branch: a dependency exception while reading the conversation is
     * a server-side failure and must not masquerade as credential expiry; once the dependency
     * recovers, the same token still works.
     */
    @Test
    void conversationReadFailureIsADependencyErrorNotACredentialRejection() {
        AgentConversationDO row = platformConversation(OWNER_ID);
        String token = tokens.issue(row, OWNER_ID);
        when(conversationDao.findById(TENANT_ID, CONVERSATION_ID))
                .thenThrow(new DataAccessResourceFailureException("injected database failure"));

        BizException failure = assertThrows(BizException.class, () -> tokens.authenticate(token));
        assertEquals(ErrorCode.SYSTEM_ERROR.getCode(), failure.getCode());
        assertNotEquals(ErrorCode.UNAUTHORIZED.getCode(), failure.getCode());
        assertFalse(failure.getMessage().contains("injected database failure"));
        assertFalse(failure.getMessage().contains(ErrorCode.UNAUTHORIZED.getMessage()));
        assertFalse(failure.getMessage().contains(token));

        // Restore the throwing stub with doReturn so when does not trigger the exception again.
        doReturn(row).when(conversationDao).findById(TENANT_ID, CONVERSATION_ID);
        assertEquals(OWNER_ID, tokens.authenticate(token).userId());
    }

    @Test
    void authenticateLooksTheConversationUpInItsOwnTenantOnly() {
        AgentConversationDO row = platformConversation(OWNER_ID);
        String token = tokens.issue(row, OWNER_ID);

        assertUnauthorized(() -> tokens.authenticate(token));

        // The conversation must be looked up in the token's tenant; a same-id conversation in another tenant can never be found.
        verify(conversationDao).findById(TENANT_ID, CONVERSATION_ID);
        verifyNoMoreInteractions(conversationDao);
    }

    @Test
    void authenticateRejectsATokenAfterTheConversationMovedToAnotherAgentVersion() {
        AgentConversationDO row = platformConversation(OWNER_ID);
        String token = tokens.issue(row, OWNER_ID);

        row.setAgentVersionId(NEXT_AGENT_VERSION_ID);
        stub(row);
        assertUnauthorized(() -> tokens.authenticate(token));

        row.setAgentVersionId(AGENT_VERSION_ID);
        row.setAgentId(AGENT_ID + 1);
        assertUnauthorized(() -> tokens.authenticate(token));
    }

    @Test
    void authenticateRejectsCrossUserReplayOfAnOwnersToken() {
        // The intruder first obtains a valid token on their own legacy-channel conversation, then uses it to access the owner's platform conversation.
        AgentConversationDO row = conversation("DINGTALK", null);
        String stolen = tokens.issue(row, INTRUDER_ID);
        row.setChannel(PlatformConversationChannel.CHANNEL);
        row.setOwnerUserId(OWNER_ID);
        stub(row);

        assertUnauthorized(() -> tokens.authenticate(stolen));
    }

    @Test
    void authenticateRejectsATokenThatNoLongerMatchesTheRecordedOwner() {
        AgentConversationDO row = platformConversation(OWNER_ID);
        stub(row);
        String token = tokens.issue(row, OWNER_ID);

        row.setOwnerUserId(INTRUDER_ID);

        assertUnauthorized(() -> tokens.authenticate(token));
    }

    @Test
    void authenticateRejectsAPlatformConversationWhoseOwnerColumnIsMissing() {
        AgentConversationDO row = platformConversation(OWNER_ID);
        String token = tokens.issue(row, OWNER_ID);
        row.setOwnerUserId(null);
        stub(row);

        assertUnauthorized(() -> tokens.authenticate(token));
    }

    @Test
    void everyRejectionSurfacesAsTheSameUnauthorizedErrorWithoutLeakingTheReason() {
        AgentConversationDO row = platformConversation(OWNER_ID);
        stub(row);
        String token = tokens.issue(row, OWNER_ID);
        List<String> rejected = List.of(
                token.substring(ConversationMcpTokenService.PREFIX.length()),
                ConversationMcpTokenService.PREFIX + "tampered",
                rewriteClaim(token, "workspace", OTHER_TENANT_ID),
                rewriteClaim(token, "subjectId", CONVERSATION_ID + 1));

        for (String candidate : rejected) {
            BizException exception =
                    assertThrows(BizException.class, () -> tokens.authenticate(candidate));
            assertEquals(ErrorCode.UNAUTHORIZED.getCode(), exception.getCode());
            assertEquals(ErrorCode.UNAUTHORIZED.getMessage(), exception.getMessage());
            assertNull(exception.getCause(), "the internal failure reason must not be attached to the exception chain");
        }
    }

    private void stub(AgentConversationDO row) {
        when(conversationDao.findById(row.getTenantId(), row.getId())).thenReturn(row);
    }

    private static AgentConversationDO platformConversation(Long ownerUserId) {
        return conversation(PlatformConversationChannel.CHANNEL, ownerUserId);
    }

    private static AgentConversationDO conversation(String channel, Long ownerUserId) {
        AgentConversationDO row = new AgentConversationDO();
        row.setId(CONVERSATION_ID);
        row.setTenantId(TENANT_ID);
        row.setChannel(channel);
        row.setOwnerUserId(ownerUserId);
        row.setAgentId(AGENT_ID);
        row.setAgentVersionId(AGENT_VERSION_ID);
        row.setStatus("ACTIVE");
        return row;
    }

    private static long number(Map<String, Object> claims, String name) {
        return ((Number) claims.get(name)).longValue();
    }

    private static Map<String, Object> claims(String token) {
        String[] parts = jwtSegments(token);
        try {
            return new ObjectMapper().readValue(Base64.getUrlDecoder().decode(parts[1]),
                    new TypeReference<Map<String, Object>>() { });
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
    }

    /**
     * Rewrites a claim without re-signing, to verify the token content is genuinely protected by the signature.
     */
    private static String rewriteClaim(String token, String claim, long value) {
        String[] parts = jwtSegments(token);
        String json = new String(Base64.getUrlDecoder().decode(parts[1]), UTF_8);
        String patched = json.replaceAll("\"" + claim + "\":-?\\d+", "\"" + claim + "\":" + value);
        assertNotEquals(json, patched, "claim [" + claim + "] must actually be rewritten");
        parts[1] = Base64.getUrlEncoder().withoutPadding().encodeToString(patched.getBytes(UTF_8));
        return ConversationMcpTokenService.PREFIX + String.join(".", parts);
    }

    private static String[] jwtSegments(String token) {
        String[] parts = token.substring(ConversationMcpTokenService.PREFIX.length()).split("\\.");
        assertEquals(3, parts.length, "a JWT must keep its three segments");
        return parts;
    }

    private static JwtService jwtService(String secret) {
        Environment environment = mock(Environment.class);
        when(environment.getActiveProfiles()).thenReturn(new String[]{"daily"});
        JwtProperties properties = new JwtProperties(environment);
        properties.setSecret(secret);
        return new JwtService(properties);
    }

    private static void assertUnauthorized(Executable executable) {
        BizException exception = assertThrows(BizException.class, executable);
        assertEquals(ErrorCode.UNAUTHORIZED.getCode(), exception.getCode());
    }
}
