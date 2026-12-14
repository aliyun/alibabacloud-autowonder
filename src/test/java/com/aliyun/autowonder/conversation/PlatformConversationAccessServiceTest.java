package com.aliyun.autowonder.conversation;

import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.common.error.ErrorCode;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.function.Executable;

import java.util.Arrays;
import java.util.Date;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;

/**
 * Visibility gate for platform assistant conversations.
 *
 * <p>The hardest boundary in the work item is "whoever creates the conversation is the immutable
 * Owner"; this class is its single server-side landing point, so cover one by one the read/write
 * outcomes for the four caller kinds: Owner, grantee, stranger and admin.
 */
class PlatformConversationAccessServiceTest {

    private static final long TENANT_ID = 10002L;
    private static final long CONVERSATION_ID = 22L;
    /** Deliberately above 127: the Long cache would make reference comparisons "accidentally" pass in that range. */
    private static final long OWNER_ID = 7001L;
    private static final long GRANTEE_ID = 7002L;
    private static final long STRANGER_ID = 7003L;
    private static final long WORKSPACE_ADMIN_ID = 7004L;

    private AgentConversationDao conversationDao;
    private ConversationShareDao shareDao;
    private PlatformConversationAccessService service;

    @BeforeEach
    void setUp() {
        conversationDao = mock(AgentConversationDao.class);
        shareDao = mock(ConversationShareDao.class);
        service = new PlatformConversationAccessService(conversationDao, shareDao);
    }

    @Test
    void theOwnerCanReadAndWriteTheirOwnConversation() {
        AgentConversationDO conversation = stubOwnedConversation();

        assertSame(conversation, service.requireBodyRead(TENANT_ID, CONVERSATION_ID, OWNER_ID));
        assertSame(conversation, service.requireBodyWrite(TENANT_ID, CONVERSATION_ID, OWNER_ID));
        // The Owner does not need the share table; one extra query would be a wasted DB round trip on every request.
        verifyNoInteractions(shareDao);
    }

    @Test
    void aReadGranteeCanReadTheBodyButNotWrite() {
        stubOwnedConversation();
        when(shareDao.findActive(TENANT_ID, CONVERSATION_ID, GRANTEE_ID))
                .thenReturn(share(GRANTEE_ID, "READ"));

        assertThrowsOpaque(() -> service.requireBodyRead(TENANT_ID, CONVERSATION_ID, GRANTEE_ID));
        assertThrowsOpaque(() -> service.requireBodyWrite(TENANT_ID, CONVERSATION_ID, GRANTEE_ID));
        verifyNoInteractions(shareDao);
    }

    @Test
    void aStrangerGetsTheSameOpaqueErrorForReadAndWrite() {
        stubOwnedConversation();
        when(shareDao.findActive(TENANT_ID, CONVERSATION_ID, STRANGER_ID)).thenReturn(null);

        // Reads and writes must return the same code: if they differ, anyone with a conversation id could probe whether it really exists.
        assertThrowsOpaque(() -> service.requireBodyRead(TENANT_ID, CONVERSATION_ID, STRANGER_ID));
        assertThrowsOpaque(() -> service.requireBodyWrite(TENANT_ID, CONVERSATION_ID, STRANGER_ID));
    }

    @Test
    void aWorkspaceAdminIsNotExemptFromTheOwnerBoundary() {
        stubOwnedConversation();
        when(shareDao.findActive(TENANT_ID, CONVERSATION_ID, WORKSPACE_ADMIN_ID)).thenReturn(null);

        assertThrowsOpaque(() -> service.requireBodyRead(TENANT_ID, CONVERSATION_ID, WORKSPACE_ADMIN_ID));
        assertThrowsOpaque(() -> service.requireBodyWrite(TENANT_ID, CONVERSATION_ID, WORKSPACE_ADMIN_ID));
    }

