package com.aliyun.autowonder.mcp;

import com.aliyun.autowonder.auth.jwt.*;
import com.aliyun.autowonder.conversation.*;
import com.aliyun.autowonder.user.*;
import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.common.error.ErrorCode;
import org.junit.jupiter.api.*;
import org.springframework.dao.DataAccessException;
import org.springframework.dao.QueryTimeoutException;
import org.springframework.dao.TransientDataAccessResourceException;
import org.springframework.jdbc.CannotGetJdbcConnectionException;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class ConversationTurnCredentialTest {
    AgentConversationDao conversations = mock(AgentConversationDao.class);
    AgentConversationTurnDao turns = mock(AgentConversationTurnDao.class);
    UserDao users = mock(UserDao.class);
    AgentConversationDO conversation = new AgentConversationDO();
    AgentConversationTurnDO turn = new AgentConversationTurnDO();
    UserDO user = new UserDO();
    ConversationMcpTokenService service;
    JwtService jwt;
    @BeforeEach void setup() {
        JwtProperties properties = new JwtProperties(mock(org.springframework.core.env.Environment.class));
        properties.setSecret("test-secret-test-secret-test-secret-test-secret");
        jwt = new JwtService(properties);
        service = new ConversationMcpTokenService(jwt, conversations, turns, users);
        conversation.setId(10L); conversation.setTenantId(20L); conversation.setAgentId(30L);
        conversation.setAgentVersionId(40L); conversation.setExecutorId(50L);
        conversation.setChannel("WORKITEM_CLARIFICATION"); conversation.setStatus("ACTIVE");
        turn.setId(60L); turn.setTenantId(20L); turn.setConversationId(10L);
        turn.setDirection("IN"); turn.setStatus("PROCESSING"); turn.setDispatchAttempt(1); turn.setSubmittedUserId(70L);
        when(conversations.findById(20L,10L)).thenReturn(conversation);
        when(turns.findByConversationTurn(20L,10L,60L)).thenReturn(turn);
        when(turns.findProcessingInbound(20L,10L)).thenReturn(turn);
        user.setId(70L); user.setStatus(0);
        when(users.findById(70L)).thenReturn(user);
        when(users.findById(71L)).thenReturn(user);
    }
    @Test void sequentialActorsAreBoundToTheirOwnTurn() {
        String first=service.issueForTurn(conversation,60L);
        var principal=service.authenticate(first);
        assertEquals(70L,principal.userId()); assertEquals(10L,principal.tokenId());
        assertEquals(60L,principal.executionScope().turnId());
        turn.setSubmittedUserId(71L); turn.setDispatchAttempt(2);
        String second=service.issueForTurn(conversation,60L);
        assertEquals(71L,service.authenticate(second).userId());
        assertThrows(BizException.class,()->service.authenticate(first));
    }
    @Test void terminalAttemptExecutorVersionAndTenantChangesInvalidateToken() {
        String token=service.issueForTurn(conversation,60L);
        turn.setStatus("SUCCESS"); assertThrows(BizException.class,()->service.authenticate(token)); turn.setStatus("PROCESSING");
        turn.setDispatchAttempt(2); assertThrows(BizException.class,()->service.authenticate(token)); turn.setDispatchAttempt(1);
        conversation.setExecutorId(51L); assertThrows(BizException.class,()->service.authenticate(token)); conversation.setExecutorId(50L);
        conversation.setAgentVersionId(41L); assertThrows(BizException.class,()->service.authenticate(token)); conversation.setAgentVersionId(40L);
        turn.setTenantId(21L); assertThrows(BizException.class,()->service.authenticate(token));
    }
    @Test void deletedOrDisabledActorIsDenied() {
        String token=service.issueForTurn(conversation,60L);
        UserDO disabled=new UserDO(); disabled.setStatus(1);
        when(users.findById(70L)).thenReturn(disabled);
        assertThrows(BizException.class,()->service.authenticate(token));
        when(users.findById(70L)).thenReturn(null);
        assertThrows(BizException.class,()->service.authenticate(token));
    }
    @Test void missingActorAndInvalidBindingsCannotIssue() {
        turn.setSubmittedUserId(null); assertThrows(RuntimeException.class,()->service.issueForTurn(conversation,60L));
        turn.setSubmittedUserId(0L); assertThrows(RuntimeException.class,()->service.issueForTurn(conversation,60L));
        turn.setSubmittedUserId(70L); turn.setDispatchAttempt(0); assertThrows(RuntimeException.class,()->service.issueForTurn(conversation,60L));
    }
    @Test void legacyClarificationOnlyAuthorizesProcessingTurnWithNoActor() {
        String token=service.issue(conversation,70L);
        assertThrows(BizException.class,()->service.authenticate(token));
        turn.setSubmittedUserId(null);
        assertEquals(70L,service.authenticate(token).userId());
        turn.setStatus("QUEUED"); assertThrows(BizException.class,()->service.authenticate(token));
    }
    @Test void revokedSignedTurnLeavesSafeDenialEvidence() {
        var audit = mock(com.aliyun.autowonder.audit.AuditLogService.class);
        org.springframework.test.util.ReflectionTestUtils.setField(service,"executionAudit",new ConversationCredentialAuditService(audit));
        String token=service.issueForTurn(conversation,60L); turn.setStatus("SUCCESS");
        assertThrows(BizException.class,()->service.authenticate(token));
        var record=org.mockito.ArgumentCaptor.forClass(com.aliyun.autowonder.audit.AuditLogRecord.class);
        verify(audit).record(record.capture());
        assertEquals(70L,record.getValue().getActorId());
        assertEquals(60L,record.getValue().getDetail().get("turnId"));
        assertEquals(false,record.getValue().getDetail().get("success"));
        assertFalse(record.getValue().getDetail().toString().contains(token));
    }
    @Test void distinctPurposePreservesLegacyRejectionAndExpires() {
        String token=service.issueForTurn(conversation,60L);
        var claims=jwt.parseConversationTurn(token.substring(ConversationMcpTokenService.PREFIX.length()));
        assertEquals("conversation-turn-mcp",claims.purpose());
        assertNotEquals("conversation-mcp",jwt.parseConversation(token.substring(ConversationMcpTokenService.PREFIX.length())).purpose());
        String expired=ConversationMcpTokenService.PREFIX+jwt.signConversationTurn(70,20,
                ConversationMcpTokenService.TURN_PURPOSE,claims.scope(),null,-1);
        assertThrows(BizException.class,()->service.authenticate(expired));
        String sameUserOtherTurn=ConversationMcpTokenService.PREFIX+jwt.signConversationTurn(70,20,
                ConversationMcpTokenService.TURN_PURPOSE,new McpAccessTokenService.ExecutionScope(10,61,1,50,30,40),null,60);
        assertThrows(BizException.class,()->service.authenticate(sameUserOtherTurn));
    }
    @Test void chiefKeepsOwnerAndReadOnlyCeiling() {
        conversation.setChannel(PlatformConversationChannel.CHANNEL); conversation.setOwnerUserId(70L);
        var principal=service.authenticate(service.issueForTurn(conversation,60L));
        assertEquals(com.aliyun.autowonder.access.WorkspaceAccessLevel.READ_ONLY,principal.accessLevel());
        turn.setSubmittedUserId(71L); assertThrows(RuntimeException.class,()->service.issueForTurn(conversation,60L));
    }

    /**
     * Bug regression: the same unexpired token works normally; a transient database exception must
     * not be reported as "Not signed in or session expired"; once the dependency recovers, the
     * original token is immediately usable again, with no renewal or token replacement.
     */
    @Test void transientConversationReadFailureIsNotReportedAsCredentialExpiry() {
        String token=service.issueForTurn(conversation,60L);
        assertEquals(70L,service.authenticate(token).userId());
        doThrow(new TransientDataAccessResourceException("injected transient database failure"))
                .when(conversations).findById(20L,10L);
        BizException failure=assertThrows(BizException.class,()->service.authenticate(token));
        assertEquals(ErrorCode.SYSTEM_ERROR.getCode(),failure.getCode());
        assertNotEquals(ErrorCode.UNAUTHORIZED.getCode(),failure.getCode());
        assertTrue(failure.getCause() instanceof DataAccessException);
        assertSafeDependencyDiagnostic(failure,"injected transient database failure",token);
        doReturn(conversation).when(conversations).findById(20L,10L);
        assertEquals(70L,service.authenticate(token).userId());
        assertEquals(60L,service.authenticate(token).executionScope().turnId());
    }

    @Test void turnAndActorReadFailuresStayDependencyErrorsAndRecover() {
        String token=service.issueForTurn(conversation,60L);
        doThrow(new QueryTimeoutException("injected turn read timeout"))
                .when(turns).findByConversationTurn(20L,10L,60L);
        BizException turnFailure=assertThrows(BizException.class,()->service.authenticate(token));
        assertEquals(ErrorCode.SYSTEM_ERROR.getCode(),turnFailure.getCode());
        assertSafeDependencyDiagnostic(turnFailure,"injected turn read timeout",token);
        doReturn(turn).when(turns).findByConversationTurn(20L,10L,60L);
        assertEquals(70L,service.authenticate(token).userId());

        doThrow(new CannotGetJdbcConnectionException("injected connection failure")).when(users).findById(70L);
        BizException userFailure=assertThrows(BizException.class,()->service.authenticate(token));
        assertEquals(ErrorCode.SYSTEM_ERROR.getCode(),userFailure.getCode());
        assertSafeDependencyDiagnostic(userFailure,"injected connection failure",token);
        doReturn(user).when(users).findById(70L);
        assertEquals(70L,service.authenticate(token).userId());
    }

    /** Genuine credential problems are still rejected by the existing rules: the same 10401, without an exception chain. */
    @Test void genuineCredentialRejectionsKeepTheUnauthorizedClassification() {
        String token=service.issueForTurn(conversation,60L);
        turn.setStatus("SUCCESS");
        BizException bindFailure=assertThrows(BizException.class,()->service.authenticate(token));
        assertEquals(ErrorCode.UNAUTHORIZED.getCode(),bindFailure.getCode());
        assertNull(bindFailure.getCause());
        turn.setStatus("PROCESSING");
        String expired=ConversationMcpTokenService.PREFIX+jwt.signConversationTurn(70,20,
                ConversationMcpTokenService.TURN_PURPOSE,
                jwt.parseConversationTurn(token.substring(ConversationMcpTokenService.PREFIX.length())).scope(),null,-1);
        BizException expiredFailure=assertThrows(BizException.class,()->service.authenticate(expired));
        assertEquals(ErrorCode.UNAUTHORIZED.getCode(),expiredFailure.getCode());
        assertNull(expiredFailure.getCause());
    }

    /** An audit write failure may only drop the audit row; it must not rewrite a dependency failure into another classification, nor swallow a credential rejection in turn. */
    @Test void auditFailureNeverMasksTheOriginalClassification() {
        var audit=mock(com.aliyun.autowonder.audit.AuditLogService.class);
        doThrow(new IllegalStateException("audit store down")).when(audit).record(any());
        org.springframework.test.util.ReflectionTestUtils.setField(service,"executionAudit",
                new ConversationCredentialAuditService(audit));
        String token=service.issueForTurn(conversation,60L);
        doThrow(new TransientDataAccessResourceException("injected transient database failure"))
                .when(conversations).findById(20L,10L);
        assertEquals(ErrorCode.SYSTEM_ERROR.getCode(),
                assertThrows(BizException.class,()->service.authenticate(token)).getCode());
        doReturn(conversation).when(conversations).findById(20L,10L);
        turn.setStatus("SUCCESS");
        assertEquals(ErrorCode.UNAUTHORIZED.getCode(),
                assertThrows(BizException.class,()->service.authenticate(token)).getCode());
    }

    /** A failed audit must still keep the credential-derived identifier and the exception category, but never the token or the exception body. */
    @Test void dependencyFailureAuditKeepsTheCauseCategoryWithoutSecrets() {
        var audit=mock(com.aliyun.autowonder.audit.AuditLogService.class);
        org.springframework.test.util.ReflectionTestUtils.setField(service,"executionAudit",
                new ConversationCredentialAuditService(audit));
        String token=service.issueForTurn(conversation,60L);
        doThrow(new TransientDataAccessResourceException("injected transient database failure"))
                .when(users).findById(70L);
        assertThrows(BizException.class,()->service.authenticate(token));
        var record=org.mockito.ArgumentCaptor.forClass(com.aliyun.autowonder.audit.AuditLogRecord.class);
        verify(audit).record(record.capture());
        assertEquals(70L,record.getValue().getActorId());
        assertEquals(60L,record.getValue().getDetail().get("turnId"));
        assertEquals(false,record.getValue().getDetail().get("success"));
        assertEquals("TransientDataAccessResourceException",record.getValue().getDetail().get("error"));
        String details=record.getValue().getDetail().toString();
        assertFalse(details.contains("injected transient database failure"));
        assertFalse(details.contains(token));
    }

    /** The client-visible dependency error text contains no injected exception body, SQL fragment, or token. */
    private static void assertSafeDependencyDiagnostic(BizException failure,String injected,String token) {
        String message=failure.getMessage();
        assertNotNull(message);
        assertFalse(message.contains(injected));
        assertFalse(message.contains(token));
        assertFalse(message.contains("Not signed in"));
        assertFalse(message.contains(ErrorCode.UNAUTHORIZED.getMessage()));
    }
}
