package com.aliyun.autowonder.artifact;

import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import java.util.List;

@Mapper
public interface ArtifactDao {
    void insert(ArtifactDO artifact);
    ArtifactDO findById(@Param("id") Long id);
    ArtifactDO findWorkitemByTenantAndId(@Param("tenantId") Long tenantId,
                                         @Param("id") Long id);
    ArtifactDO findBySourceAndId(@Param("tenantId") Long tenantId,
                                 @Param("sourceType") String sourceType,
                                 @Param("sourceId") Long sourceId,
                                 @Param("id") Long id);
    List<ArtifactDO> listBySource(@Param("tenantId") Long tenantId,
                                  @Param("sourceType") String sourceType,
                                  @Param("sourceId") Long sourceId,
                                  @Param("type") String type);
    List<ArtifactDO> listByWorkitem(@Param("tenantId") Long tenantId,
                                    @Param("workitemId") Long workitemId);
    List<ArtifactDO> listByWorkitemAndType(@Param("tenantId") Long tenantId,
                                           @Param("workitemId") Long workitemId,
                                           @Param("type") String type);
    List<ArtifactDO> listByDispatch(@Param("tenantId") Long tenantId,
                                    @Param("dispatchId") Long dispatchId);
    int deleteById(@Param("tenantId") Long tenantId,
                   @Param("id") Long id);
    int deleteBySourceAndId(@Param("tenantId") Long tenantId,
                            @Param("sourceType") String sourceType,
                            @Param("sourceId") Long sourceId,
                            @Param("id") Long id);

    List<ArtifactDO> listUsageArtifacts(@Param("tenantId") Long tenantId,
                                        @Param("usageName") String usageName,
                                        @Param("offset") int offset,
                                        @Param("limit") int limit);

    /**
     * The external-exposure flag is written only through the workitem exposure entry point
     * (which resolves artifacts by source_type='WORKITEM'), so the share queries below need no
     * source_type filter: scheduled-run artifacts can never carry the flag and match a work item.
     * The snapshot ref is written only on first exposure (external_share_ref IS NULL condition);
     * repeated exposures do not overwrite it.
     */
    int markExternalExposed(@Param("tenantId") Long tenantId,
                            @Param("workitemId") Long workitemId,
                            @Param("id") Long id,
                            @Param("externalShareRef") String externalShareRef);

    List<ArtifactDO> listExternalExposed(@Param("tenantId") Long tenantId,
                                         @Param("workitemId") Long workitemId);

    ArtifactDO findExternalExposed(@Param("tenantId") Long tenantId,
                                   @Param("workitemId") Long workitemId,
                                   @Param("id") Long id);

}