    @Test
    void theGateOnlyDependsOnConversationOwnershipAndShareRecords() {
        // If anyone adds a workspace-role dependency to this gate, an admin bypass would silently appear:
        // being able to administer the workspace does not mean being able to chat with someone else's assistant on their behalf, still less to confirm write operations for them.
        List<String> dependencies = Arrays.stream(
                        PlatformConversationAccessService.class.getConstructors())
                .flatMap(constructor -> Arrays.stream(constructor.getParameterTypes()))
                .map(Class::getSimpleName)
                .toList();
        assertEquals(List.of("AgentConversationDao", "ConversationShareDao"), dependencies);
    }

    @Test
    void anUnauthenticatedCallerIsRejectedEvenOnSomebodyElsesConversation() {
        stubOwnedConversation();

        assertThrowsOpaque(() -> service.requireBodyRead(TENANT_ID, CONVERSATION_ID, null));
        assertThrowsOpaque(() -> service.requireBodyWrite(TENANT_ID, CONVERSATION_ID, null));
        // The gate loads the conversation before checking ownership, but without a userId it never queries the share table: there is no "anonymous grantee".
        verifyNoInteractions(shareDao);
    }

    @Test
    void aMissingTenantOrConversationIdIsRejectedWithoutHittingTheDatabase() {
        assertThrowsOpaque(() -> service.requireBodyRead(null, CONVERSATION_ID, OWNER_ID));
        assertThrowsOpaque(() -> service.requireBodyRead(TENANT_ID, null, OWNER_ID));
        assertThrowsOpaque(() -> service.requireBodyWrite(null, CONVERSATION_ID, OWNER_ID));
        assertThrowsOpaque(() -> service.requireBodyWrite(TENANT_ID, null, OWNER_ID));
        verifyNoInteractions(conversationDao);
        verifyNoInteractions(shareDao);
    }

    @Test
    void anUnknownConversationIsRejectedWithoutConsultingTheShareTable() {
        when(conversationDao.findById(TENANT_ID, CONVERSATION_ID)).thenReturn(null);

        assertThrowsOpaque(() -> service.requireBodyRead(TENANT_ID, CONVERSATION_ID, OWNER_ID));
        assertThrowsOpaque(() -> service.requireBodyWrite(TENANT_ID, CONVERSATION_ID, OWNER_ID));
        verifyNoInteractions(shareDao);
    }

    @Test
    void theConversationIsAlwaysLookedUpInsideTheCallersOwnTenant() {
        stubOwnedConversation();

        service.requireBodyRead(TENANT_ID, CONVERSATION_ID, OWNER_ID);

        verify(conversationDao).findById(TENANT_ID, CONVERSATION_ID);
        verifyNoMoreInteractions(conversationDao);
    }

    @Test
    void aSoftDeletedConversationDisappearsEvenForItsOwner() {
        AgentConversationDO conversation = ownedConversation();
        conversation.setDeletedAt(new Date());
        when(conversationDao.findById(TENANT_ID, CONVERSATION_ID)).thenReturn(conversation);

        assertThrowsOpaque(() -> service.requireBodyRead(TENANT_ID, CONVERSATION_ID, OWNER_ID));
        assertThrowsOpaque(() -> service.requireBodyWrite(TENANT_ID, CONVERSATION_ID, OWNER_ID));
        verifyNoInteractions(shareDao);
    }

    @Test
    void legacyChannelConversationsAreUnreachableThroughThePlatformGate() {
        // The platform assistant entry must not become a back door for reading someone else's clarification records around work item permissions, and vice versa.
        for (String channel : List.of("WORKITEM_CLARIFICATION", "DINGTALK",
                PlatformIntelligenceChannelSink.CHANNEL)) {
            AgentConversationDO conversation = ownedConversation();
            conversation.setChannel(channel);
            when(conversationDao.findById(TENANT_ID, CONVERSATION_ID)).thenReturn(conversation);

            assertThrowsOpaque(() -> service.requireBodyRead(TENANT_ID, CONVERSATION_ID, OWNER_ID),
                    "channel=" + channel);
            assertThrowsOpaque(() -> service.requireBodyWrite(TENANT_ID, CONVERSATION_ID, OWNER_ID),
                    "channel=" + channel);
        }
        verifyNoInteractions(shareDao);
    }

