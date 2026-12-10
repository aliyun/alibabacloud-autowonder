package com.aliyun.autowonder.im;

import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

import java.util.List;

@Mapper
public interface UserImIdentityDao {
    List<UserImIdentityDO> listByUserId(@Param("userId") long userId);

    UserImIdentityDO find(@Param("userId") long userId, @Param("provider") String provider);

    int upsert(UserImIdentityDO identity);

    int softDelete(@Param("userId") long userId,
                   @Param("provider") String provider,
                   @Param("modifierId") long modifierId);

    /**
     * Soft-deletes the user's employee IDs across all channels (called when the user is logically deleted). Idempotent: the is_deleted = 0 guard makes repeated calls a no-op.
     */
    int softDeleteAllByUser(@Param("userId") long userId, @Param("modifierId") long modifierId);
}
