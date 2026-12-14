package com.aliyun.autowonder.feature;

import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

@Mapper
public interface PlatformFeatureSwitchDao {
    PlatformFeatureSwitchDO findByKey(@Param("switchKey") String switchKey);

    /** Versioned conditional update; returns 0 when the version mismatches or the row does not exist. */
    int updateEnabled(@Param("switchKey") String switchKey, @Param("enabled") int enabled,
            @Param("version") int version, @Param("modifierId") Long modifierId);

    int insert(PlatformFeatureSwitchDO row);
}
