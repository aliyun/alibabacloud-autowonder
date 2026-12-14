package com.aliyun.autowonder.email;

import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

@Mapper
public interface PlatformEmailPolicyDao {
    PlatformEmailPolicyDO find();

    int insert(PlatformEmailPolicyDO row);

    /** Version-conditional update: returns 0 when the policy version does not match; the caller reports a conflict based on this. */
    int update(@Param("row") PlatformEmailPolicyDO row, @Param("expectedVersion") long expectedVersion);
}
