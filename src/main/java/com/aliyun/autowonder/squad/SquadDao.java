package com.aliyun.autowonder.squad;

import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import java.util.Collection;
import java.util.List;

@Mapper
public interface SquadDao {
    void insert(SquadDO squad);
    SquadDO findById(@Param("id") Long id);
    List<SquadDO> listByTenant(@Param("tenantId") long tenantId);
    List<SquadDO> listByIds(@Param("ids") Collection<Long> ids);
    List<SquadDO> list(@Param("offset") int offset, @Param("limit") int limit);
    int update(@Param("id") Long id, @Param("tenantId") Long tenantId,
            @Param("name") String name, @Param("description") String description,
            @Param("ownerId") Long ownerId, @Param("debugLogEnabled") Boolean debugLogEnabled,
            @Param("version") Integer version, @Param("modifierId") Long modifierId);
    int softDelete(@Param("id") Long id, @Param("tenantId") Long tenantId,
            @Param("version") Integer version, @Param("modifierId") Long modifierId);
    int countByTenantAndName(@Param("tenantId") Long tenantId, @Param("name") String name);

    /** Finds an undisbanded squad by exact workspace and name; guide initialization uses it for idempotent interruption recovery. */
    SquadDO findByTenantAndName(@Param("tenantId") Long tenantId, @Param("name") String name);

    /** Number of (undisbanded) squads the agent belongs to that have debug log collection enabled; used by the packaging freeze decision. */
    int countDebugEnabledByAgent(@Param("tenantId") Long tenantId, @Param("agentId") Long agentId);
}
