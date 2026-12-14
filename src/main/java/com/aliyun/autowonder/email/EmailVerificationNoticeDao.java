package com.aliyun.autowonder.email;

import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

@Mapper
public interface EmailVerificationNoticeDao {
    /** Deduplicates by policy version: returns 0 when the row already exists, avoiding duplicate notifications. */
    int insertIfAbsent(@Param("policyVersion") long policyVersion);

    int updateCounts(@Param("policyVersion") long policyVersion,
                     @Param("recipientCount") int recipientCount,
                     @Param("failureCount") int failureCount);
}
