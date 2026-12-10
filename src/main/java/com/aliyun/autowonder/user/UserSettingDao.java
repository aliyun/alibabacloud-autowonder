package com.aliyun.autowonder.user;

import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

import java.util.List;

@Mapper
public interface UserSettingDao {

    int insert(UserSettingDO setting);

    /**
     * Located by unique key, deliberately not filtering is_deleted: uk_user_setting(user_id, setting_key) does not
     * include is_deleted, so soft-deleted rows still occupy the unique-key slot. The upsert must see them and revive
     * them in place, otherwise a re-write would collide with the unique key. External reads always go through {@link #findLive}.
     */
    UserSettingDO findByUk(@Param("userId") Long userId,
                           @Param("settingKey") String settingKey);

    UserSettingDO findLive(@Param("userId") Long userId,
                           @Param("settingKey") String settingKey);

    List<UserSettingDO> listByUser(@Param("userId") Long userId);

    /** Also resets is_deleted to 0, so a re-write after soft deletion revives the original row instead of inserting a new one. */
    int update(@Param("id") Long id,
               @Param("userId") Long userId,
               @Param("valueJson") String valueJson,
               @Param("modifierId") Long modifierId);

    /** Idempotent: the is_deleted = 0 guard makes a repeated delete write 0 rows. */
    int softDelete(@Param("id") Long id, @Param("userId") Long userId);
}
