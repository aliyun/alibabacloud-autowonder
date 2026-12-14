package com.aliyun.autowonder.conversation;

import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.common.error.ErrorCode;
import org.springframework.stereotype.Service;

/**
 * The single visibility gate for platform assistant conversations.
 *
 * <p>The person who created the conversation is the immutable Owner: reads and writes always belong
 * to the Owner personally; historical share records no longer grant access. There is deliberately no
 * workspace-admin bypass here — being able to administer the workspace does not mean being able to
 * chat with someone else's assistant on their behalf, still less to confirm write operations for them.
 */
@Service
public class PlatformConversationAccessService {

    private final AgentConversationDao conversationDao;
    private final ConversationShareDao shareDao;

    public PlatformConversationAccessService(AgentConversationDao conversationDao,
            ConversationShareDao shareDao) {
        this.conversationDao = conversationDao;
        this.shareDao = shareDao;
    }

    /** Only the Owner may read the conversation body; everyone else gets an error indistinguishable from "not found". */
    public AgentConversationDO requireBodyRead(Long tenantId, Long conversationId, Long userId) {
        AgentConversationDO conversation = loadPlatformConversation(tenantId, conversationId);
        if (isOwner(conversation, userId)) {
            return conversation;
        }
        throw new BizException(ErrorCode.PLATFORM_CONVERSATION_NOT_FOUND_OR_NO_PERMISSION);
    }

    /** Renaming, archiving, deleting, sending messages and confirming write operations all recognize only the Owner. */
    public AgentConversationDO requireBodyWrite(Long tenantId, Long conversationId, Long userId) {
        AgentConversationDO conversation = loadPlatformConversation(tenantId, conversationId);
        if (isOwner(conversation, userId)) {
            return conversation;
        }
        throw new BizException(ErrorCode.PLATFORM_CONVERSATION_NOT_FOUND_OR_NO_PERMISSION);
    }

    public boolean isOwner(AgentConversationDO conversation, Long userId) {
        Long owner = conversation == null ? null : conversation.getOwnerUserId();
        return owner != null && userId != null && owner.longValue() == userId.longValue();
    }

    /**
     * Conversations on legacy channels (DingTalk, work item clarification) are uniformly treated as
     * nonexistent here: the platform assistant entry must not become a back door for reading someone
     * else's clarification records around work item permissions, and vice versa.
     */
    private AgentConversationDO loadPlatformConversation(Long tenantId, Long conversationId) {
        if (tenantId == null || conversationId == null) {
            throw new BizException(ErrorCode.PLATFORM_CONVERSATION_NOT_FOUND_OR_NO_PERMISSION);
        }
        AgentConversationDO conversation = conversationDao.findById(tenantId, conversationId);
        if (conversation == null
                || !PlatformConversationChannel.CHANNEL.equals(conversation.getChannel())
                || conversation.getDeletedAt() != null) {
            throw new BizException(ErrorCode.PLATFORM_CONVERSATION_NOT_FOUND_OR_NO_PERMISSION);
        }
        return conversation;
    }

}