    @Test
    void aConversationWhoseOwnerColumnIsMissingHasNobodyWhoCanWrite() {
        AgentConversationDO conversation = ownedConversation();
        conversation.setOwnerUserId(null);
        when(conversationDao.findById(TENANT_ID, CONVERSATION_ID)).thenReturn(conversation);
        when(shareDao.findActive(TENANT_ID, CONVERSATION_ID, OWNER_ID)).thenReturn(null);

        assertFalse(service.isOwner(conversation, OWNER_ID));
        assertThrowsOpaque(() -> service.requireBodyWrite(TENANT_ID, CONVERSATION_ID, OWNER_ID));
    }

    @Test
    void onlyAnActiveReadOnlyGrantCountsAsAShare() {
        stubOwnedConversation();
        when(shareDao.findActive(TENANT_ID, CONVERSATION_ID, GRANTEE_ID))
                .thenReturn(share(GRANTEE_ID, "WRITE"));

        // Sharing grants read-only permission only; any other permission value means the data was tampered with, so admit nothing.
        assertThrowsOpaque(() -> service.requireBodyRead(TENANT_ID, CONVERSATION_ID, GRANTEE_ID));
        assertThrowsOpaque(() -> service.requireBodyWrite(TENANT_ID, CONVERSATION_ID, GRANTEE_ID));
    }

    @Test
    void aRevokedShareGrantsNothing() {
        stubOwnedConversation();
        when(shareDao.findActive(TENANT_ID, CONVERSATION_ID, GRANTEE_ID)).thenReturn(null);

        assertThrowsOpaque(() -> service.requireBodyRead(TENANT_ID, CONVERSATION_ID, GRANTEE_ID));
        verifyNoInteractions(shareDao);
        verifyNoMoreInteractions(shareDao);
    }

    @Test
    void isOwnerComparesIdsByValueNotByReference() {
        AgentConversationDO conversation = ownedConversation();
        conversation.setOwnerUserId(Long.valueOf(OWNER_ID));

        assertTrue(service.isOwner(conversation, Long.valueOf(OWNER_ID)));
        assertFalse(service.isOwner(conversation, GRANTEE_ID));
        assertFalse(service.isOwner(conversation, null));
        assertFalse(service.isOwner(null, OWNER_ID));
    }

    private AgentConversationDO stubOwnedConversation() {
        AgentConversationDO conversation = ownedConversation();
        when(conversationDao.findById(TENANT_ID, CONVERSATION_ID)).thenReturn(conversation);
        return conversation;
    }

    private static AgentConversationDO ownedConversation() {
        AgentConversationDO conversation = new AgentConversationDO();
        conversation.setId(CONVERSATION_ID);
        conversation.setTenantId(TENANT_ID);
        conversation.setChannel(PlatformConversationChannel.CHANNEL);
        conversation.setOwnerUserId(OWNER_ID);
        conversation.setStatus("ACTIVE");
        return conversation;
    }

    private static ConversationShareDO share(long granteeUserId, String permission) {
        ConversationShareDO share = new ConversationShareDO();
        share.setTenantId(TENANT_ID);
        share.setConversationId(CONVERSATION_ID);
        share.setGranteeUserId(granteeUserId);
        share.setPermission(permission);
        share.setCreatedBy(OWNER_ID);
        return share;
    }

    /** "Not found" and "no permission" must be the same response, down to the message. */
    private static void assertThrowsOpaque(Executable executable) {
        assertThrowsOpaque(executable, null);
    }

    private static void assertThrowsOpaque(Executable executable, String message) {
        BizException exception = assertThrows(BizException.class, executable, message);
        assertEquals(ErrorCode.PLATFORM_CONVERSATION_NOT_FOUND_OR_NO_PERMISSION.getCode(),
                exception.getCode(), message);
        assertEquals(ErrorCode.PLATFORM_CONVERSATION_NOT_FOUND_OR_NO_PERMISSION.getMessage(),
                exception.getMessage(), message);
    }
}
