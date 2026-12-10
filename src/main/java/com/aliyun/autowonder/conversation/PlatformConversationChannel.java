package com.aliyun.autowonder.conversation;

/**
 * Channel identifier for Chief Of Staff platform assistant conversations.
 * agent_conversation's owner_user_id / title / archived_at / deleted_at are meaningful only on this
 * channel; other channels keep their original behavior with the fields left empty.
 */
public final class PlatformConversationChannel {

    public static final String CHANNEL = "PLATFORM_ASSISTANT";

    private PlatformConversationChannel() {}
}
