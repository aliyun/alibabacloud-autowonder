package com.aliyun.autowonder.auth.federation;

import org.apache.ibatis.annotations.Mapper;

@Mapper
public interface PlatformAuthConfigDao {
    PlatformAuthConfigDO find();

    /** Update lock for the single-row config: guarantees only one default connection in the end when setting the default entry concurrently. */
    PlatformAuthConfigDO lock();

    int insert(PlatformAuthConfigDO config);

    int update(PlatformAuthConfigDO config);
}
