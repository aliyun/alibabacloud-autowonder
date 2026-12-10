package com.aliyun.autowonder.sdlc;

import com.aliyun.autowonder.sdlc.dto.SdlcStepCount;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import java.util.Collection;
import java.util.List;

@Mapper
public interface SdlcStepDao {
    void insert(SdlcStepDO step);
    SdlcStepDO findById(@Param("id") Long id);
    List<SdlcStepDO> listBySdlc(@Param("sdlcId") Long sdlcId);
    List<SdlcStepDO> listForExecution(@Param("tenantId") long tenantId, @Param("sdlcId") Long sdlcId);
    List<SdlcStepDO> listBySdlcForUpdate(@Param("sdlcId") Long sdlcId, @Param("tenantId") Long tenantId);
    Integer minNegativeOrderForUpdate(@Param("sdlcId") Long sdlcId, @Param("tenantId") Long tenantId);
    List<Integer> negativeOrdersForUpdate(@Param("sdlcId") Long sdlcId, @Param("tenantId") Long tenantId,
                                         @Param("cursor") long cursor, @Param("pageSize") int pageSize);
    // Fetch full steps for multiple SDLCs in one query, for workflow input assembly, avoiding per-member queries.
    List<SdlcStepDO> listBySdlcIds(@Param("sdlcIds") Collection<Long> sdlcIds);
    // Aggregate non-deleted step counts for multiple SDLCs in one query so the list page can fill stepCount, avoiding N+1 per-row counts.
    List<SdlcStepCount> countBySdlcIds(@Param("sdlcIds") Collection<Long> sdlcIds);
    // Whole-row overwrite: callers must first findById to read the original row, override fields per the request, then pass it in;
    // otherwise unassigned fields would be persisted as NULL.
    int update(SdlcStepDO step);
    int softDelete(@Param("id") Long id, @Param("tenantId") Long tenantId,
                   @Param("sdlcId") Long sdlcId, @Param("stepOrder") Integer stepOrder,
                   @Param("modifierId") Long modifierId);
    // Only for permanent parent deletion: preserves every child order, so the parent must never be reused.
    int deleteAllForDeletedParent(@Param("sdlcId") Long sdlcId, @Param("tenantId") Long tenantId);
    int updateOrder(@Param("id") Long id, @Param("tenantId") Long tenantId, @Param("sdlcId") Long sdlcId,
                    @Param("stepOrder") Integer stepOrder, @Param("modifierId") Long modifierId);
}
