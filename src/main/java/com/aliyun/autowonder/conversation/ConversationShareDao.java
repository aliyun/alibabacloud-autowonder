package com.aliyun.autowonder.conversation;

import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

import java.util.Date;
import java.util.List;

@Mapper
public interface ConversationShareDao {

    /**
     * uk_conversation_grantee guarantees one row per grantee; repeated shares update instead of insert,
     * so "revoke then share again" does not hit the unique key.
     *
     * <p>Do not compare the return value with 1: reviving a revoked share goes through an update, and
     * MySQL reports 2 affected rows.
     */
    int upsertReadShare(@Param("tenantId") Long tenantId,
            @Param("conversationId") Long conversationId,
            @Param("granteeUserId") Long granteeUserId,
            @Param("createdBy") Long createdBy);

    ConversationShareDO findActive(@Param("tenantId") Long tenantId,
            @Param("conversationId") Long conversationId,
            @Param("granteeUserId") Long granteeUserId);

    List<ConversationShareDO> listActive(@Param("tenantId") Long tenantId,
            @Param("conversationId") Long conversationId);

    int revoke(@Param("tenantId") Long tenantId,
            @Param("conversationId") Long conversationId,
            @Param("granteeUserId") Long granteeUserId,
            @Param("ownerUserId") Long ownerUserId,
            @Param("revokedAt") Date revokedAt);
}
